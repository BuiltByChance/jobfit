import { it, expect } from 'vitest'
import { maskForAnalysis, needsMasking } from '../../src/review/privacy'

it('生成整份文本的脱敏副本，保留跨段经历、数字和技能', () => {
  const input = [
    '姓名：示例用户 | 学号：20261234567 | 联系电话：138 0013 8000',
    '虚构星洲大学 软件工程本科 · 2024.09–2026.06',
    '实习单位：虚构科技有限公司，项目名称：虚构系统A',
    '我用 Java 17 编写预约接口。Vue 3.5 和 C++17。',
    '使用 JUnit 并发测试，检查 20 次请求，只得到 1 条记录。',
    '地址 https://cv.invalid/profile?id=xx | demo@example.invalid',
  ].join('\n')
  const result = maskForAnalysis(input)
  expect(result).not.toMatch(/示例用户|138|202612|虚构|demo|example|invalid|profile/)
  expect(result).toContain('软件工程本科')
  expect(result).toContain('我用 Java 17 编写预约接口。Vue 3.5 和 C++17。')
  expect(result).toContain('检查 20 次请求，只得到 1 条记录。')
  expect(result.split('\n')).toHaveLength(6)
  expect(input).toContain('138 0013')
  expect(needsMasking(result)).toBe(false)
})

it.each([
  ['微信号：only_demo_92，Java', 'only_demo'],
  ['手机 +86 １３８－００１３－８０００', '8000'],
  ['（０２０） １２３４ ５６７８', '5678'],
  ['演示用 1\u200b3800138000', '8000'],
  ['电邮 sample (at) example.invalid', 'sample'],
  ['姓名 : 示例同学 | 目标岗位 Java', '示例同学'],
  ['青示例 | 女 | 求职意向', '青示例'],
  ['张三\n项目经历\n使用 Java', '张三'],
  ['GitHub.com/demo/hidden-id。使用 JS', 'hidden-id'],
  ['demo＠abc．invalid', 'demo'],
  ['学生证号 0123456789987', '12345'],
  ['token=QA-secret-value', 'secret-value'],
  ['联系 hr [at] example[dot]invalid', 'example'],
  ['公司名称：示例企业｜本科', '示例企业'],
  ['个人主页：www.example.invalid/qq', 'invalid'],
  ['+1 (202) 555-0100', '0100'],
  ['地址：广东省某区测试路1号', '测试路'],
])('尝试遮盖常见联系方式等 %s', (input, marker) => {
  expect(needsMasking(input)).toBe(true)
  const copy = maskForAnalysis(input)
  expect(copy).not.toContain(marker)
  expect(needsMasking(copy)).toBe(false)
})

it('保留项目里的时间和缩写，单独拦截无法识别的邮箱残片', () => {
  const text = '项目经历\n2025.03-2026.02  用 Java、Node.js、C# 和 PostgreSQL 维护 API，P95 下降 12%。'
  expect(maskForAnalysis(text)).toBe(text)
  expect(needsMasking('@未识别')).toBe(true)
  expect(needsMasking('姓名：演示用户，联系方式：demo@x.invalid')).toBe(true)
  expect(needsMasking('完成手机号校验并接入微信小程序，写了单元测试。')).toBe(false)
})
