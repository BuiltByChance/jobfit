import { expect, it } from 'vitest'
import { fromJob, fromDescription, compareEvidence, reviewText } from '../../src/review/evidence'
import type { SkillTerm } from '../../src/types'
import { skillMentions } from '../../src/skills'

const terms: SkillTerm[] = [
  { label: 'JavaScript', aliases: ['JS'] },
  { label: 'Vue', aliases: ['Vue3', 'Vue 3', 'Vue.js'] },
  { label: 'Spring Boot', aliases: ['Spring-Boot', 'SpringBoot'] },
  { label: 'Go', aliases: ['Golang'] },
  ...['Java', 'Python', 'C', 'C++', 'C#', 'MySQL', 'SQL', 'Redis', 'Docker', 'Git', 'Linux'].map(
    (label) => ({ label, aliases: [] }),
  ),
]
const board = {
  board: true,
  skills: ['Java', 'Python', 'Docker', 'Go'],
  description: '任职要求提到　Java、Python\n岗位职责提到　Java、Docker\n职位名称提到　Go',
}
const compare = (
  projectText: string,
  skills: string[] = [],
  labels = ['Java', 'Redis', 'Go', 'Vue', 'Docker'],
) => compareEvidence(fromJob({ skills: labels, description: '' }), { skills, projectText }, terms)
const states = (...args: Parameters<typeof compare>) => compare(...args).map((f) => f.status)

it('保留多处来源，精简标签无法证明某一项必备', () => {
  const needs = fromJob(board)
  expect(needs[0]).toEqual({ skills: ['Java'], sources: ['任职要求', '岗位职责'], kind: 'mentioned' })
  expect(needs[3].sources).toEqual(['职位名称'])
  expect(needs.every((n) => !n.excerpt)).toBe(true)
  expect(fromJob({ ...board, board: false })[0].sources).toEqual(['岗位标签'])
  expect(fromJob({ skills: [], description: '' })).toEqual([])
})
it('按原文还原任选、优先、无需和必备，不把语法分隔符当成技能', () => {
  const needs = fromDescription(
    '必须掌握 Java 或 Go，掌握一种即可。Redis 加分，Docker 非必需；熟悉 C++、C#。',
    terms,
  )
  expect(needs.map((n) => [n.skills, n.kind])).toEqual([
    [['Java', 'Go'], 'required'],
    [['Redis'], 'optional'],
    [['Docker'], 'exempt'],
    [['C++'], 'mentioned'],
    [['C#'], 'mentioned'],
  ])
  expect(needs[0].excerpt).toContain('掌握一种即可')
  expect(fromDescription('Java、Go、Python，掌握一种即可', terms)).toHaveLength(1)
  expect(fromDescription('Java、Go 和 Python', terms)).toHaveLength(3)
})
it('任选其一时用有实践的那项，不把另一项算作缺口', () => {
  const [item] = compare('用 Golang 开发服务。没有使用 Java。', ['Java'], ['Java / Go'])
  expect(item).toMatchObject({ skill: 'Go', status: 'practice', need: { skills: ['Java', 'Go'] } })
  expect(compare('使用 JS 实现登录页。', ['JavaScript'], ['Java'])[0].status).toBe('missing')
})
it('区分本人操作、学习计划、他人工作、明确否定、仅有标签和未提及', () => {
  expect(
    states('我用 Java 编写接口，暂未使用 Redis；Go 由队友负责。计划学习 Vue3。', ['Docker']),
  ).toEqual(['practice', 'negative', 'other', 'plan', 'tag'])
  expect(states('了解 Java，Redis 刚开始自学。Golang 是我的学习计划。')).toEqual([
    'mention',
    'plan',
    'plan',
    'missing',
    'missing',
  ])
  expect(states('没有使用 Redis、Go，但已用 Vue 3 构建新页面。')).toEqual([
    'missing',
    'negative',
    'negative',
    'practice',
    'missing',
  ])
})
it('标签或实践与否定冲突时，保留两句给用户核对', () => {
  const [a, b] = compare('不熟悉 Java。用 Redis 做缓存。未使用 Redis。', ['Java'])
  expect(a).toMatchObject({ tag: 'Java', status: 'conflict' })
  expect(b.status).toBe('conflict')
  expect(b.evidence.map((e) => e.quote)).toEqual(['用 Redis 做缓存', '未使用 Redis'])
})
it('归一化别名和全角词形，展示时保留实际原句', () => {
  const phrase = '用Ｖｕｅ３开发组件，同时采用 Spring-Boot 框架。'
  const [vue, spring] = compare(phrase, ['Vue.js'], ['Vue', 'Spring Boot'])
  expect(vue.tag).toBe('Vue.js')
  expect(vue.evidence[0].quote).toContain('Ｖｕｅ３')
  expect(spring.evidence[0].quote).toContain('Spring-Boot')
  const text = '技能：Ｃ＋＋17、C#、Java17、JS'
  for (const m of skillMentions(text, terms))
    expect(text.slice(m.index, m.index + m.word.length)).toBe(m.word)
})
it('跳过联系方式和外部链接，避免将邮箱本地部分当成能力', () => {
  const text =
    '姓名：测试同学，使用 Redis 搭建缓存，电话 138 0013 8000。Git@example.org https://example.org/Java 联系 Docker@example.org 学号：202612345678。'
  const result = compare(text)
  expect(result.map((f) => f.status)).toEqual(['missing', 'practice', 'missing', 'missing', 'missing'])
  expect(reviewText(text)).not.toMatch(/测试同学|138|example|202612/)
  expect(
    fromDescription('详情 https://example.org/Java 和 Python@example.org，C端、USB-C、demo.py。', terms),
  ).toEqual([])
})
it('不因输入缺词表或空白而猜测工作经历', () => {
  expect(fromDescription('只写了工作时间', terms)).toEqual([])
  expect(
    compareEvidence(fromJob(board), { skills: ['Java'], projectText: '使用 Python 编写脚本' }, []).map(
      (x) => x.status,
    ),
  ).toEqual(['tag', 'missing', 'missing', 'missing'])
})
it('一行里的两种态度不串用，连续否定要能追溯', () => {
  const [java, redis, go] = compare('我使用 Java 开发接口但未使用 Redis，Go。')
  expect(java.status).toBe('practice')
  expect(redis.status).toBe('negative')
  expect(go.status).toBe('negative')
  expect(go.evidence[0].quote).toContain('未使用 Redis，Go')
})

it('区分集体成果、本人工作和他人分工，不跨句借用动词', () => {
  const text = '小组用 Java 搭建了投票系统。我负责 Redis 计票。Vue 由同事开发。'
  expect(states(text)).toEqual(['team', 'practice', 'missing', 'other', 'missing'])
  const [java, redis] = compare(text)
  expect(java.evidence[0].sentence).toBe(1)
  expect(redis.evidence[0].sentence).toBe(2)
  expect(states('我们编写了 Java 客户端，个人负责 Vue 组件开发。')[0]).toBe('team')
})

it('引用连续原文，保留英文分隔符和脱敏后的实际句号位置', () => {
  const jd = '工作地点待确认。需要 Java 或 Go, 掌握一种即可。'
  const [need] = fromDescription(jd, terms)
  expect(need.sentence).toBe(2)
  expect(need.excerpt).toBe('需要 Java 或 Go, 掌握一种即可')
  const text = '实际经历。' + '试'.repeat(98) + '我用 Java 创建报表' + '例'.repeat(116)
  const quote = compare(text)[0].evidence[0]
  expect(quote.sentence).toBe(2)
  expect(quote.quote.length).toBeLessThan(140)
  expect(text).toContain(quote.quote)
})
it('招聘方在同一句中明确不同优先级，不能把必需项降为加分项', () => {
  expect(
    fromDescription('必须掌握 Java，了解 Redis 优先，Docker 不要求。', terms).map((n) => n.kind),
  ).toEqual(['required', 'optional', 'exempt'])
  expect(fromDescription('有 Redis 经验优先。必须能使用 Redis。', terms)).toHaveLength(1)
  expect(fromDescription('至少掌握 Java、Go、Python 中的一种', terms)).toHaveLength(1)
})

it('明确豁免保留出处，不作为技能缺口或实践证据，独立的要求仍然核对', () => {
  const source = '不要求 Docker 实战经验。使用 Java，熟悉 Redis 优先。Python is not required.'
  const needs = fromDescription(source, terms)
  expect(needs.filter((n) => n.kind === 'exempt').map((n) => n.sentence)).toEqual([1, 3])
  const cv = { skills: [], projectText: '我用 Docker 部署应用。' }
  const visible = (text: string) =>
    compareEvidence(fromDescription(text, terms), cv, terms).map((item) => item.skill)
  expect(visible(source)).toEqual(['Java', 'Redis'])
  expect(visible('无需 Docker 和 Redis。')).toEqual([])
  expect(visible('Docker 证书不要求。必须会使用 Docker。')).toEqual(['Docker'])
  expect(visible('不要求 Docker 经验但必须掌握 Java。')).toEqual(['Java'])
  expect(visible('熟悉 Vue 但不要求 Docker。')).toEqual(['Vue'])
  expect(visible('Docker is not required but Java is required.')).toEqual(['Java'])
})
