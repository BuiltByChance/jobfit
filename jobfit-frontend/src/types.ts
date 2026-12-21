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
  salaryMin: number
  salaryMax: number
  education: string
  experienceMonths: number
  skills: string[]
  description: string
}
export type PayUnit = 'DAY' | 'MONTH' | 'UNKNOWN' | 'NEGOTIABLE'
export interface Job extends Omit<JobInput, 'salaryMin' | 'salaryMax' | 'experienceMonths'> {
  id: number
  sample: boolean
  salaryMin: number | null
  salaryMax: number | null
  experienceMonths: number | null
  salaryUnit: PayUnit
  sourceName: string | null
  sourceUrl: string | null
  deadline: string | null
  checkedOn: string | null
}
export interface Match {
  total: number
  available: number
  skills: number
  education: number
  experience: number | null
  city: number
  salary: number | null
  covered: string[]
  missing: string[]
}
export type SearchHit = { term: string; field: string; text: string }
export type Result = { job: Job; match: Match; saved: boolean; hits: SearchHit[]; relevance: number }
export type Results = { items: Result[]; total: number; page: number; size: number; savedCount: number }
type Facets = { cities: string[]; categories: string[] }
export type SkillTerm = { label: string; aliases: string[] }
export type Options = Facets & {
  skillDictionary?: SkillTerm[]
  sample: Resume
  publicCount: number
  bySource: Record<Exclude<Filters['source'], 'all'>, Facets>
}
export type Session = { user: User | null; csrfToken: string }
export type Filters = {
  q: string
  city: string
  type: string
  category: string
  pay: string
  source: 'public' | 'sample' | 'custom' | 'all'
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
