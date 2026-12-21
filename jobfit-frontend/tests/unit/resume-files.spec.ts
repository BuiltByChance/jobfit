import { expect, it } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { readDocx } from '../../src/imports/readDocx'
import { readResume, validateText, maskDetails } from '../../src/imports/readResume'

function fixture(name: string, bytes: Uint8Array) {
  return { name, size: bytes.byteLength, arrayBuffer: async () => new Uint8Array(bytes).buffer } as File
}
const docx = (body: string) =>
  zipSync({ 'word/document.xml': strToU8(body), 'word/comments.xml': strToU8('不应出现') })
const open =
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
const end = '</w:body></w:document>'

it('DOCX 能组合分开排版的文本、表格和换行，忽略批注与链接指令', async () => {
  const bytes = docx(
    open +
      '<w:p><w:r><w:t>Spring </w:t><w:t>Boot</w:t><w:br/><w:t>接口</w:t><w:instrText>忽略</w:instrText></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Docker</w:t><w:tab/><w:t>部署</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      end,
  )
  expect(await readResume(fixture('my.resume.DOCX', bytes))).toBe('Spring Boot\n接口\nDocker 部署')
})
it('拒绝错误、空、带外部声明或正文过大的 DOCX', () => {
  expect(() => readDocx(zipSync({ 'data.txt': strToU8('not Word') }))).toThrow('正文格式异常')
  expect(() => readDocx(docx('<!DOCTYPE test>' + open + end))).toThrow('正文格式异常')
  expect(() => readDocx(docx('<xml>'))).toThrow('格式无效')
  expect(() => readDocx(docx(open + 'a'.repeat(2 * 1024 * 1024) + end))).toThrow('正文过大')
})
it('TXT 兼容 UTF-8、GB18030 和 UTF-16 字节序标记', async () => {
  expect(await readResume(fixture('demo.txt', strToU8(' 前端\r\nJava ')))).toBe('前端\nJava')
  expect(await readResume(fixture('demo.txt', new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])))).toBe('中文')
  expect(await readResume(fixture('demo.txt', new Uint8Array([0xff, 0xfe, 0x2d, 0x4e])))).toBe('中')
})
it('提示格式、体积、空文档与扫描件限制', async () => {
  for (const [name, bytes, expected] of [
    ['a.doc', strToU8('binary'), '旧版 DOC'],
    ['a.txt', new Uint8Array(), '为空'],
    ['a.pdf', new Uint8Array(5 * 1024 * 1024 + 1), '5 MB'],
    ['a.pdf', strToU8('invalid'), 'PDF 格式不符'],
    ['a.docx', strToU8('fake'), '无法打开'],
    ['a.txt', new Uint8Array([0, 2, 13]), '有效的 TXT'],
  ] as const)
    await expect(readResume(fixture(name, bytes))).rejects.toThrow(expected)
  expect(() => validateText(' \r\n')).toThrow('扫描件')
  expect(() => validateText('a'.repeat(60001))).toThrow('6 万')
  expect(() => validateText('foo\u0000test')).toThrow('控制字符')
})
it('常见联系信息不会进入可选段落，保留项目版本号', () => {
  expect(maskDetails('１３８００００００００')).toBe('[手机号已隐藏]')
  const s = maskDetails('demo@example.org 138-0000-0000 +86 136 0000 0000 00000000000000000X Java 21')
  expect(s).toEqual('[邮箱已隐藏] [手机号已隐藏] [手机号已隐藏] [证件号已隐藏] Java 21')
})
