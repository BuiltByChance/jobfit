import { test, expect } from '@playwright/test'
import type { CatalogInfo, LabInfo } from '../../src/lab'

const web = 'http://127.0.0.1:18083'
const lab = 'http://127.0.0.1:18766'

test('更新明细在窄屏和桌面均可翻页，切换批次后拒绝旧版明细', async ({ page }) => {
  // Keep the packaged replay synthetic and independent of any private index.
  const batch: CatalogInfo = {
    source: '虚构来源',
    generation: 'example',
    id: 'example-2',
    token: '2:example-2:2026-12-21',
    action: 'publish',
    revision: 2,
    days: 7,
    asOf: '2026-12-21',
    at: '2026-12-21T04:00:00Z',
    latest: '2026-12-20',
    unknownDeadline: 2,
    expired: 0,
    stale: false,
    refreshFailed: false,
    canInspect: true,
    changeFilters: ['added', 'updated'],
    summary: {
      before: 23,
      total: 19,
      added: 2,
      removed: 6,
      same: 16,
      observed: 0,
      updated: 1,
      fields: { title: 1 },
      reasons: { 最近采集中缺席: 6 },
    },
  }
  const meta: LabInfo = {
    version: 1,
    total: 19,
    pageSize: 8,
    sample: false,
    interns: 3,
    cities: ['广州'],
    degrees: [],
    latest: batch.latest,
    catalog: batch,
  }
  const calls: string[] = []
  await page.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === web) return route.continue()
    if (url.origin !== lab) return route.abort()
    const headers = { 'Access-Control-Allow-Origin': web }
    if (url.pathname === '/meta') return route.fulfill({ headers, json: meta })
    const params = req.postDataJSON()
    if (params.snapshot !== batch.token) return route.fulfill({ headers, status: 409 })
    if (url.pathname === '/search') {
      calls.push(params.snapshot)
      return route.fulfill({
        headers,
        json: { ...params, terms: [], unknown: [], candidates: meta.total, matches: 0, hits: [] },
      })
    }
    if (url.pathname !== '/changes' || params.state !== 'removed') return route.abort()
    const items = Array.from({ length: params.page === 1 ? 5 : 1 }, (_, i) => {
      const id = String((params.page - 1) * 5 + i + 1)
      return {
        id,
        company: '示例单位',
        title: '示例岗位 ' + id,
        kind: '校招',
        cities: ['广州'],
        url: 'https://example.org/' + id,
        changes: [],
        deadline: '',
        seen: '',
        reason: '最近采集中缺席',
      }
    })
    await route.fulfill({
      headers,
      json: { state: 'removed', page: params.page, pageSize: 5, total: 6, items },
    })
  })

  await page.goto('/#/lab')
  await page.getByRole('button', { name: /更新记录/ }).click()
  await page.getByRole('button', { name: '退出岗位' }).click()
  const details = page.getByRole('region', { name: '退出岗位明细' })
  await expect(details.getByRole('listitem')).toHaveCount(5)
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 840 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    // A global numeric-page rule used to squeeze the labels into 33 px squares.
    for (const label of ['明细上一页', '明细下一页']) {
      const button = details.getByRole('button', { name: label })
      expect(
        await button.evaluate((node) => {
          const range = document.createRange()
          range.selectNodeContents(node)
          const bounds = node.getBoundingClientRect()
          const content = range.getBoundingClientRect()
          return (
            content.height <= parseFloat(getComputedStyle(node).lineHeight) + 4 &&
            content.top >= bounds.top &&
            content.bottom <= bounds.bottom
          )
        }),
      ).toBe(true)
    }
  }
  await details.getByRole('button', { name: '明细下一页' }).click()
  await expect(details.getByRole('listitem')).toHaveCount(1)
  await expect(details).toContainText('示例岗位 6')
  batch.revision++
  batch.id = 'example-3'
  batch.token = '3:example-3:2026-12-21'
  await details.getByRole('button', { name: '明细上一页' }).click()
  await expect(details).toContainText('刷新批次')
  await page.getByRole('button', { name: '刷新批次' }).click()
  await expect(details).toBeHidden()
  await expect(page.locator('.byline')).toContainText('第 3 版')
  await expect.poll(() => calls).toEqual(['2:example-2:2026-12-21', batch.token])
  await page.getByLabel('工作城市').selectOption('广州')
  await page.getByLabel('检索关键词').fill('Java')
  const search = () =>
    page.waitForRequest((req) => req.url() === lab + '/search' && req.method() === 'POST')
  const filtered = search()
  await page.getByRole('button', { name: '本次新增' }).click()
  expect((await filtered).postDataJSON()).toMatchObject({
    city: '广州',
    query: 'Java',
    change: 'added',
    snapshot: batch.token,
  })
  const unfiltered = search()
  await page.getByRole('button', { name: '取消批次限制' }).click()
  const params = (await unfiltered).postDataJSON()
  expect(params).toMatchObject({ city: '广州', query: 'Java', snapshot: batch.token })
  expect(params).not.toHaveProperty('change')
})
