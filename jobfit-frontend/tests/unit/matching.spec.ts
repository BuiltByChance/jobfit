import { mount, RouterLinkStub } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import MatchBridge from '../../src/components/MatchBridge.vue'
import JobDetail from '../../src/components/JobDetail.vue'
import { candidate, intern, optionsData } from './fixtures'
import { options, resumes, selection } from '../../src/state'

it('没有技能证据时保留原文与条件说明，不给出百分比或全部匹配结论', async () => {
  const item = {
    ...intern,
    job: {
      ...intern.job,
      board: true,
      skills: [],
      city: '',
      education: '',
      sourceUrl: 'https://jobs.example.org/#/detail/5',
    },
    match: {
      ...intern.match,
      skills: null,
      total: null,
      city: null,
      education: null,
      available: 0,
      covered: [],
      missing: [],
    },
  }
  const w = mount(JobDetail, {
    props: { item, resume: candidate, saving: false },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
  await vi.waitFor(() => expect(w.text()).toContain('暂不评分'))
  expect(w.find('.ring').exists()).toBe(false)
  expect(w.text()).not.toContain('全部匹配')
  expect(w.text()).toContain('城市未注明')
  expect(w.text()).toContain('学历未注明')
  expect(w.get('a.job-source').attributes('href')).toBe(item.job.sourceUrl)
  await w.get('.insight button[aria-expanded]').trigger('click')
  await vi.waitFor(() => expect(w.text()).toContain('以上条件仅供参考'))
  expect(w.text()).not.toMatch(/NaN|null%|0%/)
  await w.setProps({ item: { ...item, job: { ...item.job, sourceUrl: 'javascript:void(0)' } } })
  expect(w.find('.job-source').exists()).toBe(false)
})

it('切换岗位时，标题、原文链接和评分卡在同一次页面更新中切换', async () => {
  const first = { ...intern, job: { ...intern.job, board: true, id: 2 ** 52 + 3 } }
  const w = mount(JobDetail, {
    props: { item: first, resume: candidate, saving: false },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
  await vi.waitFor(() => expect(w.get('.ring strong').text()).toBe('76%'))
  const next = {
    ...intern,
    job: {
      ...first.job,
      id: 2 ** 52 + 4,
      title: '应用开发实习生',
      skills: ['Java'],
      sourceUrl: 'https://example.org/jobs/4',
    },
    match: { ...intern.match, total: 100, skills: 60, covered: ['Java'], missing: [] },
  }
  // Wait only for Vue's patch. Waiting for a second render would hide a stale score.
  await w.setProps({ item: next })
  expect(w.get('h2').text()).toBe(next.job.title)
  expect(w.get('a.job-source').attributes('href')).toBe(next.job.sourceUrl)
  expect(w.get('.ring strong').text()).toBe('100%')
  expect(w.find('.missing').exists()).toBe(false)
  await w.setProps({ item: first })
  expect(w.get('.ring strong').text()).toBe('76%')
  expect(w.get('.missing').text()).toContain('SQL')
})

it('React 评分卡只在有对照版时回传对比事件，开关入口保留已展开的明细', async () => {
  const w = mount(MatchBridge, { props: { item: intern, resume: candidate } })
  await vi.waitFor(() => expect(w.find('button[aria-expanded]').exists()).toBe(true))
  expect(w.find('[aria-haspopup="dialog"]').exists()).toBe(false)
  await w.get('button[aria-expanded]').trigger('click')
  await vi.waitFor(() => expect(w.find('.score-details').exists()).toBe(true))
  await w.setProps({ canCompare: true })
  await vi.waitFor(() => expect(w.find('[aria-haspopup="dialog"]').exists()).toBe(true))
  await w.get('[aria-haspopup="dialog"]').trigger('click')
  expect(w.emitted('compare')).toEqual([[]])
  await w.setProps({ canCompare: false })
  await vi.waitFor(() => expect(w.find('[aria-haspopup="dialog"]').exists()).toBe(false))
  expect(w.find('.score-details').exists()).toBe(true)
})

it('MatchBridge 挂载 React 评分卡，明细区分不适用和 0 分，并回传查看规则事件', async () => {
  const w = mount(MatchBridge, { props: { item: intern, resume: candidate } })
  await vi.waitFor(() => expect(w.findAll('.has')).toHaveLength(2))
  expect(w.get('.missing').attributes('title')).toContain('未提及')
  expect(w.get('.ring strong').text()).toBe('76%')
  await w.get('.insight button').trigger('click')
  await vi.waitFor(() => expect(w.findAll('.score-line')).toHaveLength(5))
  expect(w.text()).toContain('日薪不与期望月薪比较')
  expect(w.text()).toContain('65 / 85')
  expect(w.text()).toContain('同一组中满足一项即可')
  await w.get('.score-details button').trigger('click')
  expect(w.emitted('rules')).toHaveLength(1)
  await w.setProps({ resume: { ...candidate, id: 10 } })
  await vi.waitFor(() => expect(w.find('.score-details').exists()).toBe(false))
  const item = {
    ...intern,
    job: {
      ...intern.job,
      id: 4,
      salaryUnit: 'MONTH' as const,
      salaryMin: 4000,
      salaryMax: 6000,
      experienceMonths: 12,
    },
    match: {
      ...intern.match,
      skills: 60,
      covered: intern.job.skills,
      missing: [],
      total: 85,
      available: 100,
      salary: 0,
      experience: 0,
    },
  }
  await w.setProps({ item })
  await vi.waitFor(() => expect(w.text()).toContain('技能标签全部匹配'))
  await w.get('.insight button').trigger('click')
  await vi.waitFor(() => expect(w.text()).toContain('0 / 5'))
  expect(w.text()).toContain('0 / 10')
  expect(w.text()).toContain('4–6K/月')
  const host = w.element
  w.unmount()
  expect(host.childElementCount).toBe(0)
})
it('JobDetail 仅展示可追溯外链，标明已过期，切换简历并触发收藏事件', async () => {
  options.value = optionsData
  resumes.value = [{ ...candidate, id: 4, title: '个人版' }]
  const w = mount(JobDetail, {
    props: { item: intern, resume: candidate, saving: false },
    global: { stubs: { RouterLink: RouterLinkStub, MatchBridge: true } },
  })
  const a = w.get('a[target=_blank]')
  expect(a.attributes('href')).toBe(intern.job.sourceUrl)
  expect(a.attributes('rel')).toContain('noreferrer')
  expect(w.text()).toContain('已过标注截止日')
  await w.get('select').setValue('4')
  expect(selection.value).toBe(4)
  await w.get('.save-job').trigger('click')
  expect(w.emitted('save')).toEqual([[]])
  await w.setProps({
    saving: true,
    item: {
      ...intern,
      job: { ...intern.job, sample: true, sourceUrl: null, description: '2028届，时间可协商。' },
    },
  })
  expect(w.get('.save-job').attributes('disabled')).toBeDefined()
  expect(w.get('.application-checks mark').text()).toBe('2028届')
  expect(w.get('.check-source').text()).toBe('岗位描述')
  expect(w.find('a[target=_blank]').exists()).toBe(false)
  expect(w.text()).toContain('无投递入口')
})
