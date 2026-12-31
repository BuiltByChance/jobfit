import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { nextTick, shallowRef } from 'vue'
import {
  options,
  user,
  dialog,
  resumes,
  selection,
  guidedDemo,
  feedback,
  boardVisitKey,
  type BoardVisit,
} from '../../src/state'
import AccountDialog from '../../src/components/AccountDialog.vue'
import Explore from '../../src/views/Explore.vue'
import ResumeDesk from '../../src/views/ResumeDesk.vue'
import AdminDesk from '../../src/views/AdminDesk.vue'
import App from '../../src/App.vue'
import { profile, response, optionsData, pageData, candidate, intern } from './fixtures'
beforeEach(() => {
  options.value = optionsData
  guidedDemo.value = false
  user.value = null
  dialog.value = null
  resumes.value = []
  selection.value = 0
})
async function routing(path = '/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'explore', component: { template: '<div>发现</div>' } },
      { path: '/saved', name: 'saved', component: { template: '<div>收藏</div>' } },
      { path: '/resumes', name: 'resumes', component: { template: '<div>简历</div>' } },
      { path: '/applications', name: 'applications', component: { template: '<div>投递</div>' } },
      { path: '/admin', name: 'admin', component: { template: '<div>管理</div>' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  return { plugins: [router], stubs: { teleport: true, MatchBridge: true } }
}
it('App 遇到启动错误可重试，访客能阅读评分规则', async () => {
  let offline = true
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (offline) throw new Error('offline')
      return response(path.endsWith('/session') ? { user: null, csrfToken: 'token' } : optionsData)
    }),
  )
  const w = mount(App, { global: await routing() })
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('服务暂时不可用')
  offline = false
  await w.get('[role=alert] button').trigger('click')
  await flushPromises()
  expect(w.get('main').text()).toContain('发现')
  expect(w.find('.preview-note').exists()).toBe(false)
  await w.get('.help').trigger('click')
  expect(w.get('.rules').text()).toContain('可比较')
  await w.get('.rules .primary').trigger('click')
  expect(w.find('.rules').exists()).toBe(false)
})
it('演示环境在切换登录与注册时继续提示数据会被清空', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      response(
        path.endsWith('/session') ? { user: null, csrfToken: 'test', guidedDemo: true } : optionsData,
      ),
    ),
  )
  const w = mount(App, { global: await routing() })
  await flushPromises()
  expect(w.get('.preview-note').text()).toContain('临时演示')
  await w.get('.signin').trigger('click')
  expect(w.get('.account-form').text()).toContain('临时密码')
  await w.get('.account-form .link').trigger('click')
  expect(w.get('.account-form').text()).toContain('清空')
})
it('AccountDialog 阻止超长 UTF-8 密码并展示服务端校验错误', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ user: null, csrfToken: 'fresh' }))
    .mockResolvedValueOnce(response({ message: '账号已被占用' }, 409))
  vi.stubGlobal('fetch', fetch)
  dialog.value = 'login'
  const w = mount(AccountDialog, { global: { stubs: { teleport: true } } })
  await w.get('.link').trigger('click')
  expect(w.get('h2').text()).toBe('创建账号')
  await w.get('[autocomplete=username]').setValue('username')
  await w.get('[autocomplete=nickname]').setValue('用户')
  await w.get('[type=password]').setValue('密'.repeat(25))
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('72 字节')
  expect(fetch).not.toHaveBeenCalled()
  await w.get('[type=password]').setValue('a'.repeat(12))
  await w.get('.pass-input button').trigger('click')
  expect(w.get('.pass-input input').attributes('type')).toBe('text')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toBe('账号已被占用')
  expect(w.get('.pass-input input').attributes('type')).toBe('password')
  expect(fetch.mock.calls[1][1].headers['X-CSRF-TOKEN']).toBe('fresh')
})
it('登录前只读取最新会话，双击或会话又变化都不重试写入', async () => {
  let ready!: (r: Response) => void
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((done) => {
          ready = done
        }),
    )
    .mockResolvedValueOnce(response({ message: 'expired' }, 403))
  vi.stubGlobal('fetch', fetch)
  dialog.value = 'login'
  const w = mount(AccountDialog, { global: { stubs: { teleport: true } } })
  await w.get('[autocomplete=username]').setValue('member')
  await w.get('[autocomplete=current-password]').setValue('test-data')
  await w.get('form').trigger('submit')
  await w.get('form').trigger('submit')
  expect(fetch.mock.calls).toHaveLength(1)
  expect(fetch.mock.calls[0][0]).toMatch(/\/api\/session$/)
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'GET', cache: 'no-store', body: undefined })
  expect(w.get('.link').attributes('disabled')).toBeDefined()
  ready(response({ user: null, csrfToken: 'renewed' }))
  await flushPromises()
  expect(fetch.mock.calls).toHaveLength(2)
  expect(fetch.mock.calls[1][0]).toMatch(/\/api\/auth\/login$/)
  expect(fetch.mock.calls[1][1].headers['X-CSRF-TOKEN']).toBe('renewed')
  expect(w.get('[role=alert]').text()).toContain('登录会话已改变')
})
it.each([
  [{ user: profile, csrfToken: 'someone' }, '其他页面已登录'],
  [{ user: null, csrfToken: '' }, '无法获取登录会话'],
  [{}, '无法获取登录会话'],
] as const)('若其他页面已登录或未能恢复访客会话，阻止注册提交 %s', async (payload, message) => {
  const fetch = vi.fn().mockResolvedValueOnce(response(payload))
  vi.stubGlobal('fetch', fetch)
  dialog.value = 'register'
  const w = mount(AccountDialog, { global: { stubs: { teleport: true } } })
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain(message)
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch.mock.calls[0][1].method).toBe('GET')
})
it('注册已完成但登录受阻时，保留账号和提示，不自动再注册', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ user: null, csrfToken: 'fresh' }))
    .mockResolvedValueOnce(response(undefined, 201))
    .mockResolvedValueOnce(response({}, 403))
  vi.stubGlobal('fetch', fetch)
  dialog.value = 'register'
  const w = mount(AccountDialog, { global: { stubs: { teleport: true } } })
  await w.get('[autocomplete=username]').setValue('new_member')
  await w.get('[autocomplete=new-password]').setValue('test-data')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('账号已创建')
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(w.get<HTMLInputElement>('[autocomplete=username]').element.value).toBe('new_member')
  expect(w.get<HTMLInputElement>('[autocomplete=current-password]').element.value).toBe('')
})
it('切换窗口和超时都能自动收起明文密码', async () => {
  vi.useFakeTimers()
  dialog.value = 'login'
  const w = mount(AccountDialog, { global: { stubs: { teleport: true } } })
  const fieldType = () => w.get<HTMLInputElement>('[autocomplete=current-password]').element.type
  await nextTick()
  await w.get('[aria-label=显示密码]').trigger('click')
  expect(fieldType()).toBe('text')
  window.dispatchEvent(new Event('blur'))
  await nextTick()
  expect(fieldType()).toBe('password')
  await w.get('[aria-label=显示密码]').trigger('click')
  expect(fieldType()).toBe('text')
  await vi.advanceTimersByTimeAsync(10000)
  expect(fieldType()).toBe('password')
})
it('Explore 默认显示真实来源，筛选变化会废弃旧响应，允许主动切换示例', async () => {
  let resolveOld!: (value: Response) => void
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveOld = resolve
        }),
    )
    .mockImplementation(async () => response(pageData))
  vi.stubGlobal('fetch', fetch)
  const w = mount(Explore, { global: await routing() })
  expect(fetch.mock.calls[0][0]).toContain('source=public')
  expect(w.get('[aria-label=城市]').text()).not.toContain('上海')
  await w.get('[aria-label=城市]').setValue('广州')
  await flushPromises()
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
  resolveOld(response({ ...pageData, total: 99 }))
  await flushPromises()
  expect(w.get('.result-count').text()).toBe('1')
  expect(w.find('.source-notice').exists()).toBe(false)
  await w.get('.save-job').trigger('click')
  expect(dialog.value).toBe('login')
  dialog.value = null
  await w.get('[aria-label=岗位来源]').setValue('sample')
  await flushPromises()
  expect(w.get('.source-notice').text()).toContain('虚构')
  expect(w.get('[aria-label=城市]').text()).toContain('上海')
  expect(w.get('[aria-label=城市]').text()).not.toContain('广州')
  expect(fetch.mock.lastCall?.[0]).not.toContain('city=')
  await w.get('.reset').trigger('click')
  await flushPromises()
  expect(fetch.mock.lastCall?.[0]).toContain('source=public')
  expect(fetch.mock.lastCall?.[0]).not.toContain('city=')
})
it('岗位发现只对非空查询启用 BM25F，变更排序时保留检索范围，服务不可用时可明确切换', async () => {
  options.value = { ...optionsData, bm25f: true }
  const evidence = [
    {
      token: 'java',
      fields: { 职位: 1, 技能: 2 },
      document_frequency: 2,
      idf: 1.234,
      adjusted_tf: 1.432,
      contribution: 2.75,
    },
  ]
  const ranked = {
    ...pageData,
    items: [{ ...intern, relevance: 2.75, evidence, hits: [] }],
    ranking: { model: 'bm25f', corpus: 24, candidates: 6, terms: ['java', 'abcd'], unknown: ['abcd'] },
  }
  let offline = false
  const fetch = vi.fn(async (url: string) =>
    url.includes('retrieval=bm25f')
      ? offline
        ? response({ message: 'BM25F 检索暂时不可用' }, 503)
        : response(ranked)
      : response(pageData),
  )
  vi.stubGlobal('fetch', fetch)
  const w = mount(Explore, { global: await routing() })
  await flushPromises()
  expect(fetch.mock.lastCall?.[0]).not.toContain('retrieval=')
  await w.get('input[type=search]').setValue(' Java abcd ')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(fetch.mock.lastCall?.[0]).toContain('retrieval=bm25f')
  expect(fetch.mock.lastCall?.[0]).toContain('sort=relevance')
  expect(w.get('.ranking-scope').text()).toContain('词库未收录「abcd」')
  expect(w.get('.card-relevance').text()).toContain('2.7500')
  expect(w.get('.score-details').text()).toContain('职位 × 1 · 技能 × 2')
  expect(w.get('.score-details').text()).toContain('IDF 1.234')
  await w.get('[aria-label=岗位排序]').setValue('match')
  await flushPromises()
  expect(fetch.mock.lastCall?.[0]).toContain('retrieval=bm25f')
  expect(fetch.mock.lastCall?.[0]).toContain('sort=match')
  offline = true
  await w.get('[aria-label=岗位排序]').setValue('newest')
  await flushPromises()
  expect(w.find('.score-details').exists()).toBe(false)
  expect(w.get('[role=alert]').text()).toContain('BM25F 检索暂时不可用')
  await w.get('[role=alert] .primary').trigger('click')
  await flushPromises()
  expect(fetch.mock.lastCall?.[0]).not.toContain('retrieval=')
  expect(fetch.mock.lastCall?.[0]).toContain('q=Java+abcd')
  expect(w.find('.ranking-scope').exists()).toBe(false)
  expect(w.find('.job-card').exists()).toBe(true)
  await w.get('.reset').trigger('click')
  await flushPromises()
  expect(w.get('.retrieval-modes [aria-pressed=true]').text()).toBe('BM25F')
  w.unmount()
})
it('真实岗位库直接展示原文和技能筛选，不提供示例岗位或薪资筛选', async () => {
  const id = 2 ** 52 + 43
  const link = 'https://jobs.example.org/list#/post?id=A1'
  options.value = {
    ...optionsData,
    publicCount: 0,
    board: {
      batch: 'x',
      count: 17073,
      tagged: 12774,
      interns: 4630,
      expired: 0,
      asOf: '2026-12-27',
      latest: '2026-12-26',
    },
    bySource: { ...optionsData.bySource, board: optionsData.bySource.public },
  }
  const entry = { ...intern, job: { ...intern.job, id, board: true, sourceUrl: link } }
  const fetch = vi.fn(async (path: string) => {
    const offPage = path.includes('resumeId=41')
    if (path.includes('/match?')) return response({ ...entry, match: { ...entry.match, total: 88 } })
    if (path.includes('/statuses'))
      return response([{ postingId: id, sourceUrl: link, stage: 'INTERVIEW' }])
    return response({ ...pageData, items: offPage ? [intern] : [entry] })
  })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  user.value = profile
  resumes.value = [{ ...candidate, id: 41 }]
  const w = mount(Explore, { global: await routing() })
  await flushPromises()
  expect(fetch.mock.calls.some(([p]) => p.includes('source=board'))).toBe(true)
  expect(w.find('[aria-label=薪资范围]').exists()).toBe(false)
  expect(w.text()).not.toContain('示例岗位')
  expect(w.get('.job-source').attributes()).toMatchObject({
    href: link,
    target: '_blank',
    rel: 'noopener noreferrer',
  })
  expect(w.get('.track-action').text()).toBe('面试')
  expect(w.get('.job-card .track-badge').text()).toBe('面试')
  await w.get('[aria-label=技能信息]').setValue('false')
  await flushPromises()
  expect(fetch.mock.calls.some(([p]) => p.includes('tagged=false'))).toBe(true)
  selection.value = 41
  await flushPromises()
  expect(fetch.mock.calls.some(([p]) => p.includes('/jobs/' + id + '/match?resumeId=41'))).toBe(true)
  expect(w.get('.job-source').attributes('href')).toBe(link)
  expect(w.get('.focus-note').text()).toContain('当前页之外')
  user.value = null
  await flushPromises()
  expect(w.find('.track-badge').exists()).toBe(false)
})

it('新批次不打断阅读，主动刷新后同步岗位和筛选项', async () => {
  const original = {
    batch: 'first',
    count: 4,
    tagged: 4,
    interns: 1,
    expired: 0,
    asOf: '2026-12-24',
    latest: '2026-12-23',
  }
  options.value = {
    ...optionsData,
    publicCount: 0,
    board: original,
    boardUpdate: {
      state: 'unchanged',
      lastSuccess: '2026-12-24T04:20:00Z',
      nextCheck: '2026-12-24T05:30:00Z',
    },
    bySource: { ...optionsData.bySource, board: optionsData.bySource.public },
  }
  let newer = false
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/jobs/options'))
      return response({
        ...options.value,
        board: { ...original, batch: 'next', count: 5, latest: '2026-12-25' },
        bySource: {
          ...options.value?.bySource,
          board: { cities: ['广州', '上海'], categories: ['开发'] },
        },
        boardUpdate: { state: 'activated', lastSuccess: '2026-12-25T05:38:00Z', nextCheck: null },
      })
    return response({
      ...pageData,
      boardBatch: newer ? 'next' : 'first',
      items: [
        {
          ...intern,
          job: { ...intern.job, title: newer ? '新发布的岗位' : '正在阅读的岗位', board: true },
        },
      ],
    })
  })
  vi.stubGlobal('fetch', fetch)
  const global = await routing()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const w = mount(Explore, { global })
  try {
    await flushPromises()
    expect(w.get('.board-check').text()).toContain('12:20')
    expect(w.get('.board-check').attributes('title')).toContain('13:30')
    newer = true
    await vi.advanceTimersByTimeAsync(60001)
    await flushPromises()
    expect(w.text()).toContain('正在阅读的岗位')
    expect(w.get('.board-notice').text()).toContain('4 条')
    await w.get('.board-refresh').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('新发布的岗位')
    expect(w.find('.board-refresh').exists()).toBe(false)
    expect(w.get('.board-notice').text()).toContain('5 条')
    expect(w.get('.board-check').text()).toContain('13:38')
    expect(w.get('[aria-label=城市]').text()).toContain('上海')
    options.value!.boardUpdate!.state = 'failed'
    await nextTick()
    expect(w.get('.board-check').text()).toContain('自动重试')
  } finally {
    w.unmount()
    vi.useRealTimers()
  }
})

it.each(['off-page', 'retired', 'save-404', 'late', 'city-removed', 'category-removed'])(
  '岗位跨批次换页时保持用户正在看的岗位 %s',
  async (mode) => {
    const original = {
      batch: 'one',
      count: 8,
      tagged: 8,
      interns: 8,
      expired: 0,
      asOf: '2026-12-24',
      latest: '2026-12-24',
    }
    const favorite = mode === 'save-404'
    const moved = mode === 'off-page' || mode === 'category-removed'
    const removed = mode === 'city-removed' ? '城市' : mode === 'category-removed' ? '岗位方向' : ''
    if (favorite) user.value = profile
    options.value = {
      ...optionsData,
      publicCount: 0,
      board: original,
      boardUpdate: { state: 'unchanged', lastSuccess: null, nextCheck: null },
      bySource: { ...optionsData.bySource, board: optionsData.bySource.public },
    }
    const listing = (n: number) => ({
      ...intern,
      job: {
        ...intern.job,
        board: true,
        id: 2 ** 52 + n,
        title: '演练岗位' + n,
        sourceUrl: 'https://example.org/roles/' + n,
      },
    })
    const selected = listing(8)
    let finish!: (response: Response) => void
    let updated = false
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/statuses')) return response([])
      if (url.includes('/favorites/')) return response({ message: '岗位不存在或已下架' }, 404)
      if (url.endsWith('/jobs/options'))
        return response({
          ...options.value,
          board: { ...original, batch: 'two' },
          bySource: {
            ...optionsData.bySource,
            board: {
              cities: removed === '城市' ? ['南京'] : ['广州'],
              categories: removed === '岗位方向' ? ['软件开发'] : ['后端开发'],
            },
          },
        })
      if (url.includes('/match?')) {
        if (mode === 'late') {
          if (url.includes('/' + listing(7).job.id + '/')) return response(listing(7))
          return new Promise<Response>((resolve) => (finish = resolve))
        }
        expect(url).toContain('/jobs/' + selected.job.id + '/match?resumeId=0')
        return moved
          ? response({ ...selected, job: { ...selected.job, title: '演练岗位8（更新）' } })
          : response({ message: '岗位已移出' }, 404)
      }
      const page = Number(new URL(url, 'https://example.org').searchParams.get('page'))
      return response({
        ...pageData,
        page,
        total: 8,
        boardBatch: updated ? 'two' : 'one',
        items:
          page === 2 ? [listing(7), updated ? listing(9) : selected] : [1, 2, 3, 4, 5, 6].map(listing),
      })
    })
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('matchMedia', () => ({ matches: mode !== 'late' }))
    vi.stubGlobal('scrollBy', vi.fn())
    const global = await routing()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const w = mount(Explore, { global })
    await flushPromises()
    if (removed) {
      await w.get('[aria-label=城市]').setValue('广州')
      await w.get('[aria-label=岗位方向]').setValue('后端开发')
      await flushPromises()
    }
    await w.get('[aria-label="第 2 页"]').trigger('click')
    await flushPromises()
    await w.findAll('.job-card')[1].trigger('click')
    expect(w.get('#job-detail h2').text()).toBe('演练岗位8')
    updated = true
    await vi.advanceTimersByTimeAsync(60001)
    await flushPromises()
    expect(w.get('#job-detail h2').text()).toBe('演练岗位8')
    await w.get(favorite ? '.save-job' : '.board-refresh').trigger('click')
    await flushPromises()
    if (mode === 'late') {
      await w.findAll('.job-card')[0].trigger('click')
      finish(response({ message: '原岗位已移出' }, 404))
      await flushPromises()
      expect(w.get('#job-detail h2').text()).toBe('演练岗位7')
      expect(w.find('.source-notice[role=status]').exists()).toBe(false)
      w.unmount()
      return
    }
    if (favorite) expect(feedback.value).toContain('未能收藏')
    expect(w.get('.job-card .card-title').text()).toBe('演练岗位1')
    expect(w.find('.board-refresh').exists()).toBe(false)
    if (removed) {
      expect(w.get<HTMLSelectElement>('[aria-label=城市]').element.value).toBe(
        removed === '城市' ? '' : '广州',
      )
      expect(w.get<HTMLSelectElement>('[aria-label=岗位方向]').element.value).toBe(
        removed === '岗位方向' ? '' : '后端开发',
      )
      expect(fetch.mock.calls.filter(([url]) => url.includes('/match?'))).toHaveLength(1)
    }
    if (moved) {
      expect(w.get('#job-detail h2').text()).toBe('演练岗位8（更新）')
      expect(w.get('.focus-note').text()).toContain('当前页之外')
      expect(w.get('.browse').classes()).toContain('showing')
      await w.get('.mobile-back').trigger('click')
    } else {
      expect(w.get('[role=status]').text()).toContain('已不在当前岗位库')
      expect(w.get('[role=status] a').attributes('href')).toBe(selected.job.sourceUrl)
      expect(w.find('#job-detail').exists()).toBe(false)
      expect(w.get('.browse').classes()).not.toContain('showing')
    }
    await w.findAll('.job-card')[1].trigger('click')
    expect(w.get('#job-detail h2').text()).toBe('演练岗位2')
    expect(w.find('.focus-note').exists()).toBe(false)
    expect(w.find('.source-notice[role=status]').exists()).toBe(false)
    expect(fetch.mock.calls.filter(([url]) => url.includes('/favorites/'))).toHaveLength(
      favorite ? 1 : 0,
    )
    w.unmount()
  },
)

it('返回真实岗位时按当前简历重新请求，暂存内容不含分数、简历、未提交的输入和岗位原文', async () => {
  const id = 2 ** 52 + 22
  const item = { ...intern, job: { ...intern.job, board: true, id } }
  options.value = {
    ...optionsData,
    publicCount: 0,
    bm25f: true,
    board: { batch: 'one', count: 22, tagged: 22, interns: 0, expired: 0, asOf: '', latest: '' },
    bySource: { ...optionsData.bySource, board: optionsData.bySource.public },
  }
  const memory = shallowRef<BoardVisit>()
  const render = async (path = '/') =>
    mount(Explore, {
      global: { ...(await routing(path)), provide: { [boardVisitKey]: memory } },
    })
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/statuses')) return response([])
    const total = url.includes('resumeId=21') ? 87 : 23
    return response({
      ...pageData,
      total: 22,
      boardBatch: options.value?.board?.batch,
      items: [{ ...item, match: { ...intern.match, total } }],
    })
  })
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('scrollBy', vi.fn())
  user.value = profile
  const first = await render()
  await flushPromises()
  await first.get('input[type=search]').setValue('Java')
  await first.get('form').trigger('submit')
  await first.get('[aria-label=城市]').setValue('广州')
  await first.get('[aria-label="第 2 页"]').trigger('click')
  await flushPromises()
  await first.get('.job-card').trigger('click')
  expect(first.get('.job-card').text()).toContain('23%')
  await first.get('input[type=search]').setValue('尚未搜索的内容')
  first.unmount()
  expect(memory.value).toMatchObject({
    page: 2,
    job: id,
    filters: { q: 'Java', city: '广州', retrieval: 'bm25f' },
  })
  expect(JSON.stringify(memory.value)).not.toMatch(
    /尚未搜索|示例公司|description|match"|resumeId|projectText/,
  )
  resumes.value = [{ ...candidate, id: 21 }]
  selection.value = 21
  const second = await render()
  await flushPromises()
  const queries = fetch.mock.calls.map(([url]) => url).filter((url) => url.includes('/jobs?'))
  const current = new URL(queries.at(-1)!, 'https://example.org').searchParams
  expect(Object.fromEntries(current)).toMatchObject({
    q: 'Java',
    city: '广州',
    page: '2',
    resumeId: '21',
    retrieval: 'bm25f',
  })
  expect(second.get('.job-card').text()).toContain('87%')
  second.unmount()
  const direct = await render('/?job=' + id)
  await flushPromises()
  expect(direct.get<HTMLInputElement>('input[type=search]').element.value).toBe('')
  direct.unmount()
  expect(memory.value?.filters.q).toBe('Java')
  options.value!.board!.batch = 'two'
  options.value!.bySource.board = { categories: [], cities: [] }
  options.value!.bm25f = false
  const third = await render()
  await flushPromises()
  expect(third.get<HTMLInputElement>('input[type=search]').element.value).toBe('Java')
  expect(third.get<HTMLSelectElement>('[aria-label=城市]').element.value).toBe('')
  const query = fetch.mock.calls
    .map(([url]) => url)
    .filter((url) => url.includes('/jobs?'))
    .at(-1)!
  expect(query).toContain('page=1')
  expect(query).not.toMatch(/bm25f|city=/)
  user.value = null
  await flushPromises()
  expect(third.get<HTMLInputElement>('input[type=search]').element.value).toBe('')
  third.unmount()
  expect(memory.value).toBeUndefined()
})

it('Explore 访客访问收藏页时不请求私人内容', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const w = mount(Explore, { global: await routing('/saved') })
  expect(w.get('h1').text()).toBe('我的收藏')
  await w.get('.primary').trigger('click')
  expect(dialog.value).toBe('login')
  expect(fetch).not.toHaveBeenCalled()
})
it('ResumeDesk 从示例创建时只提交可编辑字段，不改动原技能', async () => {
  user.value = profile
  const fetch = vi.fn().mockResolvedValue(response({ ...candidate, id: 13, title: '实习版' }))
  vi.stubGlobal('fetch', fetch)
  const w = mount(ResumeDesk, { global: await routing('/resumes') })
  await w.get('.resume-actions button.plain').trigger('click')
  await w.get('input[maxlength="60"]').setValue('实习版')
  await w.get('[aria-label="移除 Java"]').trigger('click')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(fetch.mock.calls[0][0]).toBe('/api/resumes')
  const submitted = JSON.parse(fetch.mock.calls[0][1].body)
  expect(submitted).toMatchObject({ title: '实习版', skills: ['Vue 3'] })
  expect(submitted).not.toHaveProperty('id')
  expect(candidate.skills).toContain('Java')
  expect(selection.value).toBe(13)
})
it('AdminDesk 限制管理入口，真实岗位只提供来源链接和删除按钮', async () => {
  const fetch = vi.fn().mockImplementation(async () => response(pageData))
  vi.stubGlobal('fetch', fetch)
  const w = mount(AdminDesk, { global: { stubs: { RouterLink: RouterLinkStub, teleport: true } } })
  expect(w.text()).toContain('需要管理员权限')
  expect(fetch).not.toHaveBeenCalled()
  user.value = { ...profile, admin: true }
  await nextTick()
  await w.get('[aria-label=管理范围]').setValue('public')
  await flushPromises()
  expect(w.get('table a').attributes('href')).toBe(intern.job.sourceUrl)
  expect(w.get('table').text()).not.toContain('编辑')
  await w.get('table button').trigger('click')
  expect(w.get('dialog').text()).toContain('重新出现')
  await w.get('dialog .outline').trigger('click')
  expect(fetch.mock.calls.some(([_, init]) => init.method === 'DELETE')).toBe(false)
})
