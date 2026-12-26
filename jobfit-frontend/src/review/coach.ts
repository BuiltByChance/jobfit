import type { SkillTerm } from '../types'
import { skillKey, skillMentions } from '../skills'
import type { Finding } from './evidence'

export type Access = { available: boolean; model: string; remaining: number; version: string }
export type Practice = {
  advice: {
    guide: string
    title: string
    focus: string
    question: string
    scene: string
    check: string
    exercise: string
    verdict: Finding['status']
    evidence: string[]
  }
  model: string
  version: string
  remaining: number
}
export const clueLabel = {
  practice: '个人操作',
  team: '团队采用',
  other: '他人负责',
  plan: '计划或学习',
  negative: '明确否定',
  mention: '仅提到',
  tag: '技能标签',
}
export type Clue = { signal: keyof typeof clueLabel; topic: Topic }
export const topics = [
  '未细分',
  '开发',
  '测试',
  '部署',
  '排查',
  '优化',
  '设计',
  '数据处理',
  '维护',
  '接口',
  '界面',
  '协作',
] as const
type Topic = (typeof topics)[number]
type CluePreview = Clue & { sentence?: number }
export type Preview = {
  skill: string
  kind: Exclude<Finding['need']['kind'], 'exempt'>
  clues: CluePreview[]
}
const patterns: [Topic, RegExp][] = [
  ['排查', /排查|故障|排错|诊断|修复|调试|debug/i],
  ['测试', /测试|断言|用例|验收|回归|test/i],
  ['优化', /优化|加速|性能|optimiz/i],
  ['部署', /运维|部署|上线|容器|发布|deploy/i],
  ['数据处理', /清洗|数据处理|统计|可视化|训练|分析数据/],
  ['接口', /接口|\bAPI\b|路由/iu],
  ['界面', /界面|页面|组件|交互|布局/],
  ['设计', /设计|建模|架构/],
  ['维护', /维护|更新|巡检/],
  ['协作', /协作|分工|合并|评审/],
  ['开发', /编写|实现|开发|搭建|构建|develop/i],
]

// Only send public dictionary labels and a small fixed vocabulary. Never spread a finding,
// even for a temporary résumé. The local sentence number is for the preview alone.
export function previewFor(f: Finding, terms: readonly SkillTerm[]): Preview | undefined {
  if (f.status === 'conflict' || f.need.kind === 'exempt') return
  const key = skillKey(f.skill, terms)
  const skill = terms.find((term) => skillKey(term.label, terms) === key)?.label
  if (!skill) return
  const clues: CluePreview[] = []
  for (const entry of f.evidence) {
    if (clues.some((e) => e.signal === entry.signal)) continue
    const text = entry.quote
      .split(/[，,]|(?=但是|而是|不过|但我|但已|但用|但尚|但未|但没|但不|但有)/u)
      .find((c) => skillMentions(c, terms).some((m) => m.label === skill))
    const topic = text ? patterns.find(([, pattern]) => pattern.test(text))?.[0] : undefined
    clues.push({ signal: entry.signal, topic: topic ?? '未细分', sentence: entry.sentence })
  }
  if (f.tag) clues.push({ signal: 'tag', topic: '未细分' })
  return { skill, kind: f.need.kind, clues }
}
export function requestFor(preview: Preview) {
  return {
    skill: preview.skill,
    kind: preview.kind,
    clues: preview.clues.map(({ signal, topic }) => ({ signal, topic })),
    confirmed: true,
  }
}

export function matchesPreview(data: Practice, preview: Preview, finding: Finding, access: Access) {
  if (
    data.model !== access.model ||
    data.version !== access.version ||
    data.advice.verdict !== finding.status
  )
    return false
  const cited = data.advice.evidence
  if (finding.status === 'missing') return !cited.length && !preview.clues.length
  return (
    cited.length === 1 &&
    preview.clues.some((c, i) => c.signal === finding.status && cited[0] === 'E' + (i + 1))
  )
}

export function exerciseNotes(skill: string, data: Practice) {
  const { scene, question, check, title, focus } = data.advice
  return [skill + ' · ' + title + ' / ' + focus, scene, question, check].join('\n')
}
export function practicePlan(status: Finding['status']) {
  if (status === 'practice')
    return '回看自己做过的项目，写清改了什么、怎样验证、实际观察到什么。模拟场景只供练习。'
  if (status === 'team' || status === 'other')
    return '先区分团队方案和个人分工。独立完成这道题后，可以单独记录练习过程。'
  if (status === 'negative' || status === 'plan')
    return '保留原有的经验边界。如果完成练习，可以把它单列为学习实践。'
  return '先核实现有经历。没有相关作品时，可以先独立完成这道练习，保留结果再描述。'
}
