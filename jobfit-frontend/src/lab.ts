export type Model = 'cosine' | 'bm25' | 'bm25f'
export const modelNames: Record<Model, string> = { bm25f: 'BM25F', bm25: 'BM25', cosine: 'TF-IDF 余弦' }

export interface CatalogInfo {
  source: string
  generation: string
  id: string
  revision: number
  token: string
  asOf: string
  days: number
  at: string
  latest: string
  action: 'publish' | 'rollback'
  unknownDeadline: number
  expired: number
  stale: boolean
  refreshFailed: boolean
  canInspect?: boolean
  changeFilters?: ChangeFilter[]
  today?: string
  summary:
    | { recovery: true; total: number }
    | {
        recovery?: false
        before: number
        total: number
        added: number
        updated: number
        observed: number
        same: number
        removed: number
        reasons: Record<string, number>
        fields: Record<string, number>
      }
}

export type ChangeKind = 'added' | 'updated' | 'removed'
export type ChangeFilter = Exclude<ChangeKind, 'removed'>
type ChangeParams = { state: ChangeKind; snapshot: string; page: number; query: string; reason: string }
export interface ChangePage {
  state: ChangeKind
  page: number
  total: number
  pageSize: number
  items: (Pick<
    LabHit['job'],
    'id' | 'company' | 'title' | 'cities' | 'kind' | 'deadline' | 'seen' | 'url'
  > & {
    reason: string
    changes: string[]
  })[]
}

export interface LabInfo {
  version: number
  total: number
  sample: boolean
  cities: string[]
  degrees: string[]
  latest: string | null
  pageSize: number
  interns: number
  models?: Model[]
  comparison?: boolean
  openings?: boolean
  catalog?: CatalogInfo
}

export interface Query {
  snapshot?: string
  change?: ChangeFilter
  query: string
  title: string
  city: string
  kind: string
  degree: string
  model: Model
}

export interface Evidence {
  token: string
  document_frequency: number
  idf: number
  fields: Record<string, number>
  adjusted_tf: number
  contribution: number
}

export interface LabHit {
  group_size?: number
  job: {
    id: string
    boardId?: number
    title: string
    company: string
    kind: string
    cities: string[]
    duties: string
    requirements: string
    family: string
    degree: string
    url: string
    seen: string
    deadline: string
    text_seen: string
  }
  score: number
  evidence: Evidence[]
}

export interface LabResult {
  query: string
  model: Model
  page: number
  terms: string[]
  unknown: string[]
  candidates: number
  matches: number
  matched_records?: number
  hits: LabHit[]
}

export interface Standing {
  model: Model
  rank: number | null
  group_rank: number
  score: number
  evidence: Evidence[]
}
type RankQuery = Omit<Query, 'model'> & { jobId: string }
type OpeningPage = { jobId: string; model: Model; total: number; page: number; hits: LabHit[] }

// Each UI uses one explicit local index. The isolated preview never probes normal ports.
export const previewOrigin = 'http://127.0.0.1:18082'
export const replayOrigin = 'http://127.0.0.1:18083'
export function indexPort(origin: string) {
  if (origin === previewOrigin) return 18765
  if (origin === replayOrigin) return 18766
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):(?:5173|8080)$/.test(origin)) return
  return import.meta.env.DEV && import.meta.env.VITE_JOBFIT_LAB_PORT === '8766' ? 8766 : 8765
}

export function canUseLab(origin = location.origin) {
  return indexPort(origin) !== undefined
}

export function originalLink(url: string) {
  if (!/^https:\/\/[^\s\\]+$/i.test(url)) return
  try {
    const parsed = new URL(url)
    if (parsed.hostname && !parsed.username && !parsed.password) return parsed.href
  } catch {
    return
  }
}

export function localDate(timestamp: string) {
  const date = Date.parse(timestamp)
  if (!Number.isFinite(date)) return ''
  return new Date(date + 8 * 3600000).toISOString().slice(0, 10)
}

async function request<T>(
  path: string,
  data?: (Query & { page: number; jobId?: string }) | RankQuery | ChangeParams,
): Promise<T> {
  const port = indexPort(location.origin)
  if (!port) throw new Error('该入口仅在本机 JobFit 中可用。')
  const response = await fetch('http://127.0.0.1:' + port + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    // A local metadata refresh may be building the newly activated index.
    signal: AbortSignal.timeout(path === '/meta' ? 120000 : 8000),
  })
  if (response.status === 409) throw new Error('岗位批次或日期已变化，请刷新批次后重新搜索。')
  if (response.status === 400 && path === '/changes') throw new Error('请重新核对变更筛选条件。')
  if (response.status === 400 && path !== '/search') throw new Error('请重新搜索并选择岗位。')
  if (response.status === 400) throw new Error('请检查关键词和职位名。中文请至少输入连续两个字。')
  if (!response.ok) throw new Error('本机检索服务未响应，请检查启动窗口并重试。')
  return response.json()
}

export async function loadLab() {
  const info = await request<LabInfo>('/meta')
  if (info.version !== 1 || !(info.total > 0) || !info.pageSize)
    throw new Error('本机检索服务版本不匹配。')
  if (info.catalog && (info.sample || !info.catalog.token || info.catalog.summary?.total !== info.total))
    throw new Error('批次与本机索引不一致，请重新连接。')
  const filters = info.catalog?.changeFilters
  if (
    filters !== undefined &&
    (!Array.isArray(filters) ||
      filters.some((kind) => kind !== 'added' && kind !== 'updated') ||
      new Set(filters).size !== filters.length ||
      (filters.length && !info.catalog?.canInspect))
  )
    throw new Error('批次筛选范围与本机索引不一致，请重新连接。')
  return info
}

export const queryLab = (params: Query, page: number) =>
  request<LabResult>('/search', { ...params, page })

export async function changePage(params: ChangeParams) {
  const data = await request<ChangePage>('/changes', params)
  if (
    data.state !== params.state ||
    data.page !== params.page ||
    !Number.isSafeInteger(data.total) ||
    data.total < 0 ||
    !Number.isSafeInteger(data.pageSize) ||
    data.pageSize < 1 ||
    !Array.isArray(data.items) ||
    data.items.length !== Math.min(data.pageSize, data.total - (data.page - 1) * data.pageSize) ||
    data.items.some(
      (item) => !item?.id || !Array.isArray(item.cities) || !Array.isArray(item.changes),
    ) ||
    new Set(data.items.map((item) => item.id)).size !== data.items.length
  )
    throw new Error('明细与本次查询不一致，请刷新批次。')
  return data
}

function validOpening(hit: LabHit, lead: LabHit, params: Query) {
  const j = hit?.job
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .replace(/[\s\u200b]/gu, '')
      .toLowerCase()
  return (
    j &&
    typeof j.id === 'string' &&
    !!j.id &&
    typeof j.title === 'string' &&
    !!j.title &&
    typeof j.company === 'string' &&
    normalize(j.company) === normalize(lead.job.company) &&
    ['实习', '校招'].includes(j.kind) &&
    (!params.kind || params.kind === j.kind) &&
    Array.isArray(j.cities) &&
    j.cities.every((c) => typeof c === 'string') &&
    (!params.city || j.cities.includes(params.city)) &&
    (!params.degree || j.degree === params.degree) &&
    [j.duties, j.requirements, j.degree, j.family, j.url, j.seen, j.deadline, j.text_seen].every(
      (v) => typeof v === 'string',
    ) &&
    (!j.url || !!originalLink(j.url)) &&
    hit.group_size === lead.group_size &&
    Number.isFinite(hit.score) &&
    hit.score > 0 &&
    hit.score <= lead.score &&
    Array.isArray(hit.evidence) &&
    hit.evidence.length > 0 &&
    hit.evidence.every(
      (t) =>
        t &&
        typeof t.token === 'string' &&
        Number.isFinite(t.idf) &&
        Number.isFinite(t.adjusted_tf) &&
        Number.isFinite(t.contribution) &&
        Number.isInteger(t.document_frequency) &&
        t.fields &&
        typeof t.fields === 'object',
    )
  )
}

export async function loadOpenings(params: Query, lead: LabHit, page: number, pageSize: number) {
  const { query, title, city, kind, degree, model } = params
  const jobId = lead.job.id
  const result = await request<OpeningPage>('/openings', {
    snapshot: params.snapshot,
    change: params.change,
    query,
    title,
    city,
    kind,
    degree,
    model,
    page,
    jobId,
  })
  const hits = result?.hits
  if (
    result?.jobId !== jobId ||
    result.model !== model ||
    result.page !== page ||
    result.total !== lead.group_size ||
    !Array.isArray(hits) ||
    !hits.length ||
    hits.length !== Math.min(pageSize, result.total - (page - 1) * pageSize) ||
    hits.some((h) => !validOpening(h, lead, params)) ||
    new Set(hits.map((h) => h.job.id)).size !== hits.length ||
    (page === 1
      ? hits[0].job.id !== jobId || hits[0].score !== lead.score || hits[0].job.url !== lead.job.url
      : hits.some((h) => h.job.id === jobId))
  )
    throw new Error('同组岗位与当前结果不一致，请重新搜索。')
  return hits
}

export async function compareJob(params: Query, jobId: string) {
  const { query, title, kind, city, degree } = params
  const result = await request<{ jobId: string; standings: Standing[] }>('/compare', {
    snapshot: params.snapshot,
    change: params.change,
    query,
    title,
    kind,
    city,
    degree,
    jobId,
  })
  if (
    result.jobId !== jobId ||
    !Array.isArray(result.standings) ||
    result.standings.length !== 3 ||
    new Set(result.standings.map((r) => r.model)).size !== 3 ||
    result.standings.some(
      (r) =>
        !Object.hasOwn(modelNames, r.model) ||
        !Number.isSafeInteger(r.group_rank) ||
        r.group_rank <= 0 ||
        (r.rank !== null && r.rank !== r.group_rank) ||
        !Number.isFinite(r.score) ||
        !Array.isArray(r.evidence) ||
        !r.evidence.length ||
        r.evidence.some((e) => !e || typeof e.token !== 'string' || !Number.isFinite(e.contribution)),
    )
  )
    throw new Error('岗位名次与当前查询不一致，请重新搜索。')
  return result.standings
}
