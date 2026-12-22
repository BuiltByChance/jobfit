import { test, expect } from '@playwright/test'

const web = 'http://127.0.0.1:18083'
const lab = 'http://127.0.0.1:18766'

test.beforeEach(async ({ page }) => {
  // An older JAR must never send a test query to a user's running index.
  await page.route('**/*', async (route) => {
    const origin = new URL(route.request().url()).origin
    if (origin === web || origin === lab) await route.continue()
    else await route.abort()
  })
})

for (const width of [1280, 320]) {
  test('独立预览中切换同组城市并核对排名与筛选，宽度 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 })
    const requests: string[] = []
    page.on('request', (r) => requests.push(r.url()))
    await page.goto('/#/lab')
    await expect(page.locator('.preview-note')).toContainText('测试结束后')
    await expect(page.locator('.lab-intro')).toContainText('27 条虚构示例')
    await expect(page.locator('.lab-count').first()).toContainText('同组 4 条')
    await expect(page.locator('.lab-brief')).toContainText('广州')
    const checks = page.locator('.application-checks')
    await expect(checks).toHaveCount(0)
    await expect(page.locator('.lab-track')).toHaveCount(0)
    expect(requests).not.toContain(lab + '/openings')
    const pending = page.waitForRequest(lab + '/openings')
    await page.getByRole('button', { name: '查看同组 4 条岗位' }).click()
    const call = await pending
    expect((await call.allHeaders()).cookie).toBeUndefined()
    expect(call.postDataJSON()).toEqual({
      query: 'Java 后端 Spring Boot',
      title: '',
      city: '',
      degree: '',
      kind: '',
      jobId: 'example-24',
      page: 1,
      model: 'bm25f',
    })
    await expect(page.locator('.opening')).toHaveCount(4)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.locator('.opening').filter({ hasText: '深圳' }).click()
    const brief = page.locator('.lab-brief')
    await expect(brief).toContainText('深圳')
    await expect(brief).toContainText('实习')
    await expect(page.locator('.choose-group')).toBeFocused()
    await checks.locator('summary').click()
    await expect(checks.locator('.check-source')).toHaveText('岗位名称')
    await expect(checks.locator('mark')).toHaveText(['2028届', '实习 3 个月', '每周到岗 4 天'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.getByRole('button', { name: '对照这个岗位的名次' }).click()
    await expect(page.locator('.rank')).toHaveCount(3)
    await expect(page.locator('.rank.active')).toContainText('已合并')
    await page.getByRole('button', { name: '回到首条' }).click()
    await expect(brief).toContainText('广州')
    await expect(checks).toHaveCount(0)
    await expect(page.locator('.rank')).toHaveCount(0)
    await page.getByLabel('工作城市').selectOption('深圳')
    await expect(page.locator('.choose-group')).toBeDisabled()
    await page.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(brief).toContainText('深圳')
    await expect(page.locator('.choose-group')).toHaveCount(0)
    await expect(checks.locator('summary')).toContainText('每周出勤')
    await expect(checks.locator('.check-content')).toBeHidden()
    expect(requests.every((url) => [web, lab].includes(new URL(url).origin))).toBe(true)
    expect((await page.context().cookies(web)).map((c) => c.name)).toEqual(['JOBFIT_LAB_TEST_SESSION'])
  })
}

test('回放索引拒绝日常和预览页面，虚构示例保留三种排序的分项证据', async ({ page, request }) => {
  for (const origin of ['http://127.0.0.1:8080', 'http://127.0.0.1:18082']) {
    const forbidden = await request.get(lab + '/meta', { headers: { Origin: origin } })
    expect(forbidden.status()).toBe(403)
    expect(forbidden.headers()['access-control-allow-origin']).toBeUndefined()
  }
  await page.goto('/#/lab')
  for (const name of ['BM25F', 'BM25', 'TF-IDF 余弦']) {
    await page.getByRole('button', { name, exact: true }).click()
    const summary = page.locator('.lab-evidence summary')
    await expect(summary).toContainText(name + ' 得分')
    await expect(page.locator('.lab-output')).toHaveAttribute('aria-busy', 'false')
    await page.locator('.lab-evidence:not([open]) summary').click()
    await expect(page.locator('.lab-evidence tbody tr').first()).toBeVisible()
    await expect(page.locator('.lab-table')).toContainText('贡献')
    await summary.click()
  }
})

for (const width of [1280, 320]) {
  test('从同组中选出不同城市，混合站内岗位核对原句，宽度 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 })
    await page.goto('/#/lab')
    const add = page.getByRole('button', { name: '加入对比', exact: true })
    const view = page.getByRole('button', { name: '查看对比' })
    const sheet = page.getByRole('dialog', { name: '岗位对比' })
    const checks = sheet.locator('.application-checks')
    await expect(page.locator('.lab-brief')).toContainText('广州')
    await add.click()
    await page.getByRole('button', { name: '查看同组 4 条岗位' }).click()
    await page.locator('.opening').filter({ hasText: '深圳' }).click()
    await add.click()
    await expect(page.locator('.compare-bar')).toContainText('2 / 3')
    await page.locator('nav a[href="#/"]').click()
    await page.locator('.job-card').first().click()
    await add.click()
    await expect(page.locator('.compare-bar')).toContainText('3 / 3')
    const requests: string[] = []
    page.on('request', (r) => requests.push(r.url()))
    await view.click()
    const headers = sheet.locator('.compare-heading')
    await expect(headers).toHaveCount(3)
    await expect(headers.first()).toContainText('广州')
    await expect(headers.nth(1)).toContainText('深圳')
    await expect(sheet.locator('a')).toHaveCount(0)
    await expect(sheet.locator('.track-action')).toHaveCount(1)
    await sheet.getByLabel('隐藏相同的基本条件').check()
    await expect(sheet.locator('.basic th').filter({ hasText: '学历' })).toHaveCount(0)
    await expect(sheet.locator('tbody')).toContainText('索引未收录薪资')
    await checks.locator('summary').click()
    await expect(checks.locator('mark')).toHaveText(['2028届', '实习 3 个月', '每周到岗 4 天'])
    const widths = await sheet
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows.map((row) => Array.from(row.querySelectorAll('td')).map((cell) => cell.clientWidth)),
      )
    expect(widths.every((cells) => Math.max(...cells) - Math.min(...cells) <= 1)).toBe(true)
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(
      await sheet.locator('.compare-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
    await sheet.locator('.remove-choice').nth(1).click()
    await expect(sheet.locator('.remove-choice').last()).toBeFocused()
    await expect(checks).toHaveCount(0)
    await expect(headers).toHaveCount(2)
    await sheet.getByRole('button', { name: '清空对比' }).click()
    await expect(view).toHaveCount(0)
    await expect(sheet).toHaveCount(0)
    expect(requests).toEqual([])
  })
}
