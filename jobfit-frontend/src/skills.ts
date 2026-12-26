import type { SkillTerm } from './types'

const dictionaries = new WeakMap<readonly SkillTerm[], Vocabulary>()
const empty: SkillTerm[] = []
export type Suggestion = { label: string; evidence: string; word: string }

function canonical(s: string) {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
}

function escapeWord(s: string) {
  return s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&').replace(/\s+/g, '\\s+')
}

// Accept attached versions only for these skills. Keep digits in names such as HTML5.
const versions = new Map([
  ['java', /java[1-9][0-9]?\+?/u],
  ['python', /python[23](?:\.[0-9]{1,2}){0,2}\+?/u],
  ['vue', /vue[23](?:\.[0-9]{1,2}){0,2}\+?/u],
  ['c++', /c\+\+(?:98|03|11|14|17|20|23|26)\+?/u],
])

// Mask only the ambiguous expression. Keep UTF-16 offsets for the original quotes.
const nonSkills = [
  /(?<![a-z0-9_.])go(?:\s*-\s*to\s*-\s*market|\s*\/\s*no\s*-\s*go|\s*-\s*back\s*-\s*n|\s*-\s*live)(?![a-z0-9_])/giu,
  /(?<![a-z0-9_.])c(?=\s*(?:端|照|证|档|口|形臂|(?:类\s*)?(?:驾照|驾驶证)|类\s*(?:论文|期刊|会议|缺陷)))/giu,
  /(?<![a-z0-9_])(?:objective|object|obj|objetive)(?:\s*-\s*|\s+)c(?:\+\+)?(?![a-z0-9_+#])/giu,
  // Interfaces, standards and ratings. Keep language references such as C-Model and MISRA-C.
  /(?:(?<![a-z0-9_])(?:type|usb)(?:\s*-\s*|\s+)|°\s*)c(?![a-z0-9_+#])/giu,
  /(?<![a-z0-9_])(?:ccf|asil|dvb|biss|pore|ttp|sw|system)\s*-\s*c(?![a-z0-9_+#])/giu,
  /(?<![a-z0-9_.])c\s*-\s*(?:level|ncap|iasi|icap|star|sam|eval|v2x|phy|mold|shell|os)(?![a-z0-9_])/giu,
]

function maskNonSkills(text: string) {
  for (const pattern of nonSkills) {
    text = text.replace(pattern, (hit) => '·'.repeat(hit.length))
  }
  return text
}

class Vocabulary {
  labels = new Map<string, string>()
  pattern?: RegExp
  constructor(terms: readonly SkillTerm[]) {
    const names = new Set<string>()
    for (const { label, aliases } of terms) {
      for (const name of [label, ...aliases]) {
        if (!name.trim()) continue
        this.labels.set(canonical(name), label)
        names.add(name)
      }
    }
    // Longest first keeps Spring Boot together and separates C, C# and C++.
    const choices = [...names].sort((a, b) => b.length - a.length).map(escapeWord)
    for (const [language, version] of versions) {
      if (this.labels.has(language)) choices.unshift(version.source + '(?!\\.\\d)')
    }
    if (choices.length) {
      const skill = `(?:${choices.join('|')})(?![a-z0-9_#]|\\.[a-z])`
      // Treat "+" as a separator only before another known skill. Look ahead
      // without consuming the next word or splitting C++ into C and a suffix.
      this.pattern = new RegExp(`(?<![a-z0-9_.])${skill}(?:(?!\\+)|(?=\\+\\s*${skill}))`, 'giu')
    }
  }
  label(s: string) {
    const name = canonical(s)
    const exact = this.labels.get(name)
    if (exact) return exact
    for (const [language, version] of versions) {
      if (version.exec(name)?.[0] === name) return this.labels.get(language)
    }
  }
  key(s: string) {
    return canonical(this.label(s) ?? s)
  }
}

function vocabulary(terms: readonly SkillTerm[] = empty) {
  let dictionary = dictionaries.get(terms)
  if (!dictionary) {
    dictionary = new Vocabulary(terms)
    dictionaries.set(terms, dictionary)
  }
  return dictionary
}

export function skillKey(s: string, terms?: readonly SkillTerm[]) {
  return vocabulary(terms).key(s)
}

// Conservative, clause-level hints. A mention is never proof of proficiency.
const uncertain =
  /(?:尚未|暂未|未曾|没有|没用|没学|没接触|没做过|不会|不太会|不熟|不了解|不掌握|不擅长|不具备|不涉及|不包括|未(?:使用|参与|接触|掌握|了解|学|做|用|学会|熟悉)|无.{0,10}(?:经验|基础)|缺少|缺乏|计划|打算|希望|想学|待学|待掌握|准备学|下一步|将来|未来|拟用|要求掌握|职位要求|岗位要求|他人负责|队友负责|由同事|由队友|并非本人|\b(?:no|not|never|without|lack|learning|plan to|want to|don't|haven't|didn't)\b)/iu
const affirmative =
  /^(?:但|并|同时|本人|我|已|熟悉|掌握|负责|使用|基于|采用|用|维护|实现|完成|通过|独立|开发|搭建|built\b|used\b|implemented\b)/iu
const ambiguous = new Set(['go', 'less', 'excel', 'prompt', 'c', 'py'])

function* mentions(clause: string, dict: Vocabulary) {
  if (!dict.pattern) return
  for (const match of clause.matchAll(dict.pattern)) {
    const word = match[0]
    const label = dict.label(word)
    if (!label || (ambiguous.has(word) && !/[\u3400-\u9fff]/u.test(clause))) continue
    if (word.toLowerCase() === 'c' && clause[match.index + word.length] === ':') continue
    yield { label, word, index: match.index }
  }
}

// Match aliases without moving offsets. Quotes must always point back to the visible line.
export function skillMentions(line: string, terms?: readonly SkillTerm[]) {
  const searchable = line
    .replace(/[！-～　]/gu, (s) => s.normalize('NFKC'))
    .replace(/(?:https?:\/\/|www\.)[^\s,。;]+|[\w.+-]{1,128}@[\w.-]{1,253}/gi, (s) =>
      ' '.repeat(s.length),
    )
  return Array.from(mentions(maskNonSkills(searchable), vocabulary(terms)), (hit) => ({
    ...hit,
    word: line.slice(hit.index, hit.index + hit.word.length),
  }))
}

type JobQuote = {
  field: '任职要求' | '岗位职责'
  before: string
  word: string
  after: string
}
type JobMention = { label: string; listed: boolean; quotes: JobQuote[] }

// Both directions use the same vocabulary. Unknown resume tags are not evidence of a gap.
export function compareJobSkills(
  job: { requirements: string; duties: string },
  skills: string[],
  terms?: readonly SkillTerm[],
) {
  const dict = vocabulary(terms)
  const known = new Set<string>()
  const unknown = new Map<string, string>()
  for (const skill of skills) {
    const key = canonical(skill)
    if (!key) continue
    const label = dict.label(key)
    if (label) known.add(label)
    else if (!unknown.has(key)) unknown.set(key, skill.trim())
  }
  const found = new Map<string, JobMention>()
  for (const [field, text] of [
    ['任职要求', job.requirements],
    ['岗位职责', job.duties],
  ] as const) {
    const seen = new Set<string>()
    for (const source of text.split(/[\r\n。；;！？]+/)) {
      const line = source.trim()
      if (!line || seen.has(line)) continue
      seen.add(line)
      const quoted = new Set<string>()
      for (const { label, word, index } of skillMentions(line, terms)) {
        // A repeated name or alias in one clause counts once. Keep other clauses and fields.
        if (quoted.has(label)) continue
        quoted.add(label)
        let item = found.get(label)
        if (!item) {
          item = { label, listed: known.has(label), quotes: [] }
          found.set(label, item)
        }
        const end = index + word.length
        // Each Unicode code point takes at most two UTF-16 units.
        const before = Array.from(line.slice(Math.max(0, index - 86), index))
        const after = Array.from(line.slice(end, end + 110))
        item.quotes.push({
          field,
          before: (before.length > 42 ? '…' : '') + before.slice(-42).join(''),
          word: line.slice(index, end),
          after: after.slice(0, 54).join('') + (after.length > 54 ? '…' : ''),
        })
      }
    }
  }
  const resumeOnly = [...known].filter((label) => !found.has(label))
  return {
    mentions: [...found.values()],
    resumeOnly,
    unknown: [...unknown.values()],
    resumeCount: known.size,
    sharedCount: known.size - resumeOnly.length,
  }
}

function snippet(text: string, index: number, length: number) {
  const start = Math.max(0, index - 25)
  const end = Math.min(text.length, index + length + 37)
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

export function suggestSkills(text: string, known: string[], terms?: readonly SkillTerm[]) {
  const dict = vocabulary(terms)
  if (!dict.pattern || !text.trim()) return []
  const seen = new Set(known.map((value) => dict.key(value)))
  const result: Suggestion[] = []
  const clean = text
    .normalize('NFKC')
    .replace(/(?:https?:\/\/|www\.)[^\s,。;]+|[\w.+-]{1,128}@[\w.-]{1,253}/gi, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
  for (const sentence of clean.split(/[。!；;?\r\n]+|\.\s+/)) {
    let skip = false
    for (const part of sentence.split(/[,，]/)) {
      const clause = part.trim()
      if (!clause) continue
      if (affirmative.test(clause)) skip = false
      const searchable = maskNonSkills(clause)
      if (uncertain.test(searchable)) skip = true
      if (skip) continue
      for (const { label, word, index } of mentions(searchable, dict)) {
        const key = canonical(label)
        if (seen.has(key)) continue
        seen.add(key)
        result.push({ label, word, evidence: snippet(clause, index, word.length) })
      }
    }
  }
  return result
}
