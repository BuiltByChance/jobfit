import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { inventory } from './component-coverage.mjs'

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
