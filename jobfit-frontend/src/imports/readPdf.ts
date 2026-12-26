import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { MAX_TEXT, FileProblem } from './readResume'

GlobalWorkerOptions.workerSrc = workerUrl

export async function readPdf(data: Uint8Array) {
  const folder = import.meta.env.DEV
    ? '/node_modules/pdfjs-dist/'
    : import.meta.env.BASE_URL + 'assets/pdfdata/'
  const root = new URL(folder, window.location.origin)
  const task = getDocument({
    data,
    cMapUrl: new URL('cmaps/', root).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', root).href,
    enableXfa: false,
    useWasm: false,
    useSystemFonts: false,
    disableFontFace: true,
    disableWorkerRendering: true,
    useWorkerFetch: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new FileProblem('PDF 解析时间过长，请减少页数或改用 TXT。')), 20000)
  })
  try {
    const pdf = await Promise.race([task.promise, timeout])
    if (pdf.numPages > 12) throw new FileProblem('PDF 超过 12 页，请只选择简历相关页面。')
    let text = ''
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await Promise.race([pdf.getPage(i), timeout])
      const content = await Promise.race([page.getTextContent(), timeout])
      let y: number | undefined
      let right: number | undefined
      for (const part of content.items) {
        if (!('str' in part)) continue
        const x = part.transform[4]
        const line = part.transform[5]
        const unit = Math.max(2, part.height || 9)
        if (y !== undefined && Math.abs(y - line) > unit * 0.6) text += '\n'
        else if (right !== undefined && x - right > unit * 0.16 && !text.endsWith(' ')) text += ' '
        text += part.str
        if (part.hasEOL) text += '\n'
        y = part.hasEOL ? undefined : line
        right = part.hasEOL ? undefined : x + part.width
        if (text.length > MAX_TEXT) throw new FileProblem('PDF 文字过多，请只选择简历相关页面。')
      }
      text += '\n'
      page.cleanup()
    }
    return text
  } catch (error) {
    if (error instanceof FileProblem) throw error
    if (error instanceof Error && error.name === 'PasswordException')
      throw new FileProblem('该 PDF 需要密码，请先在本机导出未加密的简历副本。')
    throw new FileProblem('无法解析 PDF，请确认文件完整，或导出为 TXT。')
  } finally {
    clearTimeout(timer)
    await task.destroy().catch(() => {})
  }
}
