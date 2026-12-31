import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import ReviewComparison from '../../src/components/ReviewComparison.vue'
import { compareFindings } from '../../src/review/recheck'
import {
  draftText,
  sections,
  type Analysis,
  type AnalysisItem,
  type Materials,
  type ReviewSession,
} from '../../src/review/analysis'

const posting = '使用 Java 开发服务。\n熟悉 Redis。\n会用 Git。\n有 Docker 经验优先。\n编写 Java 测试。'
const before: Materials = {
  posting,
  source: 'description',
  resume: '参与 Java 项目。\n我用 Git 做版本管理。',
}
const after: Materials = {
  ...before,
  resume: '我用 Java 开发预约服务。编写校验逻辑。\n我用 Git 做版本管理。',
}
const target = sections(posting)
function item(n: number, point: string, copy: Materials, id?: number): AnalysisItem {
  return {
    target: target[n - 1],
    point,
    status: id ? 'direct' : 'missing',
    evidence: id ? [sections(copy.resume)[id - 1]] : [],
    action: 'method',
    tip: '仅用于模拟',
  }
}
function response(items: AnalysisItem[]): Analysis {
  return { model: 'fixture', version: 'analysis4', remaining: 3, advice: { items, omitted: 0 } }
}
function fixture() {
  const previous: ReviewSession = {
    sent: before,
    edits: { 1: '我用 Java 开发预约服务。编写校验逻辑。' },
    report: response([item(1, 'Java', before, 1), item(2, 'Redis', before), item(3, 'Git', before, 2)]),
  }
  const report = response([
    item(3, 'Git', after, 3),
    item(1, 'Java', after, 1),
    item(4, 'Docker', after),
  ])
  return { previous, report }
}

it('两次对照只按相同岗位要点配对，句号位置和列表顺序变化不会伪造提升', () => {
  const { previous, report } = fixture()
  expect(draftText(previous)).toBe(after.resume)
  const comparison = compareFindings(previous, after, report)!
  expect(comparison.pairs.map((p) => [p.point, p.difference])).toEqual([
    ['Git', 'same'],
    ['Java', 'quotes'],
  ])
  const w = mount(ReviewComparison, { props: { comparison } })
  expect(w.get('summary').text()).toContain('判断变化 0 项')
  expect(w.get('summary').text()).toContain('仅引用变化 1 项')
  expect(w.findAll('article')[0].text()).toContain('参与 Java 项目。')
  expect(w.findAll('article')[0].text()).toContain('我用 Java 开发预约服务。')
  expect(w.findAll('article')[1].findAll('.comparison-pair > div')).toHaveLength(1)
  expect(w.text()).not.toContain('编写校验逻辑')
  expect(w.findAll('.comparison-alone').map((x) => x.text())).toEqual([
    '仅上次列出Redis（岗位第 2 句）',
    '仅本次列出Docker（岗位第 4 句）',
  ])
  expect(w.text()).toContain('未列出不代表已经满足')
  w.unmount()
})

it('有线索、缺证和词表补充信息按两次实际引用列出，不携带更早的草稿', () => {
  const { previous, report } = fixture()
  previous.report.advice.items[0].status = 'related'
  report.advice.items[0].localEvidence = true
  report.advice.items[2] = item(2, 'Redis', after)
  previous.comparison = compareFindings(previous, after, report)
  const comparison = compareFindings(previous, after, report)!
  expect(comparison.pairs.map((p) => p.difference)).toEqual(['quotes', 'status', 'same'])
  expect(JSON.stringify(comparison)).not.toContain('comparison')
  expect(JSON.stringify(comparison)).not.toContain('仅用于模拟')
  const w = mount(ReviewComparison, { props: { comparison } })
  expect(w.text()).toContain('判断变化 1 项')
  expect(w.text()).toContain('技能词表补充定位')
  expect(w.text()).toContain('有相关线索')
  expect(w.text()).toContain('有实践描述')
  expect(w.text()).toContain('未引用简历原句')
  w.unmount()
})

it('相同技术名位于不同岗位句子、同一要点重复时均不猜测对应关系', () => {
  const { previous } = fixture()
  const self = item(2, 'Redis', after)
  const report = response([item(5, 'Java', after, 1), self, self])
  const comparison = compareFindings(previous, after, report)!
  expect(comparison.pairs).toEqual([])
  expect(comparison.ambiguous).toBe(1)
  expect(comparison.priorOnly[0]).toEqual({ number: 1, point: 'Java' })
  expect(comparison.currentOnly[0]).toEqual({ number: 5, point: 'Java' })
  const w = mount(ReviewComparison, { props: { comparison } })
  expect(w.text()).toContain('没有可直接对比')
  expect(w.text()).toContain('无法一一对应')
  w.unmount()
})

it('换简历、岗位、来源、模型或提示词版本时不展示旧的分析与经历', () => {
  const { previous, report } = fixture()
  for (const input of [
    before,
    { ...after, resume: '另一份简历。' },
    { ...after, posting: posting + '另一个岗位。' },
    { ...after, source: 'summary' as const },
  ]) {
    expect(compareFindings(previous, input, report)).toBeUndefined()
  }
  expect(compareFindings(previous, after, { ...report, version: 'next' })).toBeUndefined()
  expect(compareFindings(previous, after, { ...report, digest: 'a'.repeat(64) })).toBeUndefined()
  expect(compareFindings(previous, after, { ...report, model: 'another' })).toBeUndefined()
})
