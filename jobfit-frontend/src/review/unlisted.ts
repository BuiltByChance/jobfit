import { skillMentions } from '../skills'
import type { SkillTerm } from '../types'
import { extract, sections, type AnalysisItem, type Materials, type Reference } from './analysis'

type UnlistedSkill = {
  label: string
  sources: number[]
  mentions: Reference[]
}

// A confirmed board summary has a finite list of labels. Free-form job descriptions
// can contain alternatives and exemptions, so counting their "uncovered skills" is unsafe.
export function unlistedSkills(
  sent: Materials,
  items: readonly AnalysisItem[],
  terms: readonly SkillTerm[] = [],
): UnlistedSkill[] {
  if (sent.source !== 'summary' || !terms.length || !items.length) return []
  const known = new Set(terms.map((t) => t.label))
  const labels = new Map<string, UnlistedSkill>()
  for (const part of sections(sent.posting)) {
    const line = extract(sent.posting, part)
    const match = /^(?:(?:任职要求|岗位职责|职位名称)提到|技能标签)\s+(.+)$/u.exec(line)
    if (!match) continue
    for (const name of match[1].split('、')) {
      const label = name.trim()
      if (!known.has(label)) return []
      const skill: UnlistedSkill = labels.get(label) ?? { label, sources: [], mentions: [] }
      if (!skill.sources.includes(part.number)) skill.sources.push(part.number)
      labels.set(label, skill)
    }
  }
  // If the model quotes a phrase or a different source line, don't infer omissions.
  for (const { point, target } of items) {
    if (!labels.get(point)?.sources.includes(target.number)) return []
    labels.delete(point)
  }
  if (!labels.size) return []
  for (const part of sections(sent.resume)) {
    const hits = skillMentions(extract(sent.resume, part), terms)
    for (const label of new Set(hits.map((h) => h.label))) labels.get(label)?.mentions.push(part)
  }
  return [...labels.values()]
}
