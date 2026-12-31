import type { Filters, Session, Job, Results } from './types'

let csrf = ''
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public retryAfter?: string | null,
  ) {
    super(message)
  }
}

export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
  reviewVersion?: string,
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  let data: BodyInit | undefined
  if (method !== 'GET') headers['X-CSRF-TOKEN'] = csrf
  if (reviewVersion && path === '/review/analysis' && method === 'POST')
    headers['X-JobFit-Review-Version'] = reviewVersion
  if (body instanceof URLSearchParams) data = body
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    data = JSON.stringify(body)
  }
  const response = await fetch(import.meta.env.BASE_URL + 'api' + path, {
    method,
    headers,
    body: data,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const raw = await response.text()
  const json =
    raw && response.headers.get('content-type')?.includes('json') ? JSON.parse(raw) : undefined
  if (!response.ok) {
    const fallback =
      response.status === 429 ? '当前请求较多，请稍后再试。' : '暂时无法连接服务，请稍后重试'
    throw new ApiError(json?.message || fallback, response.status, response.headers.get('Retry-After'))
  }
  return json as T
}

export async function session() {
  const data = await api<Session>('/session')
  csrf = data.csrfToken
  return { user: data.user, guidedDemo: data.guidedDemo === true, persistent: data.persistent === true }
}

// A sign-in form can outlive its anonymous session. Refresh before sending credentials.
// Never retry a write or use the token of an account signed in from another tab.
export async function prepareSignIn() {
  const data = await api<Session>('/session')
  if (data?.user) throw new ApiError('其他页面已登录，请刷新本页后确认当前账号。', 409)
  if (data?.user !== null || !data.csrfToken?.trim())
    throw new ApiError('无法获取登录会话，请稍后重试。', 503)
  csrf = data.csrfToken
}

export function query(filters: Filters, resumeId: number, saved: boolean, page: number, size = 6) {
  const [unit, minSalary, maxSalary] = filters.pay.split(':')
  const { q, city, type, category, sort, source } = filters
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries({
    q: q.trim(),
    retrieval: !saved && q.trim() && filters.retrieval === 'bm25f' ? 'bm25f' : undefined,
    city,
    type,
    category,
    source,
    tagged: source === 'board' ? filters.tagged : undefined,
    unit,
    minSalary,
    maxSalary,
    sort,
    resumeId,
    saved,
    page,
    size,
  })) {
    if (value !== undefined && value !== '') params.set(name, String(value))
  }
  return `/jobs?${params}` as const
}

function retryDelay(value?: string | null) {
  if (!value) return 1000
  const seconds = /^\d+$/.test(value)
  if (!seconds && !value.endsWith(' GMT')) return
  const ms = seconds ? Number(value) * 1000 : Date.parse(value) - Date.now()
  // Leave long or malformed instructions to the user's explicit reload.
  return Number.isFinite(ms) && ms <= 3000 ? Math.max(1000, ms) : undefined
}

// Only an active list search may retry, once. Keep session requests, AI and
// all mutations on the single-request api() path, even when they receive 429.
export async function loadJobs(path: ReturnType<typeof query>, signal: AbortSignal, onWait: () => void) {
  const load = () => api<Results>(path, 'GET', undefined, signal)
  try {
    return await load()
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 429) throw error
    const ms = retryDelay(error.retryAfter)
    if (ms === undefined) throw error
    signal.throwIfAborted()
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', cancel)
        resolve()
      }, ms)
      function cancel() {
        clearTimeout(timer)
        reject(signal.reason)
      }
      signal.addEventListener('abort', cancel, { once: true })
      onWait()
    })
    signal.throwIfAborted()
    return load()
  }
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : '无法连接 JobFit 服务，请检查后重试'

export function salary({
  salaryMin: min,
  salaryMax: max,
  salaryUnit: unit,
}: Pick<Job, 'salaryMin' | 'salaryMax' | 'salaryUnit'>) {
  if (unit === 'NEGOTIABLE') return '薪资面议'
  if (unit === 'UNKNOWN' || min === null || max === null) return '薪资未披露'
  const range = min === max ? String(min) : min + '–' + max
  if (unit === 'DAY') return range + ' 元/天'
  if (min % 100 || max % 100) return range + ' 元/月'
  return (min === max ? min / 1000 : min / 1000 + '–' + max / 1000) + 'K/月'
}

export const months = (count: number | null) =>
  count === null ? '经验未披露' : count ? count + ' 个月及以上' : '经验不限'
