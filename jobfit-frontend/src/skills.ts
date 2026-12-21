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
    if (choices.length) {
      this.pattern = new RegExp(
        '(?<![a-z0-9_.])(?:' + choices.join('|') + ')(?![a-z0-9_+#]|\\.[a-z])',
        'giu',
      )
    }
  }
  key(s: string) {
    return canonical(this.labels.get(canonical(s)) ?? s)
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
      if (uncertain.test(clause)) skip = true
      if (skip) continue
      for (const match of clause.matchAll(dict.pattern)) {
        const word = match[0]
        const label = dict.labels.get(canonical(word))
        if (!label || (ambiguous.has(word) && !/[\u3400-\u9fff]/u.test(clause))) continue
        if (word.toLowerCase() === 'c' && clause[match.index + word.length] === ':') continue
        const key = canonical(label)
        if (seen.has(key)) continue
        seen.add(key)
        result.push({ label, word, evidence: snippet(clause, match.index, word.length) })
      }
    }
  }
  return result
}
