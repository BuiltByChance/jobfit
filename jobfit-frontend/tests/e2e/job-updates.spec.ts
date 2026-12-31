import { expect, test } from '@playwright/test'
import type { Options, Results } from '../../src/types'

test('手机在岗位和其他页面间往返，连续两次更新先保留详情再提示移出，原文可查', async ({ page }) => {
  // Reuse the local fixtures for display only. No real job data or remote services.
  let batch = 1
  const id = 2 ** 52 + 8
  const link = 'https://example.org/job/8'
  const details: number[] = []
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET') writes.push(request.method())
  })
  const example: Results = await (await page.request.get('/api/jobs?source=sample&size=6')).json()
  const entry = (n: number) => ({
    ...example.items[0],
    job: {
      ...example.items[0].job,
      id: 2 ** 52 + n,
      board: true,
      sample: false,
      city: batch < 3 ? '广州' : '深圳',
      category: batch === 1 ? '后端开发' : '软件开发',
      jobType: '实习',
      title: '岗位 ' + n + ' · 第 ' + batch + ' 批',
      sourceUrl: 'https://example.org/job/' + n,
    },
  })
  await page.route('**/api/jobs/options', async (route) => {
    const res = await route.fetch()
    const json: Options = await res.json()
    json.bySource.board = {
      cities: [entry(1).job.city],
      categories: [entry(1).job.category],
    }
    json.board = {
      batch: String(batch),
      count: 8,
      tagged: 8,
      interns: 8,
      expired: 0,
      latest: '2026-12-24',
      asOf: '2026-12-24',
    }
    json.boardUpdate = { state: 'activated', lastSuccess: null, nextCheck: null }
    await route.fulfill({ response: res, json })
  })
  await page.route(/\/api\/jobs\?/, (route) => {
    const params = new URL(route.request().url()).searchParams
    if (params.get('saved') === 'true') return route.continue()
    const p = Number(params.get('page'))
    const indices = p === 1 ? [1, 2, 3, 4, 5, 6] : [7, batch === 1 ? 8 : 9]
    return route.fulfill({
      json: { ...example, total: 8, page: p, boardBatch: String(batch), items: indices.map(entry) },
    })
  })
  await page.route('**/api/jobs/' + id + '/match?*', (route) => {
    details.push(batch)
    return batch === 2
      ? route.fulfill({ json: entry(8) })
      : route.fulfill({ status: 404, json: { message: '岗位不存在或已下架' } })
  })
  await page.setViewportSize({ width: 320, height: 780 })
  await page.clock.install()
  await page.goto('/')
  const search = page.getByRole('searchbox')
  const jobs = page.getByRole('link', { name: '岗位发现', exact: true })
  const review = page.getByRole('link', { name: 'AI 对照', exact: true })
  await search.fill('Java Redis')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  await page.getByLabel('招聘类型').selectOption('实习')
  const city = page.getByLabel('城市', { exact: true })
  const category = page.getByLabel('岗位方向')
  await city.selectOption('广州')
  await category.selectOption('后端开发')
  await page.getByRole('button', { name: '第 2 页' }).click()
  await page.locator('.job-card').filter({ hasText: '岗位 8' }).click()
  const heading = page.locator('#job-detail h2')
  await review.click()
  await expect(page.locator('#analysis-cv')).toHaveValue('')
  await jobs.click()
  await expect(search).toHaveValue('Java Redis')
  await expect(page.getByLabel('招聘类型')).toHaveValue('实习')
  await expect(city).toHaveValue('广州')
  await expect(category).toHaveValue('后端开发')
  await expect(heading).toHaveText('岗位 8 · 第 1 批')
  await expect(heading).toBeVisible()
  expect(page.url()).not.toContain('Redis')
  expect(
    await page.evaluate(() =>
      [localStorage, sessionStorage].some((storage) =>
        Object.values(storage).some((value) => value.includes('Java Redis')),
      ),
    ),
  ).toBe(false)
  const refresh = page.getByRole('button', { name: '有新批次，刷新岗位' })
  for (const next of [2, 3]) {
    batch = next
    await page.clock.fastForward(61000)
    await expect(refresh).toBeVisible()
    await expect(heading).toHaveText('岗位 8 · 第 ' + (batch - 1) + ' 批')
    await refresh.click()
    await expect(refresh).toHaveCount(0)
    await expect(category).toHaveValue('')
    await expect(city).toHaveValue(batch === 2 ? '广州' : '')
    await expect(page.getByLabel('招聘类型')).toHaveValue('实习')
    await expect(page.locator('.toast')).toContainText(batch === 2 ? '后端开发' : '广州')
    if (batch === 2) {
      await expect(heading).toHaveText('岗位 8 · 第 2 批')
      await expect(page.locator('.focus-note')).toBeVisible()
    }
  }
  await expect(heading).toHaveCount(0)
  const notice = page.locator('.source-notice[role=status]')
  await expect(notice).toContainText('岗位 8 · 第 2 批')
  await expect(notice.getByRole('link')).toHaveAttribute('href', link)
  await expect(page.locator('.job-card').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.locator('.job-card').nth(1).click()
  await expect(heading).toHaveText('岗位 2 · 第 3 批')
  await expect(notice).toHaveCount(0)
  expect(details).toEqual([2, 3])
  await page.getByRole('button', { name: '返回岗位列表' }).click()
  await page.getByRole('button', { name: '重置' }).click()
  await review.click()
  await expect(page.locator('#analysis-cv')).toHaveValue('')
  await jobs.click()
  await expect(search).toHaveValue('')
  await expect(page.getByLabel('招聘类型')).toHaveValue('')
  await expect(heading).not.toBeVisible()
  await search.fill('重新检索')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  await page.reload()
  await expect(search).toHaveValue('')
  expect(writes).toEqual([])
})
