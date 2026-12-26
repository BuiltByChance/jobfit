import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import ResumeComparison from '../../src/components/ResumeComparison.vue'
import { candidate, intern, response } from './fixtures'
import { recoverSession, selection } from '../../src/state'

vi.mock('../../src/state', async (original) => ({
  ...(await original<typeof import('../../src/state')>()),
  recoverSession: vi.fn(),
}))

const own = { ...candidate, id: 5, title: '开发版' }
const plus = { ...candidate, id: 9, title: '项目版' }
const base = { id: own.id, title: own.title, match: intern.match }
const full: typeof intern.match = {
  ...intern.match,
  covered: [...intern.job.skills],
  missing: [],
  skills: 60,
  total: 100,
}
const result = (id = 9, match = full) => ({
  jobId: intern.job.id,
  company: intern.job.company,
  title: intern.job.title,
  base,
  other: { id, title: id === 0 ? candidate.title : plus.title, match },
})
function render() {
  return mount(ResumeComparison, {
    props: { job: intern.job, base: own, choices: [plus, candidate] },
    global: { stubs: { teleport: true } },
  })
}

it('同一岗位对比两版，只读接口区分原始分差、匹配度百分点和不计分项', async () => {
  const request = vi.fn().mockResolvedValue(response(result()))
  vi.stubGlobal('fetch', request)
  const w = render()
  expect(w.text()).toContain('正在计算')
  await flushPromises()
  expect(request).toHaveBeenCalledWith(
    '/api/matches/3/compare?base=5&other=9',
    expect.objectContaining({ method: 'GET', body: undefined, signal: expect.anything() }),
  )
  expect(w.get('[role=status]').text()).toBe('对照版高 24 个百分点')
  expect(w.get('.changes').text()).toContain('新增匹配SQL')
  expect(w.findAll('tbody tr').map((r) => r.findAll('td').map((c) => c.text()))).toEqual([
    ['40', '60', '+20'],
    ['15', '15', '0'],
    ['不计分', '不计分', '—'],
    ['10', '10', '0'],
    ['不计分', '不计分', '—'],
  ])
  expect(w.text()).toContain('满分 85 分')
  expect(w.text()).toContain('日薪不与期望月薪比较')
})

it('快速切到示例版时丢弃晚到的对照结果，保留原选中简历和替代技能组', async () => {
  const previous = selection.value
  let finish!: (res: Response) => void
  const request = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValueOnce(
      response(
        result(0, {
          ...intern.match,
          skills: 20,
          covered: ['Vue'],
          missing: ['Java / Go', 'SQL'],
          total: 53,
        }),
      ),
    )
  vi.stubGlobal('fetch', request)
  const w = render()
  await w.get('select').setValue('0')
  await flushPromises()
  expect(request.mock.calls[0][1].signal.aborted).toBe(true)
  expect(request.mock.calls[1][0]).toBe('/api/matches/3/compare?base=5&other=0')
  finish(response(result()))
  await flushPromises()
  expect(w.get('[role=status]').text()).toBe('对照版低 23 个百分点')
  expect(w.get('.changes').text()).toContain('不再匹配Java / Go')
  expect(w.get('.loss').text()).toBe('-20')
  expect(selection.value).toBe(previous)
  w.unmount()
  expect(request.mock.calls[1][1].signal.aborted).toBe(true)
})

it('已删除版本可重试，拒绝错配响应，同分时也显示标签发生的替换', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(response({ message: '找不到简历' }, 404))
    .mockResolvedValueOnce(response(result(0)))
    .mockResolvedValueOnce(
      response(result(9, { ...intern.match, covered: ['SQL', 'Vue'], missing: ['Java / Go'] })),
    )
  vi.stubGlobal('fetch', request)
  const w = render()
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('找不到简历')
  await w.get('.problem button').trigger('click')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('已变更')
  expect(w.find('table').exists()).toBe(false)
  await w.get('.problem button').trigger('click')
  await flushPromises()
  expect(w.get('[role=status]').text()).toBe('两版匹配度相同')
  expect(w.get('.changes').text()).toContain('新增匹配SQL')
  expect(w.get('.changes').text()).toContain('不再匹配Java / Go')
})

it('会话失效时先关闭对话框，再交给统一的登录恢复流程', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ message: '请登录' }, 401)))
  const w = render()
  await flushPromises()
  expect(w.emitted('close')).toEqual([[]])
  expect(recoverSession).toHaveBeenCalledWith(expect.objectContaining({ status: 401 }))
  expect(w.find('table').exists()).toBe(false)
})

it('移除已选版本时使用剩下的示例，加载期间清空旧数据，计入的零分保持为零', async () => {
  const match = { ...intern.match, salary: 0, experience: 0, available: 100, total: 65 }
  const first = { ...result(), base: { ...base, match }, other: { id: 9, title: plus.title, match } }
  const request = vi
    .fn()
    .mockResolvedValueOnce(response(first))
    .mockImplementationOnce(() => new Promise(() => {}))
  vi.stubGlobal('fetch', request)
  const w = mount(ResumeComparison, {
    props: {
      job: {
        ...intern.job,
        experienceMonths: 12,
        salaryUnit: 'MONTH',
        salaryMin: 4000,
        salaryMax: 6000,
      },
      base: own,
      choices: [plus, candidate],
    },
    global: { stubs: { teleport: true } },
  })
  await flushPromises()
  expect(w.text()).toContain('两版匹配到的岗位技能组相同')
  expect(w.text()).not.toContain('不计分')
  expect(
    w
      .findAll('tbody tr')[4]
      .findAll('td')
      .map((c) => c.text()),
  ).toEqual(['0', '0', '0'])
  await w.setProps({ choices: [candidate] })
  await nextTick()
  expect(request.mock.calls[1][0]).toContain('other=0')
  expect(w.find('table').exists()).toBe(false)
  expect(w.get('[role=status]').text()).toContain('正在计算')
})
