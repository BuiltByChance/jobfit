import { skillKey, skillMentions } from '../skills'
import { maskDetails } from '../imports/readResume'
import type { Job, Resume, SkillTerm } from '../types'

type Terms = readonly SkillTerm[]
type TargetJob = Pick<Job, 'board' | 'description' | 'skills'>
type CV = Pick<Resume, 'skills' | 'projectText'>

export type Need = {
  skills: string[]
  sources: string[]
  kind: 'mentioned' | 'required' | 'optional' | 'exempt'
  excerpt?: string
  sentence?: number
}
type Signal = 'practice' | 'mention' | 'plan' | 'negative' | 'other' | 'team'
type Evidence = { skill: string; quote: string; signal: Signal; sentence: number }
export type Finding = {
  need: Need
  skill: string
  tag?: string
  status: Signal | 'conflict' | 'missing' | 'tag'
  evidence: Evidence[]
}

export const statusLabel = {
  practice: '有实践描述',
  tag: '仅有标签',
  mention: '有提及',
  missing: '未提及',
  plan: '学习或计划',
  negative: '明确否定',
  other: '他人负责',
  team: '团队经历',
  conflict: '表述待核对',
} as const

// Local comparisons never send text. Full-document analysis has its own editable, redacted copy.
export function reviewText(input: string) {
  return maskDetails(input.replace(/[\u200B-\u200D\uFEFF]/gu, ''))
    .replace(/(?:https?:\/\/|www\.)[^\s，。；,;]+/giu, '[链接已隐藏]')
    .replace(
      /(?:姓名|联系方式|学号|家庭住址|通讯地址|微信号?|邮箱|QQ)\s*[:：]\s*[^，。；,;\n\r]{1,100}/giu,
      '[个人信息已隐藏]',
    )
}

function excerpt(line: string, start: number, end: number) {
  const left = Array.from(line.slice(Math.max(0, start - 120), start))
  const right = Array.from(line.slice(end, end + 140))
  return left.slice(-56).join('') + line.slice(start, end) + right.slice(0, 68).join('')
}

function sentences(input: string) {
  return reviewText(input)
    .split(/[\r\n。；;！？!?]+|\.\s+/u)
    .map((s) => s.trim())
    .filter(Boolean)
}

// Board descriptions are compact provenance labels. Never present them as the recruiter's words.
export function fromJob(job: TargetJob): Need[] {
  const fields = new Map<string, string[]>()
  if (job.board) {
    for (const line of job.description.split('\n')) {
      const match = /^(任职要求|岗位职责|职位名称)提到　(.+)$/u.exec(line)
      if (!match) continue
      for (const label of match[2].split('、')) {
        const list = fields.get(label) ?? []
        if (!list.includes(match[1])) list.push(match[1])
        fields.set(label, list)
      }
    }
  }
  return job.skills
    .map((group) => {
      const skills = group
        .split(' / ')
        .map((s) => s.trim())
        .filter(Boolean)
      const sources = [...new Set(skills.flatMap((label) => fields.get(label) ?? []))]
      return { skills, sources: sources.length ? sources : ['岗位标签'], kind: 'mentioned' as const }
    })
    .filter((need) => need.skills.length)
}

// A summary may have been redacted or edited. Only use skills in the
// displayed label lines, never infer hard requirements from the title.
export function fromSummary(text: string, terms: Terms): Need[] {
  const sources = new Map<string, Set<string>>()
  for (const line of text.split('\n')) {
    const match = /^(?:(任职要求|岗位职责|职位名称)提到|技能标签)\s+(.+)$/u.exec(line.trim())
    if (!match) continue
    for (const { label } of skillMentions(match[2], terms)) {
      const fields = sources.get(label) ?? new Set<string>()
      fields.add(match[1] || '岗位标签')
      sources.set(label, fields)
    }
  }
  return [...sources].map(([label, fields]) => ({
    skills: [label],
    sources: [...fields],
    kind: 'mentioned',
  }))
}

function needKind(text: string): Need['kind'] {
  if (/无需|不要求|无须|非必[要须需]|不需要|不作要求|不做要求|不强制|\bnot required\b/iu.test(text))
    return 'exempt'
  if (/优先|加分|更佳|可选|为佳|\b(?:preferred|bonus|nice to have|optional)\b/iu.test(text))
    return 'optional'
  if (/必须|必备|硬性要求|至少|务必|\b(?:must|required)\b/iu.test(text)) return 'required'
  return 'mentioned'
}

// Only merge explicitly stated alternatives. Lists separated by "、" alone remain independent.
function grouped(line: string, terms: Terms): Need[] {
  const hits = skillMentions(line, terms)
  const needs: Need[] = []
  for (let i = 0; i < hits.length; i++) {
    const first = hits[i]
    let last = first
    const skills = new Set([first.label])
    const choose = /(?:任选|任意|精通其中|其中|掌握|中的).{0,4}一(?:项|个|门|种)|一种即可|其一/u.test(
      line,
    )
    while (i + 1 < hits.length) {
      const next = hits[i + 1]
      const connector = line.slice(last.index + last.word.length, next.index).trim()
      if (!/^(?:或(?:者)?|\/|\bor\b)$/iu.test(connector) && !(choose && connector === '、')) break
      skills.add(next.label)
      last = next
      i++
    }
    needs.push({
      skills: [...skills],
      sources: ['岗位原文'],
      kind: needKind(line),
      excerpt: excerpt(line, first.index, last.index + last.word.length),
    })
  }
  return needs
}

export function fromDescription(input: string, terms: Terms): Need[] {
  const distinct = new Map<string, Need>()
  const weight = { required: 3, mentioned: 2, optional: 1, exempt: 0 }
  for (const [number, sentence] of sentences(input).entries()) {
    const parts = [...sentence.matchAll(/[^,，]+/gu)]
    for (const [i, part] of parts.entries()) {
      const next = parts[i + 1]
      const clause =
        next && /^(?:任选其一|(?:掌握)?(?:其中)?一(?:项|门|种)即可|有经验者优先)$/u.test(next[0].trim())
          ? sentence.slice(part.index, next.index + next[0].length)
          : part[0]
      // A waiver can share a sentence with a requirement even without a comma.
      const segments =
        needKind(clause) === 'exempt'
          ? clause.split(/(?=但是?|不过|然而|仍需|仍要|\b(?:but|however)\b)/iu)
          : [clause]
      for (const need of segments.flatMap((text) => grouped(text.trim(), terms))) {
        need.sentence = number + 1
        const key = [...need.skills].sort().join('|')
        const previous = distinct.get(key)
        if (!previous || weight[need.kind] > weight[previous.kind]) distinct.set(key, need)
      }
    }
  }
  return [...distinct.values()]
}

const negative =
  /未(?:曾|实际|独立)?(?:使用|用过|参与|接触|掌握|了解|学|做|实践|熟悉|部署)|从未|没有(?:过|实际|使用|做|用|学|接触|掌握)|没用|没学|没接触|没做|不(?:太)?(?:会|熟|了解|掌握|涉及|擅长|具备|使用)|无.{0,12}(?:经验|基础)|缺少|缺乏|\b(?:never|without|not|don't|didn't|haven't|no experience)\b/iu
const other =
  /(?:队友|他人|同事|其他人|组员|另一位).{0,8}(?:负责|实现|开发|维护|搭建)|(?:由|交给)(?:队友|同事|他人|组员)|非本人|\b(?:teammate|colleague)\b/iu
const team = /团队|小组|项目组|我们|共同完成|\b(?:we|our team)\b/iu
const personal = /我(?!们)|本人|独立|个人负责|\bI\b/iu
const learning =
  /计划|打算|希望|想学|待学|正在学|学习中|自学|准备(?:学|用|引入)|后续|下一步|未来|拟用|尝试学习|岗位要求|职位要求|要求掌握|\b(?:learning|plan to|want to|studying)\b/iu
const action =
  /负责|搭建|实现|完成|开发|部署|改造|维护|编写|构建|设计|接入|重构|优化|排查|调试|验证|集成|迁移|落地|基于|采用|利用|(?:使|运|应)用|(?:^|我|并|独立)用|\b(?:built|used|deployed|implemented|developed|wrote|maintained)\b/iu
const restart =
  /^(?:但|而是|同时|我|本人|实际|随后|现已|已|使用|用|熟悉|掌握|负责|独立|基于|采用|维护|实现|完成|开发|搭建|built\b|used\b)/iu

function classify(clause: string, carry?: Signal): Signal {
  if (other.test(clause)) return 'other'
  if (negative.test(clause)) return 'negative'
  if (learning.test(clause)) return 'plan'
  if (team.test(clause) && !personal.test(clause)) return 'team'
  if (carry && !restart.test(clause)) return carry
  if (/^(?:技术栈|技能|掌握|熟悉|了解|精通|擅长|技术能力|编程语言|专业技能|skills?\b)/iu.test(clause))
    return 'mention'
  return action.test(clause) ? 'practice' : 'mention'
}

function projectEvidence(input: string, terms: Terms) {
  const result = new Map<string, Evidence[]>()
  for (const [number, sentence] of sentences(input).entries()) {
    let carry: Signal | undefined
    let offset = 0
    for (const part of sentence.split(
      /[，,]|(?=但是|而是|不过|但我|但已|但用|但尚|但未|但没|但不|但有)/u,
    )) {
      const clause = part.trim()
      if (!clause) continue
      const start = sentence.indexOf(clause, offset)
      offset = start + clause.length
      const signal = classify(clause, carry)
      carry = signal === 'practice' || signal === 'mention' ? undefined : signal
      for (const hit of skillMentions(clause, terms)) {
        const key = skillKey(hit.label, terms)
        const list = result.get(key) ?? []
        if (
          !list.some((x) => x.signal === signal && x.sentence === number + 1) &&
          list.filter((x) => x.signal === signal).length < 2
        ) {
          const index = start + hit.index
          list.push({
            skill: hit.label,
            sentence: number + 1,
            quote: excerpt(sentence, index, index + hit.word.length),
            signal,
          })
          result.set(key, list)
        }
      }
    }
  }
  return result
}

const strength: Record<Finding['status'], number> = {
  practice: 7,
  conflict: 6,
  tag: 5,
  mention: 4,
  team: 3,
  other: 3,
  plan: 2,
  negative: 1,
  missing: 0,
}

export function compareEvidence(needs: Need[], resume: CV, terms: Terms): Finding[] {
  const tags = new Map(resume.skills.map((tag) => [skillKey(tag, terms), tag]))
  const evidence = projectEvidence(resume.projectText, terms)
  function evaluate(need: Need, skill: string): Finding {
    const key = skillKey(skill, terms)
    const tag = tags.get(key)
    const found = evidence.get(key) ?? []
    const has = (signal: Signal) => found.some((e) => e.signal === signal)
    let status: Finding['status']
    if (has('negative') && (tag || has('practice'))) status = 'conflict'
    else if (has('practice')) status = 'practice'
    else if (has('negative')) status = 'negative'
    else if (has('other')) status = 'other'
    else if (has('team')) status = 'team'
    else if (has('plan')) status = 'plan'
    else if (has('mention')) status = 'mention'
    else status = tag ? 'tag' : 'missing'
    return { need, skill, tag, status, evidence: found }
  }
  return needs
    .filter((n) => n.skills.length && n.kind !== 'exempt')
    .map(
      (need) =>
        need.skills
          .map((label) => evaluate(need, label))
          .sort((a, b) => strength[b.status] - strength[a.status])[0],
    )
}
