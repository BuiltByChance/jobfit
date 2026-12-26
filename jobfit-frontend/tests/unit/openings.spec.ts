import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import SearchLab from '../../src/views/SearchLab.vue'
import JobOpenings from '../../src/components/JobOpenings.vue'
import { loadOpenings, type Query, type LabHit } from '../../src/lab'
import { user, options, resumes, selection } from '../../src/state'
import { applications, editor, targetForIndex } from '../../src/tracking'
import { candidate, optionsData, profile } from './fixtures'

const params: Query = {
  query: 'Java 后端 Spring Boot',
  title: '',
  city: '',
  kind: '',
  degree: '',
  model: 'bm25f',
}
const meta = {
  version: 1,
  total: 4,
  interns: 3,
  sample: false,
  pageSize: 2,
  cities: ['广州', '深圳'],
  degrees: ['本科'],
  comparison: true,
  openings: true,
}
function vacancy(id: string, city: string, score: number, batch = '实习'): LabHit {
  return {
    job: {
      id,
      title: '后端 ' + id,
      company: '示例工作室',
      kind: batch,
      cities: [city],
      duties: '编写接口',
      requirements: '掌握 Java',
      family: '开发',
      degree: '本科',
      url: 'https://example.org/jobs/' + id,
      seen: '',
      deadline: id === 'b' ? '2027-01-02' : '',
      text_seen: '',
    },
    group_size: 3,
    score,
    evidence: [
      {
        token: 'java',
        document_frequency: 3,
        idf: 1.1,
        fields: { 要求: 1 },
        adjusted_tf: 1,
        contribution: score,
      },
    ],
  }
}
const a = vacancy('a', '广州', 1.1)
const b = vacancy('b', '深圳', 0.9, '校招')
const c = vacancy('c', '成都', 0.76)
const single = { ...vacancy('d', '上海', 0.3), group_size: 1 }
const group = { jobId: 'a', model: 'bm25f', total: 3, page: 1, hits: [a, b] }
const second = { ...group, page: 2, hits: [c] }
const result = {
  ...params,
  terms: ['java'],
  unknown: [],
  page: 1,
  matches: 2,
  matched_records: 4,
  candidates: 4,
  hits: [a, single],
}
const response = (value: unknown, status = 200) => ({
  ok: status === 200,
  status,
  json: async () => value,
})

function stub(settings: Partial<typeof meta> = {}) {
  const fn = vi.fn(async (url: string, req: RequestInit) => {
    if (url.endsWith('/meta')) return response({ ...meta, ...settings })
    if (url.endsWith('/search')) return response(result)
    if (url.endsWith('/openings'))
      return response(JSON.parse(String(req.body)).page === 2 ? second : group)
    if (url.endsWith('/compare')) return response({}, 400)
    throw new Error('意外请求')
  })
  vi.stubGlobal('fetch', fn)
  return fn
}
async function render() {
  const w = mount(SearchLab, { global: { stubs: { RouterLink: true } } })
  await flushPromises()
  return w
}
it('同组展开沿用原查询的批次编号和变更范围', async () => {
  const api = stub()
  await loadOpenings({ ...params, snapshot: 'batch-a', change: 'updated' }, a, 1, 2)
  expect(JSON.parse(String(api.mock.calls[0]![1].body))).toMatchObject({
    snapshot: 'batch-a',
    change: 'updated',
    jobId: 'a',
    page: 1,
  })
})
async function click(w: ReturnType<typeof mount>, selector: string, index = 0) {
  await w.findAll(selector)[index].trigger('click')
  await flushPromises()
}
beforeEach(() => {
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5173' })
  user.value = null
  options.value = optionsData
  selection.value = 0
  resumes.value = []
  applications.value = []
  editor.value = undefined
})

it('需要时才加载同组数据，切换原文、进度和计分，按实际岗位请求排名', async () => {
  user.value = profile
  applications.value = [
    {
      ...targetForIndex(b.job),
      id: 9,
      revision: 0,
      stage: 'INTERVIEW',
      note: '仅本人可见',
      appliedOn: null,
      followUp: null,
      resumeTitle: '个人版本',
    },
  ]
  const api = stub()
  const w = await render()
  expect(api).toHaveBeenCalledTimes(2)
  expect(w.get('.lab-results h2').text()).toContain('合并前 4 条')
  expect(w.get('.lab-count').text()).toContain('同组 3 条')
  expect(w.get('.lab-track').text()).toBe('记录进度')
  await click(w, '.choose-group')
  const [url, req] = api.mock.calls.at(-1)!
  expect(url).toBe('http://127.0.0.1:8765/openings')
  expect(req.credentials).toBe('omit')
  expect(req.referrerPolicy).toBe('no-referrer')
  expect(JSON.parse(String(req.body))).toEqual({ ...params, jobId: 'a', page: 1 })
  expect(req.body).not.toContain(candidate.projectText)
  expect(req.body).not.toContain('仅本人可见')
  expect(w.findAll('.opening')).toHaveLength(2)
  expect(w.get('.opening').attributes('aria-pressed')).toBe('true')
  await click(w, '.opening', 1)
  expect(w.get('.lab-detail h2').text()).toBe('后端 b')
  expect(w.get('.lab-brief').text()).toContain('深圳')
  expect(w.get('.lab-brief').text()).toContain('校招')
  expect(w.get('.lab-detail').text()).toContain('2027-01-02')
  expect(w.get('.lab-detail a').attributes('href')).toBe(b.job.url)
  expect(w.get('.lab-track').text()).toBe('面试')
  expect(w.get('.lab-evidence summary').text()).toContain('0.9000')
  await click(w, '.compare .toggle')
  expect(JSON.parse(String(api.mock.calls.at(-1)![1].body)).jobId).toBe('b')
  await click(w, '.reset-group')
  expect(w.get('.lab-detail a').attributes('href')).toBe(a.job.url)
  expect(w.get('.lab-track').text()).toBe('记录进度')
  expect(w.find('.rank-box').exists()).toBe(false)
  expect(w.find('.reset-group').exists()).toBe(false)
})

it('组内分页不改列表名次，回到旧页仍能选择，翻页失败只重试本页', async () => {
  const api = stub()
  const w = await render()
  await click(w, '.choose-group')
  expect(w.get('[aria-label="同组上一页"]').attributes('disabled')).toBeDefined()
  api.mockResolvedValueOnce(response({}, 400))
  await click(w, '[aria-label="同组下一页"]')
  expect(w.get('.openings [role=alert]').text()).toContain('重新搜索')
  expect(w.get('.lab-detail h2').text()).toContain('后端 a')
  await click(w, '.openings-list .link')
  expect(JSON.parse(String(api.mock.calls.at(-1)![1].body))).toEqual({ ...params, jobId: 'a', page: 2 })
  expect(w.get('.opening-number').text()).toBe('3')
  expect(w.get('[aria-label="同组下一页"]').attributes('disabled')).toBeDefined()
  await click(w, '.opening')
  expect(w.get('.lab-detail a').attributes('href')).toBe(c.job.url)
  expect(w.get('.lab-card[aria-current=true] b').text()).toBe('1')
  await click(w, '.lab-card')
  expect(w.get('.lab-detail a').attributes('href')).toBe(c.job.url)
  const calls = api.mock.calls.length
  await click(w, '.choose-group')
  expect(api).toHaveBeenCalledTimes(calls)
  await click(w, '[aria-label="同组上一页"]')
  expect(w.findAll('.opening')).toHaveLength(2)
  expect(w.find('.opening[aria-pressed=true]').exists()).toBe(false)
  await click(w, '[aria-label="同组下一页"]')
  await click(w, '.reset-group')
  await click(w, '.choose-group')
  expect(w.get('.opening-number').text()).toBe('1')
  expect(w.get('.opening').attributes('aria-pressed')).toBe('true')
  await click(w, '.opening', 1)
  await click(w, '.lab-card', 1)
  expect(w.find('.openings').exists()).toBe(false)
  expect(w.get('.lab-detail a').attributes('href')).toBe(single.job.url)
  await click(w, '.lab-card')
  expect(w.get('.lab-detail a').attributes('href')).toBe(a.job.url)
})

it('丢弃旧的展开请求，修改条件或切换账号都不沿用之前的同组选择', async () => {
  const api = stub()
  const w = await render()
  let finish!: (r: ReturnType<typeof response>) => void
  api.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    }),
  )
  await click(w, '.choose-group')
  expect(w.find('[role=status]').exists()).toBe(true)
  await w.get('[aria-label="工作城市"]').setValue('广州')
  expect(w.get('.choose-group').attributes('disabled')).toBeDefined()
  finish(response(group))
  await flushPromises()
  expect(w.find('.opening').exists()).toBe(false)
  await w.get('[aria-label="工作城市"]').setValue('')
  await click(w, '.choose-group')
  expect(api).toHaveBeenCalledTimes(4)
  await click(w, '.opening', 1)
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('.lab-detail h2').text()).toBe(a.job.title)
  await click(w, '.choose-group')
  await click(w, '.opening', 1)
  user.value = profile
  await flushPromises()
  expect(w.get('.lab-detail a').attributes('href')).toBe(a.job.url)
  expect(w.find('.reset-group').exists()).toBe(false)
})

it('校验模型、页数、组长、公司和链接，不接受跨组或筛选之外的结果', async () => {
  const api = stub()
  const changed = (fields: Partial<LabHit['job']>) => ({
    ...group,
    hits: [a, { ...b, job: { ...b.job, ...fields } }],
  })
  for (const invalid of [
    null,
    { ...group, page: 2 },
    { ...group, model: 'cosine' },
    { ...group, total: 5 },
    { ...group, jobId: 'x' },
    { ...group, hits: [b, a] },
    { ...group, hits: [a, a] },
    { ...group, hits: [a] },
    { ...group, hits: [a, { ...b, score: 2 }] },
    { ...group, hits: [a, { ...b, evidence: [{}] }] },
    { ...group, hits: [a, { ...b, group_size: 1 }] },
    changed({ url: 'javascript:alert(1)' }),
    changed({ company: '乙公司' }),
    changed({ cities: null as never }),
    changed({ title: '' }),
  ]) {
    api.mockResolvedValueOnce(response(invalid))
    await expect(loadOpenings(params, a, 1, 2)).rejects.toThrow('不一致')
  }
  for (const filter of [{ city: '广州' }, { kind: '实习' }, { degree: '硕士' }]) {
    await expect(loadOpenings({ ...params, ...filter }, a, 1, 2)).rejects.toThrow('不一致')
  }
  api.mockResolvedValueOnce(response({ ...second, hits: [a] }))
  await expect(loadOpenings(params, a, 2, 2)).rejects.toThrow('不一致')
})

it('对同一组件换查询时清空旧页，网络失败可恢复，旧服务不显示入口', async () => {
  const api = stub({ openings: false })
  const w = await render()
  expect(w.find('.choose-group').exists()).toBe(false)
  expect(w.find('.lab-count').exists()).toBe(false)
  expect(w.get('.lab-results').text()).not.toContain('合并前')
  const list = mount(JobOpenings, {
    props: { params, lead: a, activeId: 'a', pageSize: 2, disabled: false },
  })
  api.mockRejectedValueOnce(new TypeError('offline'))
  await click(list, '.choose-group')
  expect(list.get('[role=alert]').text()).toContain('检查本机检索服务')
  await click(list, '.openings-list .link')
  expect(list.findAll('.opening')).toHaveLength(2)
  await list.setProps({ params: { ...params, query: 'SQL' } })
  expect(list.get('.choose-group').attributes('aria-expanded')).toBe('false')
  expect(list.find('.opening').exists()).toBe(false)
})
