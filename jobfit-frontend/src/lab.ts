export type Model = 'cosine' | 'bm25' | 'bm25f'
export const modelNames: Record<Model, string> = { bm25f: 'BM25F', bm25: 'BM25', cosine: 'TF-IDF 余弦' }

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
}

export interface Query {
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
  job: {
    id: string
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

// A development server may run alongside a stable index. Never accept arbitrary URLs.
export const labPort =
  import.meta.env.DEV && import.meta.env.VITE_JOBFIT_LAB_PORT === '8766' ? 8766 : 8765

export function canUseLab(origin = location.origin) {
  return /^http:\/\/(?:127\.0\.0\.1|localhost):(?:5173|8080)$/.test(origin)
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

async function request<T>(path: string, data?: (Query & { page: number }) | RankQuery): Promise<T> {
  if (!canUseLab()) throw new Error('该入口仅在本机 JobFit 中可用。')
  const response = await fetch('http://127.0.0.1:' + labPort + path, {
    method: data ? 'POST' : 'GET',
    headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (response.status === 400 && path === '/compare') throw new Error('请重新搜索并选择岗位。')
  if (response.status === 400) throw new Error('请检查关键词和职位名。中文请至少输入连续两个字。')
  if (!response.ok) throw new Error('本机检索服务未响应，请检查启动窗口并重试。')
  return response.json()
}

export async function loadLab() {
  const info = await request<LabInfo>('/meta')
  if (info.version !== 1 || !(info.total > 0) || !info.pageSize)
    throw new Error('本机检索服务版本不匹配。')
  return info
}

export const queryLab = (params: Query, page: number) =>
  request<LabResult>('/search', { ...params, page })

export async function compareJob(params: Query, jobId: string) {
  const { query, title, kind, city, degree } = params
  const result = await request<{ jobId: string; standings: Standing[] }>('/compare', {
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
