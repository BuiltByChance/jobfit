export type User = { id: number; username: string; displayName: string; admin: boolean }
export interface ResumeInput {
  title: string
  targetRole: string
  city: string
  education: string
  expectedSalary: number
  experienceMonths: number
  skills: string[]
  projectText: string
}
export interface Resume extends ResumeInput {
  id: number
}
export interface JobInput {
  title: string
  company: string
  industry: string
  category: string
  city: string
  jobType: string
  salaryUnit: PayUnit
  salaryMin: number | null
  salaryMax: number | null
  education: string
  experienceMonths: number | null
  deadline: string | null
  skills: string[]
  description: string
}
export type PayUnit = 'DAY' | 'MONTH' | 'UNKNOWN' | 'NEGOTIABLE'
export interface Job extends JobInput {
  id: number
  board?: boolean
  sample: boolean
  sourceName: string | null
  sourceUrl: string | null
  checkedOn: string | null
}
export interface Match {
  total: number | null
  available: number
  skills: number | null
  education: number | null
  experience: number | null
  city: number | null
  salary: number | null
  covered: string[]
  missing: string[]
}
type ScoredVersion = Pick<Resume, 'id' | 'title'> & { match: Match }
export interface ResumeComparison {
  jobId: number
  company: string
  title: string
  base: ScoredVersion
  other: ScoredVersion
}
export type SearchHit = { term: string; field: string; text: string }
export type Result = {
  job: Job
  match: Match
  saved: boolean
  hits: SearchHit[]
  relevance: number
  evidence?: import('./lab').Evidence[] | null
}
export type Ranking = {
  model: 'bm25f'
  corpus: number
  candidates: number
  terms: string[]
  unknown: string[]
}
export type Results = {
  boardBatch?: string
  items: Result[]
  total: number
  page: number
  size: number
  savedCount: number
  ranking?: Ranking | null
}
type Facets = { cities: string[]; categories: string[] }
export type SkillTerm = { label: string; aliases: string[] }
export type Options = Facets & {
  boardUpdate?: {
    state: 'checking' | 'activated' | 'unchanged' | 'failed' | 'blocked' | 'delayed' | 'unavailable'
    lastSuccess: string | null
    nextCheck: string | null
  }
  board?: {
    batch: string
    asOf: string
    latest: string
    count: number
    interns: number
    tagged: number
    expired: number
  }
  bm25f?: boolean
  skillDictionary?: SkillTerm[]
  sample: Resume
  publicCount: number
  bySource: Record<Exclude<Filters['source'], 'all' | 'board'>, Facets> & { board?: Facets }
}
export type Session = {
  user: User | null
  csrfToken: string
  guidedDemo?: boolean
  persistent?: boolean
}
export type Filters = {
  retrieval?: 'bm25f' | 'keyword'
  q: string
  city: string
  type: string
  category: string
  pay: string
  source: 'board' | 'public' | 'sample' | 'custom' | 'all'
  tagged?: '' | 'true' | 'false'
  sort: 'match' | 'newest' | 'salary' | 'relevance'
}
export const degrees = ['大专', '本科', '硕士', '博士']
export const salaryRanges: Record<string, string> = {
  DAY: '全部日薪',
  'DAY:0:149': '150 元/天以下',
  'DAY:150:250': '150–250 元/天',
  'DAY:250:': '250 元/天及以上',
  MONTH: '全部月薪',
  'MONTH:0:9999': '10K/月以下',
  'MONTH:10000:15000': '10–15K/月',
  'MONTH:15000:20000': '15–20K/月',
  'MONTH:20000:': '20K/月及以上',
  NEGOTIABLE: '薪资面议',
  UNKNOWN: '薪资未披露',
}
