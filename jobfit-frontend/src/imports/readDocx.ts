import { Unzip, UnzipInflate } from 'fflate'
import { FileProblem, MAX_TEXT } from './readResume'

const maxXml = 2 * 1024 * 1024
const supported = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])

// Never unpack paths to disk. Only decompress the main Word text part, in
// bounded chunks. Ignore embedded objects, linked media, comments and macros.
export function readDocx(bytes: Uint8Array) {
  try {
    let xml = '',
      found = false,
      finished = false,
      length = 0,
      entries = 0
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const reader = new Unzip((file) => {
      if (++entries > 1500) throw new FileProblem('DOCX 内容过于复杂，请另存为 TXT 后重试。')
      if (file.name !== 'word/document.xml') return
      if (found) throw new FileProblem('DOCX 含有多个正文文件，请重新导出。')
      found = true
      if ((file.originalSize ?? 0) > maxXml) throw new FileProblem('DOCX 正文过大，请只保留简历内容。')
      file.ondata = (err, chunk, final) => {
        if (err) throw err
        length += chunk.length
        if (length > maxXml) throw new FileProblem('DOCX 正文过大，请只保留简历内容。')
        xml += decoder.decode(chunk, { stream: !final })
        finished = final
      }
      file.start()
    })
    reader.register(UnzipInflate)
    for (let i = 0; i < bytes.length; i += 2048)
      reader.push(bytes.subarray(i, i + 2048), i + 2048 >= bytes.length)
    if (!found || !finished || /<!DOCTYPE|<!ENTITY/i.test(xml))
      throw new FileProblem('DOCX 正文格式异常，请在文档编辑器中重新保存。')
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const ns = doc.documentElement.namespaceURI
    if (
      !ns ||
      !supported.has(ns) ||
      doc.documentElement.localName !== 'document' ||
      doc.getElementsByTagName('parsererror').length
    )
      throw new FileProblem('DOCX 正文格式无效。')
    let text = ''
    for (const el of doc.getElementsByTagNameNS(ns, '*')) {
      if (el.localName === 't' && el.parentElement?.localName === 'r') text += el.textContent || ''
      else if (el.localName === 'tab') text += ' '
      else if (['p', 'br', 'cr'].includes(el.localName)) text += '\n'
      if (text.length > MAX_TEXT) throw new FileProblem('DOCX 文字过多，请只保留简历内容。')
    }
    return text
  } catch (error) {
    if (error instanceof FileProblem) throw error
    throw new FileProblem('无法读取 DOCX，请确认文件完整且未加密。')
  }
}
