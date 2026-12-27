import { mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import ReviewResults from '../../src/components/ReviewResults.vue'
import { options } from '../../src/state'
import { optionsData } from './fixtures'
import {
  extract,
  sections,
  draftText,
  type AnalysisItem,
  type Materials,
  type ReviewSession,
} from '../../src/review/analysis'
import { unlistedSkills } from '../../src/review/unlisted'

const terms = [
  'Vue',
  'React',
  'TypeScript',
  'CSS',
  'Vitest',
  'Playwright',
  'Go',
  'Java',
  'JavaScript',
  'MySQL',
  'C++',
].map((label) => ({ label, aliases: label === 'Go' ? ['Golang'] : [] }))
const sent: Materials = {
  source: 'summary',
  posting:
    '职位　前端开发实习\n任职要求提到　Vue、React、TypeScript\n岗位职责提到　CSS、Vitest、Playwright\n职位名称提到　Playwright、Go、Java',
  resume:
    '我用 Vue3 开发了问卷工具。\n📚 下一步学习 Playwright，不把 Playwright 写成实战。\n\n我的项目使用 Golang 和 JavaScript。',
}
const items: AnalysisItem[] = ['Vue', 'React', 'TypeScript', 'CSS', 'Vitest'].map((point, index) => ({
  point,
  target: sections(sent.posting)[index < 3 ? 1 : 2],
  status: 'missing',
  evidence: [],
  action: 'skip',
  tip: '核对实际经历。',
}))
const report = { model: 'fixture', version: 'analysis5', remaining: 10, advice: { items, omitted: 0 } }

afterEach(() => {
  options.value = undefined
  vi.unstubAllGlobals()
})

it('只用确认后的摘要，按技能去重且保留全部出处，查别名和原句，不把 JavaScript 认作 Java', () => {
  const rows = unlistedSkills(sent, items, terms)
  expect(rows.map((s) => [s.label, s.sources])).toEqual([
    ['Playwright', [3, 4]],
    ['Go', [4]],
    ['Java', [4]],
  ])
  expect(rows.map((s) => s.mentions.map((p) => p.number))).toEqual([[2], [3], []])
  expect(extract(sent.resume, rows[0].mentions[0])).toBe(
    '📚 下一步学习 Playwright，不把 Playwright 写成实战。',
  )
  expect(
    unlistedSkills(
      { ...sent, posting: '技能标签　Vue、Go' },
      [{ ...items[0], target: sections('技能标签　Vue、Go')[0] }],
      terms,
    ).map((s) => s.label),
  ).toEqual(['Go'])
})

it('不为岗位原文、未收录的自由文本、含义不确定的组合或来源错位的结果推断遗漏', () => {
  expect(unlistedSkills({ ...sent, source: 'description' }, items, terms)).toEqual([])
  expect(unlistedSkills(sent, items)).toEqual([])
  expect(unlistedSkills(sent, [], terms)).toEqual([])
  expect(unlistedSkills({ ...sent, posting: sent.posting + ' 最好有经验' }, items, terms)).toEqual([])
  expect(unlistedSkills(sent, [{ ...items[0], point: 'Vue、React' }], terms)).toEqual([])
  expect(unlistedSkills(sent, [{ ...items[0], point: 'CSS' }], terms)).toEqual([])
  expect(unlistedSkills(sent, [...items, items[0]], terms)).toEqual([])
  expect(
    unlistedSkills(
      { ...sent, posting: sent.posting.split('\n').slice(0, 2).join('\n') },
      items.slice(0, 3),
      terms,
    ),
  ).toEqual([])
})

it('展开未单列技能，选原句编辑并还原，切换技能后收起全部原句，不产生额外请求', async () => {
  options.value = { ...optionsData, skillDictionary: terms }
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const session: ReviewSession = { sent, report, edits: {} }
  const w = mount(ReviewResults, { props: { session } })
  const toggle = w.get('.unlisted-toggle')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  await toggle.trigger('click')
  expect(w.get('.unlisted').text()).toContain('岗位摘要第 3、4 句')
  expect(w.findAll('.unlisted .result-lines button')).toHaveLength(1)
  await w.get('.unlisted .result-lines button').trigger('click')
  expect(w.text()).toContain('本机核对 · Playwright')
  const edit = w.get<HTMLTextAreaElement>('#edit-evidence')
  expect(edit.element.value).toContain('下一步学习')
  await edit.setValue('计划用 Playwright 核对问卷提交流程。')
  await w.get('.analysis-buttons .primary').trigger('click')
  const changed = w.emitted<[ReviewSession]>('save')![0][0]
  await w.setProps({ session: changed })
  expect(draftText(changed)).toBe(
    sent.resume.replace(sent.resume.split('\n')[1], '计划用 Playwright 核对问卷提交流程。'),
  )
  expect(changed.report).toEqual(report)
  expect(w.get('.unlisted').text()).toContain('草稿中已修改')
  await w.get('.unlisted .result-lines button').trigger('click')
  await w.get('.analysis-buttons .link').trigger('click')
  const restored = w.emitted<[ReviewSession]>('save')![1][0]
  expect(draftText(restored)).toBe(sent.resume)
  await w.setProps({ session: restored })
  await w.findAll('.unlisted-labels button')[2].trigger('click')
  expect(w.get('.unlisted').text()).toContain('没在简历中找到')
  expect(w.find('.unlisted .result-lines').exists()).toBe(false)
  await w.get('.unlisted-content .link').trigger('click')
  expect(w.findAll('.unlisted .result-lines button')).toHaveLength(3)
  await w.get('.unlisted .line-search input').setValue('问卷')
  expect(w.findAll('.unlisted .result-lines button')).toHaveLength(1)
  expect(w.get('.unlisted .result-lines button').text()).toContain('第 1 句')
  await w.findAll('.unlisted-labels button')[1].trigger('click')
  await nextTick()
  expect(w.find('.line-search').exists()).toBe(false)
  expect(w.findAll('.unlisted .result-lines button')).toHaveLength(1)
  expect(w.get('.unlisted .result-lines').text()).toContain('Golang')
  await w.get('.unlisted-toggle').trigger('click')
  expect(w.find('.unlisted-content').exists()).toBe(false)
  expect(fetchMock).not.toHaveBeenCalled()
  w.unmount()
})
