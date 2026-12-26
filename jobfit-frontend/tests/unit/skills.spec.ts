import { it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { options } from '../../src/state'
import { skillKey, suggestSkills, compareJobSkills } from '../../src/skills'
import { optionsData } from './fixtures'
import SkillSuggestions from '../../src/components/SkillSuggestions.vue'
import SkillField from '../../src/components/SkillField.vue'
import type { SkillTerm } from '../../src/types'

const terms: SkillTerm[] = [
  { label: 'JavaScript', aliases: ['JS'] },
  { label: 'Vue', aliases: ['Vue 3', 'Vue3', 'Vue.js'] },
  { label: 'Go', aliases: ['Golang'] },
  { label: 'Spring Boot', aliases: ['SpringBoot', 'Spring-Boot'] },
  { label: 'Node.js', aliases: ['NodeJS'] },
  { label: 'Python', aliases: ['Py'] },
  ...[
    'Java',
    'Docker',
    'Spring',
    'C',
    'C#',
    'C++',
    'SQL',
    'MySQL',
    'Redis',
    'Git',
    '自动化测试',
    '.NET',
    '算法',
  ].map((label) => ({ label, aliases: [] })),
]
const names = (s: string, known: string[] = []) => suggestSkills(s, known, terms).map((t) => t.label)
beforeEach(() => {
  options.value = { ...optionsData, skillDictionary: terms }
})

it('岗位对照保留任选、非必需和加分项的原句，优先用任职要求，中文标点和全角单词保持原样', () => {
  const job = {
    requirements: '岗位要求：Ｊａｖａ 或 Go，掌握一种即可。JS 加分，Docker 非必需。',
    duties: '写 JavaScript、Java 和 Vue.js。',
  }
  const { mentions: result } = compareJobSkills(job, ['Java', 'JavaScript', 'vue3'], terms)
  expect(result.map((m) => [m.label, m.listed])).toEqual([
    ['Java', true],
    ['Go', false],
    ['JavaScript', true],
    ['Docker', false],
    ['Vue', true],
  ])
  expect(result[0].quotes[0]).toMatchObject({
    field: '任职要求',
    word: 'Ｊａｖａ',
    before: '岗位要求：',
    after: ' 或 Go，掌握一种即可',
  })
  expect(result[1].quotes[0].after).toContain('掌握一种即可')
  expect(result[2].quotes[0].word).toBe('JS')
  expect(result[3].quotes[0].after).toContain('非必需')
  expect(result[4].quotes[0].field).toBe('岗位职责')
})

it('检索词、网址、邮箱和同名子串不计入技能对照，空正文或无词表允许回看原文', () => {
  const job = {
    requirements: 'JavaScript 与 MySQL，详情 https://example.com/Java 联系 Docker@example.com',
    duties: '编写 demo.py',
  }
  expect(compareJobSkills(job, ['Java', 'SQL'], terms).mentions.map((m) => [m.label, m.listed])).toEqual(
    [
      ['JavaScript', false],
      ['MySQL', false],
    ],
  )
  expect(compareJobSkills(job, []).mentions).toEqual([])
  expect(compareJobSkills({ requirements: '', duties: '' }, [], terms).mentions).toEqual([])
})

it('同一个交集分别与简历和岗位比较，别名和重复原句不增加计数', () => {
  const job = {
    requirements: '掌握 JS 或 JavaScript。熟悉 Vue 3 和算法。掌握 JS 或 JavaScript。',
    duties: '用 JavaScript 开发网页。JS 工具维护。',
  }
  const result = compareJobSkills(
    job,
    ['JS', 'ＪａｖａＳｃｒｉｐｔ', 'vue3', ' Vue 3 ', '  ', 'Figma', 'figma'],
    terms,
  )
  expect(result).toMatchObject({ resumeOnly: [], unknown: ['Figma'], resumeCount: 2, sharedCount: 2 })
  expect(result.mentions.map((m) => m.label)).toEqual(['JavaScript', 'Vue', '算法'])
  expect(result.mentions[0].quotes.map((q) => [q.field, q.word])).toEqual([
    ['任职要求', 'JS'],
    ['岗位职责', 'JavaScript'],
    ['岗位职责', 'JS'],
  ])
  const other = compareJobSkills(job, ['Docker', 'JS', 'Java', '算法', '云原生'], terms)
  expect(other).toMatchObject({
    resumeOnly: ['Docker', 'Java'],
    unknown: ['云原生'],
    resumeCount: 4,
    sharedCount: 2,
  })
})

it('截取长段落时保留两侧完整的 Unicode 字符', () => {
  const job = { requirements: '🌟'.repeat(100) + 'Java' + '🔧'.repeat(100), duties: '' }
  expect(compareJobSkills(job, ['Java'], terms).mentions[0].quotes[0]).toMatchObject({
    before: '…' + '🌟'.repeat(42),
    word: 'Java',
    after: '🔧'.repeat(54) + '…',
  })
})

it('优先识别完整技能，兼容技术标点、全半角与别名', () => {
  expect(names('我用Ｊａｖａ和 Spring-Boot 开发服务，接入 MySQL。前端用 JS 和 Vue 3。')).toEqual([
    'Java',
    'Spring Boot',
    'MySQL',
    'JavaScript',
    'Vue',
  ])
  expect(names('C++、C#、.NET、C语言和 Node.js')).toEqual(['C++', 'C#', '.NET', 'C', 'Node.js'])
  expect(names('JavaScript / MySQL / SpringBoot')).toEqual(['JavaScript', 'MySQL', 'Spring Boot'])
  expect(names('Dockerfile GitLab GitHub PostgreSQL abcJava')).toEqual([])
  expect(names('VueJS 和 Vue.js，以及 JS、JavaScript。', ['Vue 3', 'js'])).toEqual([])
  expect(skillKey('Ｓｐｒｉｎｇ　Ｂｏｏｔ', terms)).toBe(skillKey('Spring-Boot', terms))
})
it('用单个加号连接技能时保留两端的词和原文位置', () => {
  const job = { requirements: '熟悉Ｊａｖａ＋Python+ SpringBoot', duties: '开发 C+++C# 工具' }
  const result = compareJobSkills(job, ['Java', 'C++'], terms)
  expect(result.mentions.map((m) => m.label)).toEqual(['Java', 'Python', 'Spring Boot', 'C++', 'C#'])
  expect(result.sharedCount).toBe(2)
  expect(result.mentions[0].quotes[0]).toMatchObject({ word: 'Ｊａｖａ', after: '＋Python+ SpringBoot' })
  expect(result.mentions[1].quotes[0]).toMatchObject({ word: 'Python', before: '熟悉Ｊａｖａ＋' })
  expect(names('用 Vue.js+JS+Node.js 开发')).toEqual(['Vue', 'JavaScript', 'Node.js'])
  expect(names('使用 C++、C# 和 Java+Python')).toEqual(['C++', 'C#', 'Java', 'Python'])
})
it('保留加号后缀的边界，避免把不完整名称、网址和邮箱拆成技能', () => {
  expect(names('C+、C++17x、C#8、Java++、C+GitLab、Java+Pythonic')).toEqual([])
  expect(names('联系 Java+Python@example.com 或打开 https://example.com/Vue+JS')).toEqual([])
  expect(names('没有使用 Java+Python')).toEqual([])
})
it('市场术语、协议名和决策用语不产生 Go 技能，也不吞掉同句的编程经历', () => {
  const text = 'Go-to-Market、GO / NO-GO、Go-live 和 Go-Back-N'
  expect(names(text)).toEqual([])
  expect(names('负责 Go / No-Go 评审并使用 Go 和 Python 编写程序')).toEqual(['Go', 'Python'])
  const job = { duties: text, requirements: '支持 Go-Back-N，熟悉 Golang' }
  const result = compareJobSkills(job, ['Go'], terms)
  expect(result.sharedCount).toBe(1)
  expect(result.mentions[0].quotes).toEqual([
    { field: '任职要求', before: '支持 Go-Back-N，熟悉 ', word: 'Golang', after: '' },
  ])
})

it('只排除与 C 语言无关的片段，保留同句的真实技术词', () => {
  const nonSkills = [
    'C 端业务和 B/C端产品，持有 C 照或Ｃ类驾驶证，具备 C 类驾照',
    '安全员 C 证，地铁 C 口，C档补贴，CCF-A/B/C 类论文',
    'Objective-C、Type-C、USB-C 接口、35°C 和 C形臂',
    'Obj-C、Object-C、Objective-C++、C-level、C - NCAP、C-IASI、CCF-C',
    'C-V2X、C-Phy、C-Eval、DVB-C、C类缺陷、ASIL-C',
  ].join('。')
  expect(names(nonSkills)).toEqual([])
  expect(compareJobSkills({ duties: nonSkills, requirements: '' }, [], terms).mentions).toEqual([])
  expect(names('用 C/C++ 为 C端用户编写 C# 模块')).toEqual(['C', 'C++', 'C#'])
  expect(names('Objective-C 与 C 语言、C模型、C类库')).toEqual(['C'])
  expect(names('C-Model 和 MISRA-C，使用 go-zero 或 Go-Micro')).toEqual(['C', 'Go'])
  const job = { duties: '设计Ｃ端产品，使用Ｃ语言', requirements: '' }
  expect(compareJobSkills(job, [], terms).mentions[0].quotes[0]).toMatchObject({
    before: '设计Ｃ端产品，使用',
    word: 'Ｃ',
    after: '语言',
  })
})

it('仅将明确的标准版本并入 C++ 或 Vue，保留版本边界及相邻技能', () => {
  expect(names('C++11/14/17，Vue2.0，C++17+C#')).toEqual(['C++', 'Vue', 'C#'])
  expect(names('C++17，Vue2 和 Vue3.5', ['C++', 'Vue'])).toEqual([])
  expect(names('C++123、C++17abc、Vue20、Vue2x、demo.Vue2、Vue2.test')).toEqual([])
  expect(skillKey('C++17', terms)).toBe('c++')
  expect(skillKey('Vue2.0', terms)).toBe('vue')
  const result = compareJobSkills({ duties: '支持 Ｃ＋＋１１、Vue3.5', requirements: '' }, [], terms)
  expect(result.mentions.map((m) => m.quotes[0].word)).toEqual(['Ｃ＋＋１１', 'Vue3.5'])
})

it('版本号映射到基础语言，引用保留原始版本号、全角标点和位置', () => {
  const duties = '⭐支持 Go-To-Market，使用Ｊａｖａ８＋和Ｐｙｔｈｏｎ３开发'
  const job = { duties, requirements: '掌握 Python3.12、Java17+、JavaScript' }
  const result = compareJobSkills(job, ['java8+', 'Python3'], terms)
  expect(result.mentions.map((m) => [m.label, m.listed])).toEqual([
    ['Python', true],
    ['Java', true],
    ['JavaScript', false],
  ])
  expect(result.mentions[0].quotes.map((q) => q.word)).toEqual(['Python3.12', 'Ｐｙｔｈｏｎ３'])
  expect(result.mentions[1].quotes[1]).toEqual({
    field: '岗位职责',
    before: '⭐支持 Go-To-Market，使用',
    word: 'Ｊａｖａ８＋',
    after: '和Ｐｙｔｈｏｎ３开发',
  })
  expect(result.sharedCount).toBe(2)
  expect(names('使用 Python3 和 Java8+ 开发', ['Java', 'Python'])).toEqual([])
  expect(names('Java8+Python3、Java8+、Python3.11')).toEqual(['Java', 'Python'])
  expect(skillKey('Ｐｙｔｈｏｎ３', terms)).toBe('python')
  expect(skillKey('Java8+', terms)).toBe('java')
})

it('保留词界、否定、链接、邮箱和词典限制', () => {
  expect(names('MyJava8+、Python300、Python3D、demo.Python3、Java8++、Python3.py')).toEqual([])
  expect(
    names('尚未使用 Java8+、Python3。联系 Java8+@example.org、https://example.org/Python3'),
  ).toEqual([])
  expect(names('JavaScript 和 MySQL、C++、C#')).toEqual(['JavaScript', 'MySQL', 'C++', 'C#'])
  expect(suggestSkills('Java8+ 和 Python3', [], [{ label: 'Go', aliases: [] }])).toEqual([])
})
it('排除常见否定、计划、他人经历、文件名和网址', () => {
  expect(names('尚未使用 Docker、Java，也没有学过 Redis。计划学习 Vue 3；队友负责 MySQL。')).toEqual([])
  expect(names('不熟悉 Go，使用 Java 搭建服务，未接触过 Docker。')).toEqual(['Java'])
  expect(names('No experience with Java or JS. Used Python for 自动化测试.')).toEqual([
    'Python',
    '自动化测试',
  ])
  expect(
    names('文件 main.js、demo.py 和 C:\\code，网址 https://example.org/Java，联系 python@example.org'),
  ).toEqual([])
  expect(names('I go to class to learn less.')).toEqual([])
  expect(names('参与推荐算法，基于 Redis 实现缓存。')).toEqual(['算法', 'Redis'])
})
it('返回有出处的短片段，同一技能只提示一次，缺词表时允许手工录入', () => {
  const result = suggestSkills('优化'.repeat(70) + 'JS渲染逻辑，使用 JavaScript 开发组件。', [], terms)
  expect(result).toHaveLength(1)
  expect(result[0]?.evidence).toContain('JS渲染逻辑')
  expect(result[0]?.evidence.length).toBeLessThan(80)
  expect(suggestSkills('使用 Docker', [])).toEqual([])
  expect(suggestSkills('', [], terms)).toEqual([])
  expect(skillKey('My Tool')).toBe('mytool')
})
it('本地预览与勾选不发送请求，点击加入才改动标签', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const w = mount(SkillSuggestions, {
    props: { modelValue: ['Vue 3'], text: '用 Vue.js 展示，Java 访问 MySQL；没用过 Docker。' },
  })
  expect(w.findAll('input[type=checkbox]')).toHaveLength(2)
  expect(w.text()).toContain('Java 访问 MySQL')
  await w.get('[aria-label="确认技能 Java"]').setValue(true)
  expect(w.emitted('update:modelValue')).toBeUndefined()
  await w.get('button').trigger('click')
  expect(w.emitted('update:modelValue')).toEqual([[['Vue 3', 'Java']]])
  await w.setProps({ modelValue: ['Vue 3', 'Java'] })
  expect(w.get('[role=status]').text()).toContain('已加入标签 Java')
  expect(w.find('[aria-label="确认技能 Java"]').exists()).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
})
it('切换文本清空上次勾选，技能最多 30 项', async () => {
  const tags = Array.from({ length: 29 }, (_, i) => 'skill' + i)
  const w = mount(SkillSuggestions, { props: { modelValue: tags, text: 'Vue3 + MySQL' } })
  await w.get('[aria-label="确认技能 Vue"]').setValue(true)
  expect(w.get('[aria-label="确认技能 MySQL"]').attributes('disabled')).toBeDefined()
  await w.setProps({ text: 'Java + Vue' })
  expect(w.get('button').attributes('disabled')).toBeDefined()
  await w.setProps({ modelValue: [...tags, 'Go'] })
  expect(w.get('[aria-label="确认技能 Java"]').attributes('disabled')).toBeDefined()
  expect(w.emitted('update:modelValue')).toBeUndefined()
})
it('手工标签使用同一个词表去除同义标签', async () => {
  const w = mount(SkillField, { props: { modelValue: ['JS'] } })
  const input = w.get('input')
  await input.setValue('JavaScript，Java，ＪＡＶＡ，Vue 3、Vue.js')
  await input.trigger('blur')
  expect(w.emitted('update:modelValue')).toEqual([[['JS', 'Java', 'Vue 3']]])
})
