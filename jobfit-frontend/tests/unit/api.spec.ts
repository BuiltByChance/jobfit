import { test, it, expect, vi } from 'vitest'
import { ApiError, api, loadJobs, query, salary, months, session, messageOf } from '../../src/api'
import {
  syncSession,
  guidedDemo,
  selected,
  options,
  selectResume,
  savedCount,
  resumes,
  user,
  dialog,
  recoverSession,
} from '../../src/state'
import { response, profile, optionsData, candidate, pageData } from './fixtures'
import type { PayUnit } from '../../src/types'

it.each<[PayUnit, number | null, number | null, string]>([
  ['DAY', 100, 200, '100–200 元/天'],
  ['DAY', 120, 120, '120 元/天'],
  ['MONTH', 8500, 12000, '8.5–12K/月'],
  ['MONTH', 12500, 12500, '12.5K/月'],
  ['MONTH', 9999, 15000, '9999–15000 元/月'],
  ['NEGOTIABLE', null, null, '薪资面议'],
  ['UNKNOWN', null, null, '薪资未披露'],
  ['DAY', null, 200, '薪资未披露'],
])('保留计薪单位 %s %s %s', (salaryUnit, salaryMin, salaryMax, display) => {
  expect(salary({ salaryUnit, salaryMin, salaryMax })).toBe(display)
})
test('区分经验不限和未披露', () => {
  expect(months(null)).toBe('经验未披露')
  expect(months(0)).toBe('经验不限')
  expect(months(12)).toContain('12 个月')
})
test('将薪资和匹配筛选条件精确编码，保留 0 值并忽略缺省值', () => {
  const path = query(
    {
      q: '  C++ & SQL  ',
      city: '广州',
      type: '',
      category: '',
      pay: 'DAY:0:149',
      source: 'public',
      sort: 'match',
    },
    0,
    false,
    1,
  )
  expect(Object.fromEntries(new URL(path, 'https://example.org').searchParams)).toEqual({
    q: 'C++ & SQL',
    city: '广州',
    unit: 'DAY',
    minSalary: '0',
    maxSalary: '149',
    sort: 'match',
    resumeId: '0',
    saved: 'false',
    source: 'public',
    page: '1',
    size: '6',
  })
})
test('会话更新后，表单和 JSON 都携带最新 CSRF，GET 不传写入凭证', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ user: null, csrfToken: 'before' }))
    .mockResolvedValueOnce(response(undefined, 204))
    .mockResolvedValueOnce(response({ user: profile, csrfToken: 'after', persistent: true }))
    .mockResolvedValueOnce(response({ ok: true }))
  vi.stubGlobal('fetch', fetch)
  expect(await session()).toEqual({ user: null, guidedDemo: false, persistent: false })
  const form = new URLSearchParams({ username: 'test' })
  await api('/auth/login', 'POST', form)
  expect(await session()).toEqual({ user: profile, guidedDemo: false, persistent: true })
  expect(await api('/account', 'PUT', { displayName: '新昵称' })).toEqual({ ok: true })
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('X-CSRF-TOKEN')
  expect(fetch.mock.calls[1][1].body).toBe(form)
  expect(fetch.mock.calls[1][1].headers['X-CSRF-TOKEN']).toBe('before')
  expect(fetch.mock.calls[3][1]).toMatchObject({
    headers: { 'X-CSRF-TOKEN': 'after', 'Content-Type': 'application/json' },
    credentials: 'same-origin',
  })
})
test('服务器错误只显示 API 信息或通用提示，忽略非 JSON 的响应', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(response({ message: '岗位已删除' }, 404))
      .mockResolvedValueOnce(new Response('<h1>Internal error</h1>', { status: 500 })),
  )
  await expect(api('/jobs/9')).rejects.toMatchObject({ message: '岗位已删除', status: 404 })
  await expect(api('/jobs')).rejects.toThrow('暂时无法连接服务')
  expect(messageOf(new TypeError('raw error'))).toContain('请检查后重试')
})
const limited = (hint?: string) =>
  new Response('<p>Slow down</p>', {
    status: 429,
    headers: hint ? { 'Retry-After': hint } : {},
  })
const list = '/jobs?q=C%2B%2B&city=%E5%B9%BF%E5%B7%9E&page=2'

it.each([
  [undefined, 1000],
  ['0', 1000],
  ['2', 2000],
  ['Sun, 27 Dec 2026 03:00:03 GMT', 3000],
] as const)('限流提示 %s 时等待 %d 毫秒，保持同一查询和取消信号', async (hint, ms) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-27T03:00:00Z'))
  const fetch = vi.fn().mockResolvedValueOnce(limited(hint)).mockResolvedValueOnce(response(pageData))
  vi.stubGlobal('fetch', fetch)
  const { signal } = new AbortController()
  const wait = vi.fn()
  const request = loadJobs(list, signal, wait)
  await vi.advanceTimersByTimeAsync(ms - 1)
  expect(wait).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  await expect(request).resolves.toEqual(pageData)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch.mock.calls[0][0]).toBe('/api' + list)
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', signal })
  expect(fetch.mock.calls[1]).toEqual(fetch.mock.calls[0])
  expect(vi.getTimerCount()).toBe(0)
})
test('查询被替换或页面离开时取消等待，不重发旧条件', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn().mockResolvedValueOnce(limited())
  vi.stubGlobal('fetch', fetch)
  const controller = new AbortController()
  const pending = loadJobs(list, controller.signal, vi.fn())
  await vi.advanceTimersByTimeAsync(50)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(5000)
  expect(fetch).toHaveBeenCalledOnce()
})
test('持续限流只重试一次，最后给出准确提示，不暴露代理错误页', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn().mockResolvedValueOnce(limited()).mockResolvedValueOnce(limited())
  vi.stubGlobal('fetch', fetch)
  const assertion = expect(loadJobs(list, new AbortController().signal, vi.fn())).rejects.toMatchObject({
    status: 429,
    message: '当前请求较多，请稍后再试。',
  })
  await vi.advanceTimersByTimeAsync(10000)
  await assertion
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})
it.each(['4', '60', 'bad', '-1', '1.5', 'Mon, 28 Dec 2026 11:00:00 GMT'])(
  '收到 %s 时不自动重发',
  async (hint) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-27T03:00:00Z'))
    const fetch = vi.fn().mockResolvedValueOnce(limited(hint))
    vi.stubGlobal('fetch', fetch)
    const wait = vi.fn()
    await expect(loadJobs(list, new AbortController().signal, wait)).rejects.toMatchObject({
      status: 429,
    })
    expect(wait).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledOnce()
  },
)
test('其他错误和登录、简历分析、投递、会话均只请求一次，保留服务端说明', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ message: '切换查询方式' }, 503))
    .mockResolvedValueOnce(response({ message: '今日额度已用完' }, 429))
    .mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(limited())
    .mockResolvedValueOnce(limited())
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  const wait = vi.fn()
  await expect(loadJobs(list, signal, wait)).rejects.toMatchObject({
    status: 503,
    message: '切换查询方式',
  })
  await expect(api('/review/analysis', 'POST', {}, signal)).rejects.toMatchObject({
    status: 429,
    message: '今日额度已用完',
  })
  await expect(api('/auth/login', 'POST', {}, signal)).rejects.toMatchObject({ status: 429 })
  await expect(api('/applications', 'POST', {}, signal)).rejects.toMatchObject({ status: 429 })
  await expect(api('/session', 'GET', undefined, signal)).rejects.toMatchObject({ status: 429 })
  expect(wait).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(5)
})
test('上次简历偏好按账号隔离，过期会话清空私人简历和收藏数量', async () => {
  options.value = optionsData
  const mine = { ...candidate, id: 8, title: '我的简历' }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ user: profile, csrfToken: 'test' }))
    .mockResolvedValueOnce(response([mine]))
    .mockResolvedValueOnce(response({ savedCount: 2 }))
    .mockResolvedValueOnce(response({ user: null, csrfToken: 'new' }))
  vi.stubGlobal('fetch', fetch)
  await syncSession()
  expect(selected.value).toEqual(mine)
  expect(savedCount.value).toBe(2)
  selectResume(0)
  expect(selected.value).toEqual(candidate)
  selectResume(8)
  expect(localStorage.getItem('jobfit:resume:' + profile.id)).toBe('8')
  await recoverSession(new ApiError('请登录', 401))
  expect(user.value).toBeNull()
  expect(selected.value).toEqual(candidate)
  expect(resumes.value).toHaveLength(0)
  expect(savedCount.value).toBe(0)
  expect(dialog.value).toBe('login')
})
test('演示服务重启可能复用账号编号，不沿用或改写上一次的简历偏好', async () => {
  const key = 'jobfit:resume:' + profile.id
  localStorage.setItem(key, '17')
  const latest = { ...candidate, id: 26, title: '当前项目版' }
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(response({ user: profile, csrfToken: 'test', guidedDemo: true }))
      .mockResolvedValueOnce(response([latest, { ...candidate, id: 17 }]))
      .mockResolvedValueOnce(response({ savedCount: 0 }))
      .mockResolvedValueOnce(response({ user: null, csrfToken: 'next' })),
  )
  await syncSession()
  expect(guidedDemo.value).toBe(true)
  expect(selected.value).toEqual(latest)
  selectResume(0)
  expect(localStorage.getItem(key)).toBe('17')
  await syncSession()
  expect(guidedDemo.value).toBe(false)
})
