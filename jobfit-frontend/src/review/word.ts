import { strToU8, zipSync } from 'fflate'

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const contentTypes =
  xml +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
const relationships =
  xml +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
const heading =
  /^(?:个人简历|个人简介|个人信息|求职意向|核心技能|专业技能|技术能力|技能清单|教育经历|教育背景|工作经历|实习经历|项目经验|项目经历|校园经历|荣誉奖项|获奖经历|自我评价)[：:]?$/u
function paragraph(line: string) {
  if (!line) return '<w:p/>'
  const title = heading.test(line.trim())
  const text = line
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\t', '</w:t><w:tab/><w:t xml:space="preserve">')
  const style = title
    ? '<w:keepNext/><w:spacing w:before="200" w:after="80"/>'
    : '<w:spacing w:after="80" w:line="328" w:lineRule="auto"/>'
  const emphasis = title
    ? '<w:b/><w:color w:val="1E4582"/><w:sz w:val="26"/>'
    : '<w:color w:val="1C293B"/><w:sz w:val="22"/>'
  return `<w:p><w:pPr>${style}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="微软雅黑"/>${emphasis}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
}

// A fresh file contains only the reviewed plain text. Never copy the upload's metadata,
// links, comments, external relationships, or any of the job or analysis objects.
export function draftDocx(text: string) {
  if (!text.trim() || text.length > 60000 || /[\p{Cs}\uFFFE\uFFFF]|(?![\n\r\t])\p{Cc}/u.test(text))
    throw new Error('草稿含异常字符或超出限制')
  const lines = text.replace(/\r\n?/gu, '\n').split('\n')
  const main =
    xml +
    `<w:document xmlns:w="${word}"><w:body>${lines.map(paragraph).join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1247" w:bottom="1134" w:left="1247"/></w:sectPr></w:body></w:document>`
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(relationships),
    'word/document.xml': strToU8(main),
  })
}
