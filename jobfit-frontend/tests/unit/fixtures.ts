import type { Resume, Result, Options, User, Results } from '../../src/types'
export const candidate: Resume = {
  id: 0,
  title: '演示版',
  targetRole: '后端开发',
  city: '广州',
  expectedSalary: 10000,
  education: '本科',
  experienceMonths: 6,
  skills: ['Java', 'Vue 3'],
  projectText: '一个练习项目',
}
export const profile: User = { id: 7, username: 'demo_user', displayName: '测试用户', admin: false }
export const intern: Result = {
  job: {
    id: 3,
    title: '平台研发实习生',
    company: '示例公司',
    category: '后端开发',
    city: '广州',
    industry: '基础软件',
    education: '本科',
    experienceMonths: null,
    jobType: '实习',
    salaryUnit: 'DAY',
    salaryMin: 150,
    salaryMax: 200,
    skills: ['Java / Go', 'Vue', 'SQL'],
    description: '为演示站点开发接口。',
    sample: false,
    sourceUrl: 'https://example.org/jobs/3',
    sourceName: '测试来源',
    checkedOn: '2025-01-01',
    deadline: '2025-03-01',
  },
  match: {
    skills: 40,
    covered: ['Java / Go', 'Vue'],
    missing: ['SQL'],
    education: 15,
    city: 10,
    experience: null,
    salary: null,
    available: 85,
    total: 76,
  },
  saved: false,
  hits: [],
  relevance: 0,
}
export const optionsData: Options = {
  cities: ['广州', '上海'],
  categories: ['后端开发'],
  sample: candidate,
  publicCount: 1,
  bySource: {
    public: { cities: ['广州'], categories: ['后端开发'] },
    sample: { cities: ['上海'], categories: ['数据分析'] },
    custom: { cities: [], categories: [] },
  },
}
export const pageData: Results = { items: [intern], page: 1, size: 6, total: 1, savedCount: 0 }
export const response = (data: unknown, status = 200) =>
  new Response(data === undefined ? null : JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
