import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { checkReadme, inventory } from './component-coverage.mjs'

const root = resolve('sample project')
const file = 'components/Example.vue'
const mapping = { [file]: ['example', '切换简历'] }
function fixture() {
  return {
    success: true,
    numTotalTests: 1,
    numPassedTests: 1,
    testResults: [
      {
        name: resolve(root, 'tests/unit/example.spec.ts'),
        status: 'passed',
        assertionResults: [{ status: 'passed', title: '切换简历更新分数' }],
      },
    ],
    coverageMap: {
      main: { path: resolve(root, 'src', file), s: { 0: 1 } },
      art: { path: resolve(root, 'src/components/Art.tsx'), s: { 0: 1 } },
    },
  }
}

test('没有对应断言的文件只计入分母，工具函数不计作组件', () => {
  const result = inventory(root, [file, 'components/Art.tsx', 'lib.ts'], fixture(), mapping)
  assert.equal(result.length, 2)
  assert.equal(result.filter((x) => x.counted).length, 1)
  assert.equal(result.find((x) => x.counted).title, '切换简历更新分数')
})

test('报告缺少覆盖记录或测试未全部通过时拒绝计算', () => {
  assert.throws(() => inventory(root, [file], { ...fixture(), coverageMap: null }, mapping), /V8/)
  assert.throws(() => inventory(root, [file], { ...fixture(), numPassedTests: 0 }, mapping), /完整通过/)
})

test('文件改名、用例改名或同名前缀存在歧义时给出定位信息', () => {
  assert.throws(() => inventory(root, [], fixture(), mapping), /移动的组件/)
  const report = fixture()
  const cases = report.testResults[0].assertionResults
  cases.push({ status: 'passed', title: '切换简历更新摘要' })
  assert.throws(() => inventory(root, [file], report, mapping), /唯一通过/)
  cases.length = 0
  assert.throws(() => inventory(root, [file], report, mapping), /example\.spec\.ts/)
})

test('有通过的用例但组件代码从未执行时不能计入', () => {
  const report = fixture()
  report.coverageMap.main.s[0] = 0
  assert.throws(() => inventory(root, [file], report, mapping), /没有执行证据/)
})

const rows = inventory(root, [file, 'components/Art.tsx', 'App.vue'], fixture(), mapping)
const line = '- [组件清单](docs/component-tests.md) 组件 **1/2（50.00%）**，含入口 **1/3（33.33%）**。'
const history = '[旧版](https://example.org/old/docs/component-tests.md) 1/1（100.00%）'
const menu = '[演示站](https://example.org/) · [组件清单](docs/component-tests.md)'

test('只核对当前清单里的两项比例，兼容换行和 Markdown 加粗', () => {
  checkReadme([menu, history, line].join('\r\n'), rows)
  checkReadme(line.replaceAll('**', '') + '\n' + history, rows)
})

test('发现过期的文件数、百分比和颠倒的口径，并给出两项正确数字', () => {
  for (const stale of [
    line.replace('1/2', '2/4'),
    line.replace('33.33%', '33.34%'),
    '- [组件清单](docs/component-tests.md) 组件 1/3（33.33%），含入口 1/2（50.00%）。',
  ]) {
    assert.throws(() => checkReadme(stale, rows), /1\/2（50.00%）.*1\/3（33.33%）/)
  }
})

test('缺少当前清单或有两份当前清单时不接受历史版替代', () => {
  assert.throws(() => checkReadme(menu + '\n' + history, rows), /README/)
  assert.throws(() => checkReadme(line + '\n' + line, rows), /README/)
})
