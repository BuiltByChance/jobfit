import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, it, expect, vi } from 'vitest'
import SearchLab from '../../src/views/SearchLab.vue'
import CatalogStatus from '../../src/components/CatalogStatus.vue'
import type { CatalogInfo } from '../../src/lab'
import JobSkills from '../../src/components/JobSkills.vue'
import { canUseLab, localDate, originalLink, loadLab, indexPort, type Query } from '../../src/lab'
import { options, user, resumes, selection } from '../../src/state'
import { optionsData, profile, candidate } from './fixtures'

const meta = {
  version: 1,
  total: 24,
  sample: false,
  cities: ['广州', '深圳'],
  degrees: ['本科'],
  latest: '2026-12-20',
  pageSize: 8,
  interns: 6,
}
const catalog: CatalogInfo = {
  source: 'Job Radar',
  revision: 2,
  action: 'publish',
  generation: 'example',
  id: 'batch-b',
  token: '2:batch-b:2026-12-21',
  latest: '2026-12-20',
  days: 7,
  at: '2026-12-20T23:45:00Z',
  asOf: '2026-12-21',
  stale: false,
  expired: 2,
  unknownDeadline: 8,
  refreshFailed: false,
  summary: {
    total: 24,
    before: 25,
    added: 2,
    updated: 4,
    observed: 17,
    removed: 3,
    same: 1,
    fields: { title: 2, cities: 3 },
    reasons: { 已标记关闭: 1, 最近采集中缺席: 2 },
  },
}
function response(body: unknown, status = 200) {
  return { ok: status === 200, status, json: async () => body }
}
const hit = {
  job: {
    id: 'a',
    title: '研发职位',
    company: '示例单位',
    kind: '实习',
    cities: ['广州'],
    duties: '编写代码',
    requirements: '熟悉 Java',
    family: '开发',
    degree: '本科',
    url: 'https://example.org/job',
    seen: '2026-12-20T16:00:00Z',
    deadline: '2027-01-01',
    text_seen: '2026-12-19T01:00:00Z',
  },
  score: 2.51,
  evidence: [
    {
      token: 'java',
      document_frequency: 6,
      idf: 1.1,
      fields: { 要求: 2 },
      adjusted_tf: 1.2,
      contribution: 2.51,
    },
  ],
}
const comparison = {
  jobId: 'a',
  standings: [
    { model: 'cosine', rank: 9, group_rank: 9, score: 0.45, evidence: hit.evidence },
    { model: 'bm25', rank: null, group_rank: 3, score: 3.81, evidence: hit.evidence },
    { model: 'bm25f', rank: 1, group_rank: 1, score: hit.score, evidence: hit.evidence },
  ],
}
function stub(withComparison = false) {
  const api = vi.fn(async (path: string, req: RequestInit) => {
    if (path.endsWith('/meta'))
      return response(
        withComparison ? { ...meta, models: ['cosine', 'bm25', 'bm25f'], comparison: true } : meta,
      )
    if (path.endsWith('/compare')) return response(comparison)
    const params = JSON.parse(String(req.body)) as Query & { page: number }
    if (params.query === 'invalid') return response({}, 400)
    const empty = params.query === 'unknown'
    return response({
      ...params,
      terms: ['java'],
      matches: empty ? 0 : 12,
      candidates: 24,
      unknown: empty ? ['unknown'] : [],
      hits: empty
        ? []
        : [
            hit,
            {
              ...hit,
              job: {
                ...hit.job,
                id: 'b',
                title: '测试职位',
                url: 'javascript:alert(3)',
                requirements: '测试经历优先，实习至少四个月。',
                duties: '<img src=x />',
              },
            },
          ],
    })
  })
  vi.stubGlobal('fetch', api)
  return api
}
async function render() {
  const w = mount(SearchLab, { global: { stubs: { RouterLink: true } } })
  await flushPromises()
  return w
}
beforeEach(() => {
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5173' })
  user.value = null
  selection.value = 0
  resumes.value = []
  options.value = optionsData
})
it('本机检索只向约定的本机端口发送请求，外部部署不访问本机', async () => {
  expect(canUseLab('http://localhost:8080')).toBe(true)
  expect(canUseLab('http://localhost:8080.example.org')).toBe(false)
  expect(canUseLab('http://127.0.0.1:5173')).toBe(true)
  expect(canUseLab('https://example.org')).toBe(false)
  vi.stubGlobal('location', { origin: 'https://example.org' })
  const api = stub()
  await expect(loadLab()).rejects.toThrow('仅在本机')
  expect(api).not.toHaveBeenCalled()
})
it('批次面板区分内容更新、时间刷新、退出及已过期，并提示恢复和失败状态', async () => {
  const w = mount(CatalogStatus, { props: { batch: catalog, refreshing: false, disabled: false } })
  const toggle = w.get('.batch-toggle')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  expect(w.get('.notice').text()).toContain('隐藏 2 条')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('true')
  expect(w.findAll('.delta dd').map((el) => el.text())).toEqual(['2', '4', '17', '3'])
  expect(w.get('.reasons').text()).toContain('最近采集中缺席 2 条')
  expect(w.text()).toContain('2026-12-21 启用')
  expect(w.text()).toContain('8 条未注明截止日')
  await w.get('.refresh').trigger('click')
  expect(w.emitted('refresh')).toHaveLength(1)
  await w.setProps({
    batch: { ...catalog, action: 'rollback', stale: true, summary: { recovery: true, total: 24 } },
  })
  expect(toggle.text()).toContain('恢复历史批次')
  expect(w.text()).toContain('超出 7 天窗口')
  expect(w.text()).toContain('无法计算前后差异')
  expect(w.find('.delta').exists()).toBe(false)
  await w.setProps({ batch: { ...catalog, refreshFailed: true }, disabled: true, refreshing: true })
  expect(w.get('[role="alert"]').text()).toContain('仍在使用第 2 版')
  expect(w.get('.refresh').attributes('disabled')).toBeDefined()
})
it('批次刷新保存搜索词，清除已失效的城市并将搜索和名次绑定到同一批次', async () => {
  const api = stub(true)
  api.mockResolvedValueOnce(response({ ...meta, catalog, comparison: true }))
  const w = await render()
  const lastBody = () => JSON.parse(String(api.mock.calls.at(-1)![1].body))
  expect(lastBody().snapshot).toBe(catalog.token)
  await w.get('.compare .toggle').trigger('click')
  await flushPromises()
  expect(lastBody()).toMatchObject({ snapshot: catalog.token, jobId: 'a' })
  await w.get('[aria-label="工作城市"]').setValue('广州')
  await w.get('input[type="search"]').setValue('Vue')
  api.mockResolvedValueOnce(
    response({ ...meta, cities: ['深圳'], catalog: { ...catalog, token: 'next', revision: 3 } }),
  )
  await w.get('.refresh').trigger('click')
  await flushPromises()
  expect(lastBody()).toMatchObject({ snapshot: 'next', query: 'Vue', city: '', page: 1 })
  api.mockResolvedValueOnce(response({}, 409))
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('.lab-error').text()).toContain('刷新批次')
  expect(w.find('.lab-detail').exists()).toBe(false)
})
it('本次新增与内容变更限制搜索、翻页和排名，刷新时清除不再适用的范围', async () => {
  const api = stub(true)
  const batch = { ...catalog, canInspect: true, changeFilters: ['added', 'updated'] }
  api.mockResolvedValueOnce(response({ ...meta, catalog: batch, comparison: true }))
  const w = await render()
  const body = () => JSON.parse(String(api.mock.calls.at(-1)![1].body))
  const ranges = w.findAll('.lab-range button')
  expect(ranges.map((x) => x.text())).toEqual(['全部岗位', '本次新增', '内容变更'])
  expect(body()).not.toHaveProperty('change')
  await w.get('[aria-label="工作城市"]').setValue('广州')
  await ranges[1]!.trigger('click')
  await flushPromises()
  expect(body()).toMatchObject({ city: '广州', change: 'added', snapshot: catalog.token, page: 1 })
  expect(w.get('.lab-results h2').text()).toContain('本次新增')
  await w.get('[aria-label="下一页"]').trigger('click')
  await flushPromises()
  expect(body()).toMatchObject({ change: 'added', page: 2 })
  await ranges[2]!.trigger('click')
  await flushPromises()
  expect(body()).toMatchObject({ change: 'updated', page: 1 })
  await w.get('.compare .toggle').trigger('click')
  await flushPromises()
  expect(body()).toMatchObject({ change: 'updated', jobId: 'a', snapshot: catalog.token })
  api.mockResolvedValueOnce(
    response({
      ...meta,
      catalog: { ...batch, changeFilters: ['added'], token: 'next', action: 'rollback' },
    }),
  )
  await w.get('.refresh').trigger('click')
  await flushPromises()
  expect(w.findAll('.lab-range button').map((x) => x.text())).toEqual(['全部岗位', '恢复时加入'])
  expect(body()).not.toHaveProperty('change')
  expect(body()).toMatchObject({ city: '广州', snapshot: 'next' })
})
it('不支持批次范围时隐藏按钮，拒绝无效范围和重复范围', async () => {
  const api = stub()
  expect((await render()).find('.lab-range').exists()).toBe(false)
  for (const changeFilters of [['removed'], ['added', 'added'], 'updated']) {
    api.mockResolvedValueOnce(
      response({ ...meta, catalog: { ...catalog, canInspect: true, changeFilters } }),
    )
    await expect(loadLab()).rejects.toThrow('筛选范围')
  }
})
it('变更明细按需加载、携带批次与原因并忽略上一组的迟到响应', async () => {
  const api = stub()
  const batch = { ...catalog, canInspect: true, today: '2026-12-22' }
  const w = mount(CatalogStatus, { props: { batch, refreshing: false, disabled: false } })
  const job = { ...hit.job, id: 'z', title: '接口开发', changes: [], reason: '最近采集中缺席' }
  const change = { state: 'removed', page: 1, pageSize: 1, total: 2, items: [job] }
  await w.get('.batch-toggle').trigger('click')
  expect(api).not.toHaveBeenCalled()
  let done!: (r: ReturnType<typeof response>) => void
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = resolve
      }),
  )
  await w.findAll('.kind')[0]!.trigger('click')
  api.mockResolvedValueOnce(response(change))
  await w.findAll('.kind')[2]!.trigger('click')
  await flushPromises()
  done(response({ ...change, state: 'added', items: [{ ...job, title: '过期响应' }] }))
  await flushPromises()
  expect(w.get('.inspector').text()).not.toContain('过期响应')
  expect(w.get('li').text()).toContain('最近采集中缺席')
  expect(w.get('li a').text()).toContain('历史原文')
  await w.get('input').setValue('广州')
  expect(w.get('[aria-label="明细下一页"]').attributes('disabled')).toBeDefined()
  api.mockResolvedValueOnce(response(change))
  await w.get('select').setValue('最近采集中缺席')
  await flushPromises()
  const [url, req] = api.mock.calls.at(-1)!
  expect(url).toBe('http://127.0.0.1:8765/changes')
  expect(JSON.parse(String(req.body))).toEqual({
    state: 'removed',
    snapshot: batch.token,
    page: 1,
    query: '广州',
    reason: '最近采集中缺席',
  })
  api.mockResolvedValueOnce(
    response({ ...change, page: 2, items: [{ ...job, url: 'javascript:alert(1)' }] }),
  )
  await w.get('[aria-label="明细下一页"]').trigger('click')
  await flushPromises()
  expect(w.find('li a').exists()).toBe(false)
  expect(w.get('.change-pages').text()).toContain('第 2 / 2 页')
  await w.setProps({ batch: { ...batch, token: 'new' } })
  expect(w.find('.inspector').exists()).toBe(false)
})
it('变更明细显示截止日变化并拒绝混用批次、重复行或错误页码', async () => {
  const api = stub()
  const batch = { ...catalog, canInspect: true, today: '2027-01-03' }
  const w = mount(CatalogStatus, { props: { batch, refreshing: false, disabled: false } })
  const row = { ...hit.job, changes: ['截止日 未注明 → 2027-01-01'], reason: '' }
  const page = { state: 'updated', total: 1, page: 1, pageSize: 5, items: [row] }
  await w.get('.batch-toggle').trigger('click')
  api.mockResolvedValueOnce(response(page))
  await w.findAll('.kind')[1]!.trigger('click')
  await flushPromises()
  expect(w.get('li').text()).toContain('未注明 → 2027-01-01')
  expect(w.get('li').text()).toContain('已过截止日')
  for (const invalid of [
    { ...page, total: 2, items: [row, row] },
    { ...page, page: 2 },
  ]) {
    api.mockResolvedValueOnce(response(invalid))
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.get('.error').text()).toContain('不一致')
    expect(w.find('li').exists()).toBe(false)
  }
  api.mockResolvedValueOnce(response({}, 409))
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('.error').text()).toContain('刷新批次')
  api.mockResolvedValueOnce(response({ ...page, total: 0, items: [] }))
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('.status').text()).toContain('没有符合条件')
})
it('拒绝示例混用真实批次以及数量不一致的元数据', async () => {
  const api = stub()
  for (const bad of [
    { ...meta, sample: true, catalog },
    { ...meta, total: 26, catalog },
  ]) {
    api.mockResolvedValueOnce(response(bad))
    await expect(loadLab()).rejects.toThrow('批次与本机索引不一致')
  }
})
it.each([
  ['http://127.0.0.1:18082', 18765, 'Start-JobFitLab.cmd'],
  ['http://127.0.0.1:18083', 18766, 'pnpm test:lab'],
] as const)('%s 只请求对应索引，离线后重试也不访问其他端口', async (origin, port, retry) => {
  expect(indexPort(origin)).toBe(port)
  expect(canUseLab(origin)).toBe(true)
  for (const other of [
    origin.replace('127.0.0.1', 'localhost'),
    origin.replace('http:', 'https:'),
    origin + '.invalid',
    'http://127.0.0.1:18081',
  ]) {
    expect(canUseLab(other)).toBe(false)
  }
  vi.stubGlobal('location', { origin })
  const api = stub()
  api.mockRejectedValueOnce(new TypeError('offline'))
  await expect(loadLab()).rejects.toThrow('offline')
  expect(api).toHaveBeenCalledTimes(1)
  const base = 'http://127.0.0.1:' + port + '/'
  expect(api.mock.calls[0][0]).toBe(base + 'meta')
  api.mockRejectedValueOnce(new TypeError('offline'))
  const w = await render()
  expect(w.text()).toContain(retry)
  await w.get('button').trigger('click')
  await flushPromises()
  expect(w.get('.lab-detail').text()).toContain('熟悉 Java')
  expect(api.mock.calls.every(([url]) => url.startsWith(base))).toBe(true)
})
it('拒绝非 HTTPS、账号信息和无效链接，日期按北京时间显示', () => {
  for (const url of [
    'http://example.org',
    'javascript:alert(1)',
    'https://abc@evil.invalid/',
    'https://[a',
    'https://a b/',
  ]) {
    expect(originalLink(url)).toBeUndefined()
  }
  expect(originalLink('https://example.org/job')).toBe('https://example.org/job')
  expect(localDate('2026-12-01T16:00:00Z')).toBe('2026-12-02')
  expect(localDate('bad')).toBe('')
})
it('展示本地来源、命中证据，原文始终按纯文本呈现', async () => {
  stub()
  const w = await render()
  expect(w.text()).toContain('24 条岗位快照')
  expect(w.findAll('.lab-models button')).toHaveLength(2)
  expect(w.find('.compare').exists()).toBe(false)
  expect(w.get('.lab-detail').text()).toContain('2026-12-21')
  expect(w.get('.lab-detail a').attributes('rel')).toBe('noopener noreferrer')
  expect(w.get('.lab-table').text()).toContain('要求 × 2')
  await w.findAll('.lab-card')[1]!.trigger('click')
  expect(w.get('.lab-detail').text()).toContain('测试职位')
  expect(w.get('.application-checks mark').text()).toBe('实习至少四个月')
  expect(w.get('.check-source').text()).toBe('任职要求')
  expect(w.get('.lab-detail').text()).toContain('<img src=x />')
  expect(w.find('.lab-detail img').exists()).toBe(false)
  expect(w.find('.lab-detail a').exists()).toBe(false)
  await w.get('.lab-back').trigger('click')
})
it('按需对照排名，复用筛选条件并定位到另一排序的相应页', async () => {
  const api = stub(true)
  const w = await render()
  expect(w.findAll('.lab-models button')).toHaveLength(3)
  await w.get('[aria-label="工作城市"]').setValue('广州')
  expect(w.get('.compare .toggle').attributes('disabled')).toBeDefined()
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(api).toHaveBeenCalledTimes(3)
  await w.get('.compare .toggle').trigger('click')
  await flushPromises()
  const [url, req] = api.mock.calls.at(-1)!
  expect(url).toBe('http://127.0.0.1:8765/compare')
  expect(req.credentials).toBe('omit')
  expect(JSON.parse(String(req.body))).toEqual({
    query: 'Java 后端 Spring Boot',
    title: '',
    city: '广州',
    kind: '',
    degree: '',
    jobId: 'a',
  })
  expect(w.get('.rank-box').text()).toContain('同组第 3 名')
  expect(w.findAll('.rank button')).toHaveLength(1)
  await w.get('.compare .toggle').trigger('click')
  await w.get('.compare .toggle').trigger('click')
  expect(api).toHaveBeenCalledTimes(4)
  await w.get('.rank button').trigger('click')
  await flushPromises()
  expect(JSON.parse(String(api.mock.calls.at(-1)![1].body))).toMatchObject({
    model: 'cosine',
    page: 2,
    city: '广州',
  })
  expect(w.get('.lab-pages').text()).toContain('2 / 2')
  expect(w.get('.lab-card[aria-current="true"]').text()).toContain('研发职位')
  expect(w.find('.rank-box').exists()).toBe(false)
})
it('忽略切换岗位之前的迟到名次，长查询切换账号后不会回显', async () => {
  const api = stub(true)
  const w = await render()
  let release!: (body: ReturnType<typeof response>) => void
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  await w.get('.compare .toggle').trigger('click')
  expect(w.get('.rank-box').attributes('aria-busy')).toBe('true')
  await w.findAll('.lab-card')[1]!.trigger('click')
  release(response(comparison))
  await flushPromises()
  expect(w.find('.rank-box').exists()).toBe(false)
  expect(w.get('.lab-detail').text()).toContain('测试职位')
  await w.get('.compare .toggle').trigger('click')
  await flushPromises()
  expect(w.get('.compare [role=alert]').text()).toContain('不一致')
  user.value = profile
  await flushPromises()
  expect(w.find('.rank-box').exists()).toBe(false)
})
it('对照接口出错可单独重试，损坏或重复的名次不触发跳转', async () => {
  const api = stub(true)
  const w = await render()
  api.mockResolvedValueOnce(response({}, 400))
  await w.get('.compare .toggle').trigger('click')
  await flushPromises()
  expect(w.get('.compare [role=alert]').text()).toContain('重新搜索')
  for (const malformed of [
    { ...comparison, standings: [] },
    { ...comparison, standings: Array(3).fill(comparison.standings[0]) },
    { ...comparison, standings: comparison.standings.map((r) => ({ ...r, rank: 0 })) },
    { ...comparison, standings: comparison.standings.map((r) => ({ ...r, evidence: [{}] })) },
  ]) {
    api.mockResolvedValueOnce(response(malformed))
    await w.get('.rank-box button').trigger('click')
    await flushPromises()
    expect(w.get('.compare [role=alert]').text()).toContain('不一致')
    expect(w.find('.rank button').exists()).toBe(false)
  }
  await w.get('.rank-box button').trigger('click')
  await flushPromises()
  expect(w.findAll('.rank')).toHaveLength(3)
  await w.get('input[type=search]').setValue('another')
  expect(w.get('.rank button').attributes('disabled')).toBeDefined()
})
it('已定位的岗位从响应页消失时不选中其他岗位', async () => {
  const api = stub(true)
  const w = await render()
  await w.get('.compare .toggle').trigger('click')
  await flushPromises()
  api.mockResolvedValueOnce(response({ hits: [{ ...hit, job: { ...hit.job, id: 'moved' } }] }))
  await w.get('.rank button').trigger('click')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('索引已变化')
  expect(w.find('.lab-detail').exists()).toBe(false)
})
it('填入简历技能后由用户触发搜索，不发送项目正文、姓名或登录 Cookie', async () => {
  const api = stub()
  const w = await render()
  await w.get('form .link').trigger('click')
  expect(api).toHaveBeenCalledTimes(2)
  expect(w.get('input[type=search]').element).toHaveProperty('value', 'Java Vue 3')
  await w.get('[aria-label="工作城市"]').setValue('广州')
  await w.get('form').trigger('submit')
  await flushPromises()
  const [path, req] = api.mock.calls.at(-1)!
  expect(path).toBe('http://127.0.0.1:8765/search')
  expect(req.credentials).toBe('omit')
  expect(req.redirect).toBe('error')
  expect(JSON.parse(String(req.body))).toEqual({
    query: 'Java Vue 3',
    title: '',
    city: '广州',
    kind: '',
    degree: '',
    model: 'bm25f',
    page: 1,
  })
  expect(req.body).not.toContain(candidate.projectText)
  await w.get('[aria-label="下一页"]').trigger('click')
  await flushPromises()
  expect(w.get('.lab-pages').text()).toContain('2 / 2')
  await w.findAll('.lab-models button')[1]!.trigger('click')
  await flushPromises()
  expect(w.get('summary').text()).toContain('TF-IDF')
  expect(w.get('.lab-pages').text()).toContain('1 / 2')
})
it('切换账号清空旧的私人查询', async () => {
  stub()
  const w = await render()
  await w.get('input[type=search]').setValue('private-query')
  user.value = profile
  await flushPromises()
  expect(w.get('input[type=search]').element).toHaveProperty('value', 'Java 后端 Spring Boot')
})
it('切换对照简历会重新标记技能，不重新检索，不把上一份未搜索的标签带入查询', async () => {
  user.value = profile
  options.value = { ...optionsData, skillDictionary: [{ label: 'Java', aliases: [] }] }
  resumes.value = [{ ...candidate, id: 12, title: '前端方向', skills: ['JavaScript'] }]
  const api = stub()
  const w = await render()
  expect(w.get('.job-skill-row').text()).toContain('简历已列')
  await w.get('.job-skill-row button').trigger('click')
  expect(w.get('.job-quote').text()).toContain('熟悉 Java')
  expect(w.get('.job-quote mark').text()).toBe('Java')
  await w.get('form .link').trigger('click')
  await w.get('[aria-label="对照简历"]').setValue('12')
  expect(w.get('.job-skill-row').text()).toContain('简历未列')
  expect(w.find('.job-quote').exists()).toBe(false)
  expect(w.get('input[type=search]').element).toHaveProperty('value', 'Java 后端 Spring Boot')
  expect(api).toHaveBeenCalledTimes(2)
  expect(selection.value).toBe(12)
  await w.get('form .link').trigger('click')
  expect(w.get('input[type=search]').element).toHaveProperty('value', 'JavaScript')
  await w.get('input[type=search]').setValue('自己编辑的检索词')
  await w.get('[aria-label="对照简历"]').setValue('0')
  expect(w.get('input[type=search]').element).toHaveProperty('value', '自己编辑的检索词')
  expect(api).toHaveBeenCalledTimes(2)
})
it('双向计数只看识别出的标签，能切换原句、保留原文并隔离不同简历', async () => {
  const api = stub()
  options.value = {
    ...optionsData,
    sample: { ...candidate, skills: ['JS', 'JavaScript', 'Vue 3', 'Figma'] },
    skillDictionary: [
      { label: 'JavaScript', aliases: ['JS'] },
      { label: 'Vue', aliases: ['Vue 3'] },
      { label: '算法', aliases: [] },
      { label: 'Java', aliases: [] },
    ],
  }
  resumes.value = [{ ...candidate, id: 12, title: '后端', skills: ['Java', '算法'] }]
  const job = {
    ...hit.job,
    requirements: '熟悉 JS 和 Vue，了解算法。',
    duties: '使用 JavaScript 制作页面 <img src=x>。',
  }
  const w = mount(JobSkills, { props: { job } })
  expect(w.get('.skill-counts').text()).toContain('简历中的 2 项技能，岗位提到 2 项')
  expect(w.get('.skill-counts').text()).toContain('岗位中的 3 项技能，简历列出 2 项')
  expect(w.get('.other-skills').text()).toContain('词表外，未计入对照　Figma')
  expect(w.text()).not.toContain('%')
  await w.get('.listed button').trigger('click')
  expect(w.get('.job-quote mark').text()).toBe('JS')
  expect(w.get('[aria-label="上一处原文"]').attributes('disabled')).toBeDefined()
  await w.get('[aria-label="下一处原文"]').trigger('click')
  expect(w.get('.job-quote').text()).toContain('岗位职责')
  expect(w.get('.job-quote').text()).toContain('<img src=x>')
  expect(w.find('img').exists()).toBe(false)
  expect(w.get('[aria-label="下一处原文"]').attributes('disabled')).toBeDefined()
  await w.get('[aria-label="上一处原文"]').trigger('click')
  expect(w.get('.job-quote').text()).toContain('任职要求')
  await w.get('[aria-label="下一处原文"]').trigger('click')
  await w.findAll('.listed button')[1].trigger('click')
  expect(w.get('.job-quote mark').text()).toBe('Vue')
  expect(w.find('.quote-pages').exists()).toBe(false)
  await w.get('[aria-label="对照简历"]').setValue('12')
  expect(w.get('.skill-counts').text()).toContain('简历中的 2 项技能，岗位提到 1 项')
  expect(w.get('.other-skills').text()).toContain('岗位正文未识别到　Java')
  expect(w.text()).not.toContain('Figma')
  expect(w.find('.job-quote').exists()).toBe(false)
  await w.get('.listed button').trigger('click')
  await w.setProps({ job: { ...job, id: 'b' } })
  expect(w.find('.job-quote').exists()).toBe(false)
  expect(api).not.toHaveBeenCalled()
})
it('没有识别到词条时提示回看岗位描述，不生成分数', async () => {
  options.value = { ...optionsData, skillDictionary: [{ label: 'Python', aliases: [] }] }
  stub()
  const w = await render()
  expect(w.get('.job-skills').text()).toContain('未识别到')
  expect(w.get('.job-skills').text()).not.toContain('%')
  expect(w.get('.lab-detail').text()).toContain('熟悉 Java')
})
it('断开服务可重试，空查询、服务校验和空结果均可恢复', async () => {
  const api = stub()
  api.mockRejectedValueOnce(new TypeError('offline'))
  const w = await render()
  expect(w.text()).toContain('Start-JobSearch.cmd')
  await w.get('button').trigger('click')
  await flushPromises()
  const input = w.get('input[type=search]')
  await input.setValue('  ')
  await w.get('form').trigger('submit')
  expect(w.get('[role=alert]').text()).toContain('输入岗位关键词')
  await input.setValue('invalid')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('检查关键词')
  await input.setValue('unknown')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.text()).toContain('没有符合条件')
  await w.get('.empty-state button').trigger('click')
  await flushPromises()
  expect(w.find('.lab-detail').exists()).toBe(true)
})
