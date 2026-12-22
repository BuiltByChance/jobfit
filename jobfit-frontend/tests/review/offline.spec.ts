import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const cwd = resolve(process.cwd(), '../jobfit-retrieval')
const python = process.env.JOBFIT_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
function command(command: 'review' | 'evaluate' | 'replay' | 'supplement', ...args: string[]) {
  // Always use the repository's synthetic records, even when a private index exists.
  execFileSync(
    python,
    [
      '-X',
      'utf8',
      '-m',
      'jobfit_ir',
      command,
      ...(args.includes('--features') ? [] : ['--file', 'examples/jobs.jsonl']),
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    },
  )
}
async function openReview(page: Page, info: TestInfo, depth = 2) {
  const input = info.outputPath('example-topics.json')
  writeFileSync(
    input,
    JSON.stringify([
      { name: '前端示例', query: 'Vue TypeScript 前端', intent: '网页交互' },
      { name: '后端示例', query: 'Java 后端 Spring Boot', intent: '接口开发' },
    ]),
  )
  const file = info.outputPath('虚构候选 ' + depth + '.html')
  command('review', '--topics', input, '--depth', String(depth), '--seed', '53', '--out', file)
  await page.goto(pathToFileURL(file).href)
  await expect(page.locator('#tag')).toContainText('虚构样本')
  const total = Number((await page.locator('#count').innerText()).match(/\/ (\d+)/)?.[1])
  expect(total).toBeGreaterThanOrEqual(depth * 2)
  expect(total).toBeLessThanOrEqual(depth * 4)
  return total
}
async function save(page: Page, info: TestInfo, draft: boolean, extra = false) {
  const download = page.waitForEvent('download')
  await page.locator(draft ? '#save' : '#finish').click()
  const item = await download
  const base = draft ? 'jobfit-draft' : 'jobfit-grades'
  expect(item.suggestedFilename()).toBe(base + (extra ? '-extra.json' : '.json'))
  const file = info.outputPath('synthetic-' + item.suggestedFilename())
  await item.saveAs(file)
  return file
}
async function checkWidth(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1)
}

test('离线打分和恢复草稿后，由 Python 校验完整导出并生成对照页', async ({ page }, info) => {
  const requests: string[] = []
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url())
  })
  const total = await openReview(page, info)
  await expect(page.locator('#finish')).toBeDisabled()
  await expect(page.locator('body')).not.toContainText(/BM25|TF-IDF/)
  await page.keyboard.press('1')
  await expect(page.locator('#result')).toHaveText('部分相关')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#result')).toHaveText('尚未判断')
  const draft = await save(page, info, true)
  const raw = readFileSync(draft, 'utf8')
  expect(raw).not.toMatch(/requirements|duties|company|family|rank|score/)
  expect(JSON.parse(raw)).toMatchObject({ state: 'draft', schema: 'jobfit-pool-v1' })
  await page.reload()
  await expect(page.locator('#count')).toHaveText('0 / ' + total + ' 已评')
  await page.locator('#file').setInputFiles(draft)
  await expect(page.locator('#count')).toHaveText('1 / ' + total + ' 已评')
  await expect(page.locator('#position')).toContainText('候选 2 /')
  for (let i = 1; i < total; i++) {
    await page
      .locator('.ratings button')
      .nth((i + 1) % 3)
      .click()
    if (i + 1 < total) await page.locator('#todo').click()
  }
  await expect(page.locator('#todo')).toBeDisabled()
  await expect(page.locator('#finish')).toBeEnabled()
  await page.locator('#clear').click()
  await expect(page.locator('#finish')).toBeDisabled()
  await page.keyboard.press('2')
  const complete = await save(page, info, false)
  const results = info.outputPath('结果.json')
  const html = info.outputPath('结果.html')
  command(
    'evaluate',
    '--topics',
    complete,
    '--k',
    '2',
    '--family-audit',
    '--json',
    results,
    '--html',
    html,
  )
  const scores = JSON.parse(readFileSync(results, 'utf8'))
  expect(scores).toMatchObject({
    mode: 'pool',
    sample: true,
    assessed: total,
    k: 2,
    strict: { minimum_grade: 2 },
  })
  await page.goto(pathToFileURL(html).href)
  await expect(page.locator('#audit')).toBeVisible()
  await expect(page.locator('#threshold')).toBeVisible()
  await expect(page.locator('#pool-change')).toBeHidden()
  const detail = page.locator('#rows details').first()
  await detail.locator('summary').click()
  await expect(detail).toContainText('理想排序')
  await page.locator('#stats button').first().click()
  await expect(detail.locator('.detail')).toBeVisible()
  await expect(detail).toContainText('仅 2 分')
  expect(requests).toEqual([])
})

test('只用数值文件复算，在窄屏查看逐词贡献并保持当前名次', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 780 })
  const total = await openReview(page, info)
  for (let i = 0; i < total; i++) {
    await page.keyboard.press(String(i % 3))
    if (i + 1 < total) await page.locator('#next').click()
  }
  const answers = await save(page, info, false)
  const features = info.outputPath('synthetic-features.json')
  const html = info.outputPath('复算.html')
  const scores = info.outputPath('结果.json')
  command('replay', '--topics', answers, '--k', '2', '--body-audit', '--save-features', features)
  command('replay', '--features', features, '--k', '2', '--html', html, '--json', scores)
  const report = JSON.parse(readFileSync(scores, 'utf8'))
  const hit = report.topics[0].bm25f.hits[1]
  await page.goto(pathToFileURL(html).href)
  await expect(page.locator('#mode')).toContainText('虚构样本')
  await expect(page.locator('#feature code')).toHaveText(report.feature_sha256)
  await expect(page.locator('#body-counts tr')).toHaveCount(2)
  await expect(page.locator('#body-scope')).toContainText('每组排名前 2')
  const detail = page.locator('#rows details').first()
  await detail.locator('summary').click()
  const button = detail.locator('[data-key="bm25f1"]')
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(detail.locator('.explain')).toContainText('第 ' + hit.doc + ' 行')
  await expect(detail.locator('.explain')).toContainText(hit.score.toFixed(6))
  await expect(detail.locator('.term')).toHaveCount(hit.evidence.length)
  await page.locator('#stats button').last().click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await expect(detail.locator('.explain')).toContainText(hit.evidence[0].token)
  await checkWidth(page)
})

test('单独补评新增候选，复算三种排序并切换差值基准', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const primary = info.outputPath('虚构复核.html')
  const supplement = info.outputPath('新增候选.html')
  const result = info.outputPath('三种排序.html')
  command('review', '--seed', '39', '--out', primary)
  await page.goto(pathToFileURL(primary).href)
  const total = Number((await page.locator('#count').innerText()).match(/\/ (\d+)/)?.[1])
  for (let i = 0; i < total; i++) {
    await page.keyboard.press('1')
    if (i + 1 < total) await page.keyboard.press('ArrowRight')
  }
  const original = await save(page, info, false)
  command('supplement', '--topics', original, '--out', supplement)
  await page.goto(pathToFileURL(supplement).href)
  await expect(page.locator('h1')).toHaveText('补充复核 · 2 项')
  await expect(page.locator('body')).not.toContainText(/BM25|TF-IDF/)
  await page.locator('#file').setInputFiles(original)
  await expect(page.locator('#status')).toContainText('当前进度已保留')
  await page.keyboard.press('2')
  const draft = await save(page, info, true, true)
  await page.reload()
  await page.locator('#file').setInputFiles(draft)
  await expect(page.locator('#count')).toHaveText('1 / 2 已评')
  await page.keyboard.press('0')
  const extra = await save(page, info, false, true)
  expect(JSON.parse(readFileSync(extra, 'utf8')).schema).toBe('jobfit-supplement-v1')
  command('replay', '--topics', original, '--supplement', extra, '--body-audit', '--html', result)
  await page.goto(pathToFileURL(result).href)
  await expect(page.locator('#caveat')).toContainText('沿用原有 ' + total + ' 项判断，新增 2 项')
  await expect(page.locator('#criteria table').first().locator('tbody tr')).toHaveCount(3)
  await expect(page.locator('#body-counts tr')).toHaveCount(3)
  const topic = page.locator('#rows details').first()
  await topic.locator('summary').click()
  await topic.locator('[data-key="bm251"]').click()
  await expect(topic.locator('.explain')).toContainText('BM25 第 2 名')
  await page.locator('#basis').selectOption('bm25,bm25f')
  await expect(page.locator('#difference')).toContainText('BM25F 减去 BM25')
  await expect(topic.locator('[data-key="bm251"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(topic.locator('.ranking')).toHaveCount(4)
  await expect(page.locator('#pool-summary')).toContainText('1 个主题的理想增益发生变化')
  await expect(page.locator('#pool-means strong')).toHaveCount(2)
  await expect(page.locator('#new-rows button')).toHaveCount(2)
  const jump = page.locator('#new-rows button').filter({ hasText: '· 2 分' })
  const rank = (await jump.innerText()).match(/第 (\d+) 名 · 第 (\d+) 行/)
  await jump.click()
  const detail = page.locator('#rows details[open]').filter({ hasText: '本轮补评' })
  await expect(detail.locator('.explain strong')).toContainText('BM25 ' + rank![0])
  await expect(detail.locator('.chip[aria-pressed="true"]')).toBeFocused()
  await expect(detail.locator('.detail > .change-note')).toContainText('理想等级')
  await page.locator('#stats button').first().click()
  await expect(detail.locator('.explain strong')).toContainText('BM25 ' + rank![0])
  await checkWidth(page)
  const top = info.outputPath('只看第一名.html')
  command('replay', '--topics', original, '--supplement', extra, '--k', '1', '--html', top)
  await page.goto(pathToFileURL(top).href)
  await expect(page.locator('#new-rows > *')).toHaveCount(2)
  await expect(page.locator('#new-rows span').first()).toBeVisible()
  await expect(page.locator('#new-help')).toContainText('前 1 名以外')
  await checkWidth(page)
})

test('不同深度的草稿不可串用，取消导入保留未保存的判断', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await openReview(page, info, 1)
  await page.locator('.ratings button').first().click()
  const initial = await save(page, info, true)
  await checkWidth(page)
  const total = await openReview(page, info)
  await page.locator('.ratings button').last().click()
  await page.locator('#file').setInputFiles(initial)
  await expect(page.locator('#status')).toContainText('当前进度已保留')
  await expect(page.locator('#result')).toHaveText('高度相关')
  const compatible = await save(page, info, true)
  await page.locator('#next').click()
  await page.locator('.ratings button').first().click()
  const [message] = await Promise.all([
    page.waitForEvent('dialog').then(async (dialog) => {
      await dialog.dismiss()
      return dialog.message()
    }),
    page.locator('#file').setInputFiles(compatible),
  ])
  expect(message).toContain('未保存的判断')
  await expect(page.locator('#result')).toHaveText('不相关')
  await expect(page.locator('#count')).toHaveText('2 / ' + total + ' 已评')
  await checkWidth(page)
  await Promise.all([
    page.waitForEvent('dialog').then((dialog) => dialog.accept()),
    page.locator('#file').setInputFiles(compatible),
  ])
  await expect(page.locator('#count')).toHaveText('1 / ' + total + ' 已评')
  await expect(page.locator('#result')).toHaveText('尚未判断')
})

test('相同岗位重复打分的文件无法覆盖已有进度', async ({ page }, info) => {
  await openReview(page, info)
  await page.keyboard.press('2')
  const draft = await save(page, info, true)
  const raw = readFileSync(draft, 'utf8')
  const [key] = Object.keys(JSON.parse(raw).topics[0].grades)
  const field = JSON.stringify(key) + ':'
  const escaped = '"\\u' + key.charCodeAt(0).toString(16).padStart(4, '0') + field.slice(2)
  const duplicate = raw.replace(field, field + '1,' + escaped)
  expect(JSON.parse(duplicate)).toEqual(JSON.parse(raw))
  const file = info.outputPath('synthetic-duplicate.json')
  writeFileSync(file, duplicate)
  await page.keyboard.press('0')
  await page.locator('#file').setInputFiles(file)
  await expect(page.locator('#status')).toContainText('重复字段')
  await expect(page.locator('#result')).toHaveText('不相关')
  // Punctuation inside JSON strings must not be counted as field separators.
  const progress = JSON.parse(raw)
  progress.note = '示例 "A:B" \\ : https://example.org'
  writeFileSync(file, JSON.stringify(progress))
  page.once('dialog', (dialog) => dialog.accept())
  await page.locator('#file').setInputFiles(file)
  await expect(page.locator('#status')).toContainText('已恢复进度')
  await expect(page.locator('#result')).toHaveText('尚未判断')
  await page.locator('#back').click()
  await expect(page.locator('#result')).toHaveText('高度相关')
})

test('单条查询结果与零分有区别，职类代理不显示人工等级对照', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const html = info.outputPath('示范.html')
  command('evaluate', '--k', '5', '--html', html)
  await page.goto(pathToFileURL(html).href)
  const short = page.locator('#rows details').filter({ hasText: '移动应用' })
  await short.locator('summary').click()
  await expect(short.locator('.detail')).toContainText('短横线')
  await expect(short.locator('.ranking').first().locator('.vacant')).toHaveCount(4)
  await checkWidth(page)
  const proxy = info.outputPath('职类代理.html')
  command('evaluate', '--k', '5', '--proxy', '--topics', 'examples/body-queries.json', '--html', proxy)
  await page.goto(pathToFileURL(proxy).href)
  await expect(page.locator('#mode')).toContainText('职类代理')
  await expect(page.locator('#threshold')).toBeHidden()
  await expect(page.locator('#pool-change')).toBeHidden()
  await expect(page.locator('#audit')).toBeHidden()
  await checkWidth(page)
})
