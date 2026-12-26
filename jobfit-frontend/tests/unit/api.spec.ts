import { test, it, expect, vi } from 'vitest'
import { ApiError, api, query, salary, months, session, messageOf } from '../../src/api'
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
import { response, profile, optionsData, candidate } from './fixtures'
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
