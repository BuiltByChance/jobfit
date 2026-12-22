/** Surface passages to check before applying. Never turn a mention into a cutoff. */
type Source = {
  title: string
  requirements?: string
  duties?: string
  description?: string
  degree?: string
  education?: string
}

const time = String.raw`(?:\d{1,2}(?:\.\d)?|[一二三四五六七八九十两半]{1,3})`
const range = String.raw`${time}(?:\s*[-~—–至到]\s*${time})?`
const period = String.raw`(?:${range}\s*(?:个?月|周)|半年)`
const days = String.raw`${range}\s*(?:个?工作日|天|日)`
const rules = [
  [
    '经验年限',
    new RegExp(
      String.raw`(?<!\d)${range}\s*年[^，,。;；\d]{0,16}(?:经验|工作经历)|(?:工作经验|工作年限|从业年限|经验要求)[^，,。;；\d]{0,9}${range}\s*年`,
      'gu',
    ),
  ],
  [
    '实习时长',
    new RegExp(
      String.raw`(?:实习(?:时长|周期|期|时间)?|到岗时长)[^，,。;；\d]{0,10}${period}|${period}(?:及?以上)?(?:的)?实习(?:期|时间|时长|周期)`,
      'gu',
    ),
  ],
  [
    '每周出勤',
    new RegExp(String.raw`(?:每周|一周)[^，,。;；\d]{0,12}${days}|${days}\s*[/每]\s*周`, 'gu'),
  ],
  [
    '毕业时间',
    /(?<!\d)(?:20)?\d{2}\s*届|(?:毕业时间|毕业日期|毕业区间|毕业年份)[^，,。;；]{0,12}20\d{2}|20\d{2}\s*年(?:\s*\d{1,2}\s*月)?\s*(?:应届(?:毕业)?|毕业)/gu,
  ],
  ['学历与在读', /(?:本科|硕士|博士|大专|研究生|专科|在校生|在读|学历不限|不限学历)/gu],
] as const

type Label = (typeof rules)[number][0]
type Quote = {
  field: string
  parts: { text: string; matched: boolean }[]
}

// A single benefits heading can introduce many lines, including pay bands for each
// degree. Resume scanning at the next job section. State never crosses fields.
function* candidateLines(source: string) {
  const sections =
    /(薪酬福利|福利待遇|薪资待遇|薪酬水平|薪酬待遇|安家(?:费|支持|补贴|基金)|落户补助|联系方式|联系(?:电话|人)\s*[:：]|其他推荐岗位)|(?:任职|岗位|职位|实习|学历|经验|应聘|招聘|投递)(?:要求|资格|条件|职责)|招聘对象|工作内容|毕业时间/gu
  let skip = false
  for (const line of source.split(/[。！？\r\n]+/u)) {
    let start = 0
    for (const heading of line.matchAll(sections)) {
      if (Boolean(heading[1]) === skip) continue
      if (!skip) yield line.slice(start, heading.index)
      start = heading.index!
      skip = Boolean(heading[1])
    }
    if (!skip) yield line.slice(start)
  }
}

const compensation =
  /^\s*(?:研究生|毕业生)?\s*(?:可享(?:受)?|享受|发放)?\s*(?:补贴|薪酬|年薪|月薪|购房补|租房补|生活补|人才补|\d+(?:\.\d+)?(?:\s*[-~—–至到]\s*\d+)?\s*(?:万|元))/u

function highlights(text: string, matches: [number, number][]) {
  const result: Quote['parts'] = []
  let end = 0
  for (const [start, stop] of matches.sort((a, b) => a[0] - b[0])) {
    if (start > end) result.push({ text: text.slice(end, start), matched: false })
    if (stop > end) result.push({ text: text.slice(Math.max(start, end), stop), matched: true })
    end = Math.max(end, stop)
  }
  if (end < text.length) result.push({ text: text.slice(end), matched: false })
  return result
}

export function applicationChecks(job: Source) {
  const fields = [
    ['任职要求', job.requirements],
    ['岗位职责', job.duties],
    ['岗位描述', job.description],
    ['岗位名称', job.title],
  ] as const
  const degree = job.degree || job.education
  const seen = new Set<string>()
  const labels = new Set<Label>()
  const quotes: Quote[] = []
  for (const [field, source] of fields) {
    if (!source) continue
    for (const raw of candidateLines(source)) {
      const text = raw.trim()
      if (!text || seen.has(text) || /[.#][\w-]+\s*\{\s*[\w-]+\s*:|<(style|script)\b/iu.test(text))
        continue
      seen.add(text)
      // Only fold single code units to keep highlights aligned with the original wording.
      const normalized = text
        .replace(/[！-～　]/gu, (value) => value.normalize('NFKC'))
        .replace(/(?:https?:\/\/|www\.)[^\s,，。;；]+|[\w.+-]{1,128}@[\w.-]{1,253}/giu, (link) =>
          ' '.repeat(link.length),
        )
      const matches: [number, number][] = []
      for (const [label, rule] of rules) {
        for (const found of normalized.matchAll(rule)) {
          const i = found.index!
          const word = found[0]
          const prefix = normalized.slice(Math.max(0, i - 20), i)
          const suffix = normalized.slice(i + word.length, i + word.length + 14)
          if (
            label === '经验年限' &&
            /(?:公司|企业|团队|品牌|集团)\s*(?:已|目前|已经)?(?:拥有|已有|有着|积累|具备|深耕)\s*$/u.test(
              prefix,
            )
          )
            continue
          if (label === '学历与在读') {
            if (word === degree && !/^\s*(?:学历)?(?:优先|更佳|为佳|亦可|可放宽)/u.test(suffix)) continue
            if (compensation.test(suffix) || /租房补贴|人才补助/u.test(prefix)) continue
          }
          if (label === '实习时长' && /经历|经验/u.test(word + suffix.slice(0, 6))) continue
          labels.add(label)
          matches.push([i, i + word.length])
        }
      }
      if (matches.length) quotes.push({ field, parts: highlights(text, matches) })
    }
  }
  return { labels: rules.map(([label]) => label).filter((label) => labels.has(label)), quotes }
}
