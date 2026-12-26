const MAX_SOURCE = 5 * 1024 * 1024
export const MAX_TEXT = 60000

export class FileProblem extends Error {}

function decodeText(bytes: Uint8Array) {
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : ''
  if (!utf16 && bytes.includes(0)) throw new FileProblem('这不是有效的 TXT 文本。')
  try {
    return new TextDecoder(utf16 || 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('gb18030', { fatal: true }).decode(bytes)
    } catch {
      throw new FileProblem('无法识别 TXT 编码，请另存为 UTF-8 后重试。')
    }
  }
}

export function maskDetails(text: string) {
  // Normalize for detection only. A quoted version number must keep its original spelling.
  const folded = text.replace(/[！-～　]/gu, (s) => s.normalize('NFKC'))
  const personal =
    /([a-z0-9._%+-]{1,128}@[a-z0-9.-]{1,253}\.[a-z]{2,63})|(?<!\d)(\d{17}[\dXx])(?!\d)|(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/gi
  let start = 0
  let masked = ''
  for (const m of folded.matchAll(personal)) {
    masked +=
      text.slice(start, m.index) + (m[1] ? '[邮箱已隐藏]' : m[2] ? '[证件号已隐藏]' : '[手机号已隐藏]')
    start = m.index + m[0].length
  }
  return masked + text.slice(start)
}

export function validateText(raw: string) {
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
  if (!text) throw new FileProblem('没有提取到文字。扫描件请先转为文字，或直接粘贴项目经历。')
  if (text.length > MAX_TEXT) throw new FileProblem('提取文字超过 6 万字符，请只保留简历相关页面。')
  if (/[\x00-\x08\x0B\x0E-\x1F]/.test(text))
    throw new FileProblem('内容中包含无法识别的控制字符，请导出为文本后重试。')
  return maskDetails(text)
}

export async function readResume(file: File) {
  const type = file.name.split('.').pop()?.toLowerCase()
  if (!file.size) throw new FileProblem('所选文件为空。')
  if (file.size > MAX_SOURCE) throw new FileProblem('文件超过 5 MB，请缩小文件后重试。')
  if (!type || !['pdf', 'docx', 'txt'].includes(type))
    throw new FileProblem('请选择 PDF、DOCX 或 TXT。旧版 DOC 可先另存为 DOCX。')
  const data = new Uint8Array(await file.arrayBuffer())
  let text: string
  if (type === 'pdf') {
    if (!new TextDecoder().decode(data.slice(0, 1024)).includes('%PDF-'))
      throw new FileProblem('文件内容与 PDF 格式不符。')
    text = await (await import('./readPdf')).readPdf(data)
  } else if (type === 'docx') {
    if (data[0] !== 0x50 || data[1] !== 0x4b)
      throw new FileProblem('DOCX 无法打开，请确认文件未加密并重新保存。')
    text = (await import('./readDocx')).readDocx(data)
  } else {
    if (data.length > MAX_TEXT * 4 + 4) throw new FileProblem('TXT 过长，请只保留需要的内容。')
    text = decodeText(data)
  }
  return validateText(text)
}
