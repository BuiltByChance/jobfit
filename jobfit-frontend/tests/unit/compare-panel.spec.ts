import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import CompareAction from '../../src/components/CompareAction.vue'
import ComparisonBar from '../../src/components/ComparisonBar.vue'
import { catalogChoice, choices, clearChoices, indexChoice, toggleChoice } from '../../src/comparison'
import { dialog, feedback, options, resumes, selection, user } from '../../src/state'
import { editor } from '../../src/tracking'
import { candidate, intern, optionsData, profile, response } from './fixtures'

const global = { stubs: { teleport: true } }
const first = catalogChoice({ ...intern.job, description: '实习 3 个月。' })
const other = catalogChoice({ ...intern.job, id: 4, city: '上海', sourceUrl: null, sourceName: null })
const opening = {
  id: 'other',
  title: '开发岗位',
  company: '测试单位',
  kind: '实习',
  cities: ['深圳'],
  family: '研发',
  degree: '本科',
  duties: '开发云平台。',
  requirements: '每周出勤 4 天，了解 JS 优先。',
  url: 'https://example.org/job/other',
  seen: '2026-09-18T00:00:00Z',
  deadline: '2099-12-31',
  text_seen: '',
}
const indexed = indexChoice(opening, false)
beforeEach(() => {
  clearChoices()
  user.value = null
  selection.value = 0
  resumes.value = []
  dialog.value = null
  editor.value = undefined
  options.value = { ...optionsData, skillDictionary: [{ label: 'JavaScript', aliases: ['JS'] }] }
})

async function open() {
  const bar = mount(ComparisonBar, { global })
  await bar.get('button.primary').trigger('click')
  expect(bar.get('dialog').attributes('aria-label')).toBe('岗位对比')
  return bar
}

it('重复点击切换入选状态，选满后提示移除，不替换第一个岗位', async () => {
  vi.useFakeTimers()
  const w = mount(CompareAction, { props: { entry: first } })
  await w.get('button').trigger('click')
  expect(w.get('button').attributes('aria-pressed')).toBe('true')
  await w.setProps({ entry: indexed })
  expect(w.text()).toBe('加入对比')
  await w.get('button').trigger('click')
  toggleChoice(other)
  await w.setProps({ entry: indexChoice(opening, true) })
  await w.get('button').trigger('click')
  expect(w.get('button').attributes('aria-pressed')).toBe('false')
  expect(feedback.value).toContain('已选满 3 个岗位')
  expect(choices.value[0].key).toBe(first.key)
  await w.setProps({ entry: first })
  expect(w.text()).toBe('已加入对比')
  await w.get('button').trigger('click')
  expect(choices.value).toHaveLength(2)
  vi.runAllTimers()
})

it('仅隐藏相同的基本条件，保留两列的原句、出处、日期与安全外链', async () => {
  toggleChoice(first)
  toggleChoice(indexed)
  const w = await open()
  expect(w.findAll('.compare-heading')).toHaveLength(2)
  expect(w.get('table').text()).toContain('150–200 元/天')
  expect(w.get('table').text()).toContain('索引未收录薪资')
  expect(w.findAll('.past')).toHaveLength(1)
  expect(w.findAll('.basic')).toHaveLength(6)
  await w.get('input[type=checkbox]').setValue(true)
  expect(w.findAll('.basic th').map((cell) => cell.text())).toEqual([
    '工作城市',
    '薪资',
    '工作经验',
    '截止日',
  ])
  expect(w.findAll('.application-checks mark').map((mark) => mark.text())).toEqual([
    '实习 3 个月',
    '每周出勤 4 天',
  ])
  expect(w.findAll('.posting-copy')[1].text()).toContain(opening.duties)
  expect(w.findAll('a').map((a) => a.attributes('href'))).toEqual([intern.job.sourceUrl, opening.url])
  expect(w.findAll('a').every((a) => a.attributes('rel') === 'noopener noreferrer')).toBe(true)
  await w.get('.remove-choice').trigger('click')
  expect(w.findAll('.basic')).toHaveLength(6)
  expect(w.find('input').exists()).toBe(false)
  expect(w.get('.compare-heading').text()).toContain('A开发岗位')
  expect(w.text()).toContain('再加入一个岗位')
  await w.get('dialog').trigger('cancel')
  expect(w.find('dialog').exists()).toBe(false)
  expect(choices.value).toHaveLength(1)
  await w.get('.compare-chips button').trigger('click')
  expect(choices.value).toHaveLength(0)
})

it('更换当前简历后同时更新两种技能依据，不混入任意招聘排序分', async () => {
  user.value = profile
  resumes.value = [{ ...candidate, id: 9, title: '新版', skills: ['JS', 'SQL'] }]
  toggleChoice(first)
  toggleChoice(indexed)
  const w = await open()
  const listed = () => w.findAll('.listed').map((el) => el.text())
  expect(listed()).toEqual(['Java / Go', '暂无重合'])
  await w.get('select').setValue('9')
  expect(selection.value).toBe(9)
  expect(listed()).toEqual(['SQL', 'JavaScript'])
  expect(w.text()).toContain('依据 · 正文提及')
  expect(w.text()).toContain('依据 · 岗位标签')
  expect(w.text()).not.toContain('匹配分')
  await w.get('.compare-tools button').trigger('click')
  expect(choices.value).toHaveLength(0)
})

it('检索示例和可投递入口并存，直接记录指定列，未确认前不保存', async () => {
  user.value = profile
  const fetch = vi.fn(async () => response([]))
  vi.stubGlobal('fetch', fetch)
  toggleChoice(indexChoice(opening, true))
  toggleChoice(indexed)
  const w = await open()
  expect(w.text()).toContain('仅供检索演示')
  expect(w.findAll('a')).toHaveLength(1)
  expect(fetch).not.toHaveBeenCalled()
  await w.get('.track-action').trigger('click')
  await flushPromises()
  expect(w.find('dialog').exists()).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledWith('/api/applications', expect.objectContaining({ method: 'GET' }))
  expect(editor.value?.target).toMatchObject({
    sourceType: 'INDEX',
    sourceUrl: opening.url,
    city: '深圳',
  })
  expect(choices.value).toHaveLength(2)
})

it('无额外提示时保留原文入口，访客记录前先登录', async () => {
  toggleChoice(other)
  const w = await open()
  expect(w.text()).toContain('未发现额外提示')
  expect(w.text()).toContain(intern.job.description)
  await w.get('.track-action').trigger('click')
  expect(dialog.value).toBe('login')
  expect(w.find('dialog').exists()).toBe(false)
  dialog.value = null
  await nextTick()
  expect(editor.value).toBeUndefined()
})
