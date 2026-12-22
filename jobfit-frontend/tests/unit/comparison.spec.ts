import { afterEach, expect, it, vi } from 'vitest'
import {
  catalogChoice,
  choices,
  clearChoices,
  comparisonFacts,
  comparisonSkills,
  hasChoice,
  indexChoice,
  toggleChoice,
} from '../../src/comparison'
import { user } from '../../src/state'
import { intern, profile } from './fixtures'

const opening = {
  id: '3',
  title: '平台研发实习生',
  company: '示例公司',
  kind: '实习',
  cities: ['深圳', '杭州'],
  family: '研发',
  degree: '',
  duties: '维护 Vue 前端。',
  requirements: '了解 JS 或 JavaScript，熟悉 SQL 优先。',
  url: 'https://example.org/jobs/other',
  seen: '2026-08-03T16:12:53Z',
  deadline: '',
  text_seen: '',
}
const catalog = catalogChoice(intern.job)
const indexed = indexChoice(opening, false)
const terms = [
  { label: 'JavaScript', aliases: ['JS'] },
  { label: 'Vue', aliases: ['Vue 3'] },
  { label: 'SQL', aliases: [] },
]

afterEach(() => {
  clearChoices()
  user.value = null
})

it('同一条招聘原文跨库只占一列，独立城市和批次可以并排', () => {
  const alternate = indexChoice({ ...opening, id: '4', url: 'https://EXAMPLE.org:443/jobs/3' }, false)
  expect(toggleChoice(catalog)).toBe('added')
  expect(hasChoice(alternate)).toBe(true)
  expect(hasChoice(indexed)).toBe(false)
  expect(toggleChoice(indexed)).toBe('added')
  expect(toggleChoice(alternate)).toBe('removed')
  expect(choices.value.map((entry) => entry.key)).toEqual([indexed.key])
  expect(hasChoice(indexChoice({ ...opening, title: '原岗位改名' }, false))).toBe(true)
})

it('保留加入顺序、快照和上限，第四条不会挤掉已选项', () => {
  const job = { ...intern.job, skills: ['Go'] }
  const entry = { ...opening, cities: ['杭州'] }
  const sample = indexChoice(opening, true)
  const extra = catalogChoice({ ...intern.job, id: 4, sample: true })
  toggleChoice(catalogChoice(job))
  toggleChoice(indexChoice(entry, false))
  toggleChoice(sample)
  job.skills.push('SQL')
  entry.cities[0] = '上海'
  expect(toggleChoice(extra)).toBe('full')
  expect(choices.value.map((item) => item.key)).toEqual([catalog.key, indexed.key, sample.key])
  expect(choices.value[0].job).toMatchObject({ skills: ['Go'] })
  expect(choices.value[1].job).toMatchObject({ cities: ['杭州'] })
  toggleChoice(indexed)
  expect(toggleChoice(extra)).toBe('added')
  expect(choices.value.map((item) => item.key)).toEqual([catalog.key, sample.key, extra.key])
})

it('选择动作不读写浏览器存储，不发请求，账号变更时同步清空', () => {
  const get = vi.spyOn(Storage.prototype, 'getItem')
  const set = vi.spyOn(Storage.prototype, 'setItem')
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  toggleChoice(catalog)
  user.value = profile
  expect(choices.value).toHaveLength(0)
  toggleChoice(indexed)
  user.value = { ...profile, displayName: '新称呼' }
  expect(choices.value).toHaveLength(1)
  user.value = { ...profile, id: 8 }
  expect(choices.value).toHaveLength(0)
  toggleChoice(catalog)
  user.value = null
  expect(choices.value).toHaveLength(0)
  expect(get).not.toHaveBeenCalled()
  expect(set).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('保留薪资单位和未知值，不把实习时长推算成工作经验', () => {
  expect(comparisonFacts(catalog)).toMatchObject({
    pay: '150–200 元/天',
    experience: '经验未披露',
    checked: '2025-01-01',
    target: { postingId: 3 },
  })
  const monthly = catalogChoice({
    ...intern.job,
    experienceMonths: 0,
    salaryUnit: 'MONTH',
    salaryMin: 10000,
    salaryMax: 15000,
  })
  expect(comparisonFacts(monthly)).toMatchObject({ pay: '10–15K/月', experience: '经验不限' })
  expect(comparisonFacts(catalogChoice({ ...intern.job, salaryUnit: 'NEGOTIABLE' })).pay).toBe(
    '薪资面议',
  )
  expect(comparisonFacts(catalogChoice({ ...intern.job, salaryUnit: 'UNKNOWN' })).pay).toBe('薪资未披露')
  expect(comparisonFacts(indexed)).toMatchObject({
    city: '深圳、杭州',
    checked: '2026-08-04',
    pay: '索引未收录薪资',
    education: '学历未注明',
    experience: '请核对原文',
    target: { postingId: null, sourceType: 'INDEX', deadline: null },
  })
  expect(comparisonFacts(indexed).target).not.toHaveProperty('requirements')
})

it('检索示例和不安全链接没有外链或进度入口，站内样例仍可用来练习记录', () => {
  const demo = catalogChoice({ ...intern.job, sample: true, sourceUrl: null })
  expect(demo.link).toBeUndefined()
  expect(comparisonFacts(demo).target?.sourceType).toBe('SAMPLE')
  for (const item of [
    indexChoice(opening, true),
    indexChoice({ ...opening, url: 'https://name@example.org/job' }, false),
    indexChoice({ ...opening, url: 'javascript:void(0)' }, false),
  ]) {
    expect(item.link).toBeUndefined()
    expect(comparisonFacts(item).target).toBeUndefined()
  }
})

it('岗位标签的任选技能按一组展示，全文技能按词表合并，切换简历后重新对照', () => {
  expect(comparisonSkills(catalog, ['Go', 'Vue 3'], terms)).toEqual({
    listed: ['Java / Go', 'Vue'],
    unlisted: ['SQL'],
    basis: '岗位标签',
  })
  expect(comparisonSkills(indexed, ['JS', 'Vue 3'], terms)).toEqual({
    listed: ['JavaScript', 'Vue'],
    unlisted: ['SQL'],
    basis: '正文提及',
  })
  expect(comparisonSkills(indexed, ['SQL'], terms).unlisted).toEqual(['JavaScript', 'Vue'])
  expect(comparisonSkills(indexed, ['SQL']).unlisted).toEqual([])
  expect(comparisonSkills(catalog, ['ＧＯ']).listed).toEqual(['Java / Go'])
})
