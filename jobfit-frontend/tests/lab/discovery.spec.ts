import { expect, test, type Page } from '@playwright/test'

const run = async (page: Page, text: string) => {
  const input = page.getByLabel('搜索岗位、公司或技能')
  await input.fill(text)
  await input.press('Enter')
  await expect(page.locator('.browse')).toHaveAttribute('aria-busy', 'false')
}

for (const width of [1366, 320]) {
  test(
    '岗位发现直接分字段检索，相关度与简历匹配度独立显示，宽度 ' + width,
    async ({ page, baseURL }) => {
      await page.setViewportSize({ width, height: 840 })
      const requests: string[] = []
      page.on('request', (r) => requests.push(r.url()))
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'BM25F', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect(page.locator('.result-count')).toHaveText('24')
      await expect(page.locator('.card-relevance')).toHaveCount(0)
      await run(page, '云帆 Java')
      await expect(page.locator('.result-count')).toHaveText('9')
      await expect(page.locator('.job-card')).toHaveCount(6)
      const first = page.locator('.job-card').first()
      await expect(first.locator('.card-title')).toHaveText('Java 后端开发工程师')
      await expect(first.locator('.fit-badge')).toHaveText('90% 匹配')
      await expect(first.locator('.card-relevance')).toHaveText('相关度 4.8321')
      await first.click()
      const details = page.locator('.score-details')
      await details.locator('summary').click()
      await expect(details.locator('li')).toHaveCount(2)
      await expect(details).toContainText('公司 × 1')
      await expect(details).toContainText('技能 × 1')
      await expect(details).toContainText('+2.8177')
      await expect(details).toContainText('+2.0144')
      await expect(page.locator('body')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      if (width < 920) await page.getByRole('button', { name: '返回岗位列表' }).click()
      await page.getByLabel('下一页').click()
      await expect(page.locator('.job-card')).toHaveCount(3)
      await page.getByLabel('岗位排序').selectOption('match')
      await expect(page.locator('.result-count')).toHaveText('9')
      await expect(page.locator('.card-relevance')).toHaveCount(6)
      await expect(page.getByLabel('第 1 页')).toHaveAttribute('aria-current', 'page')
      await page.getByLabel('城市', { exact: true }).selectOption('广州')
      await expect(page.locator('.result-count')).toHaveText('4')
      await page.getByRole('button', { name: '关键词全匹配' }).click()
      await expect(page.locator('.result-count')).toHaveText('1')
      await expect(page.locator('.score-details')).toHaveCount(0)
      await expect(first.locator('.fit-badge')).toHaveText('90% 匹配')
      await page.getByRole('button', { name: '重置', exact: true }).click()
      await expect(page.locator('.result-count')).toHaveText('24')
      await run(page, '云帆 Java nosuchskill')
      await expect(page.locator('.ranking-scope')).toContainText('词库未收录「nosuchskill」')
      await expect(page.locator('.result-count')).toHaveText('9')
      await run(page, 'nosuchskill')
      await expect(page.locator('.result-count')).toHaveText('0')
      await expect(page.locator('.score-details')).toHaveCount(0)
      expect(requests.every((url) => new URL(url).origin === baseURL)).toBe(true)
      expect(requests.some((url) => url.includes('retrieval=bm25f'))).toBe(true)
      expect(requests.some((url) => url.includes('/v1/bm25f'))).toBe(false)
    },
  )
}

test('从岗位发现直接进入本机索引，带入关键词与城市并保留站内查询', async ({ page }) => {
  await page.goto('/')
  await run(page, 'Java')
  await page.getByLabel('城市', { exact: true }).selectOption('广州')
  await page.getByRole('button', { name: '本机检索' }).click()
  await expect(page.locator('.lab-intro')).toContainText('27 条虚构示例')
  await expect(page.getByLabel('检索关键词')).toHaveValue('Java')
  await expect(page.getByLabel('工作城市')).toHaveValue('广州')
  await expect(page.locator('.lab-brief')).toContainText('广州')
  expect(new URL(page.url()).hash).not.toContain('/lab')
  await page.getByRole('button', { name: '返回站内岗位' }).click()
  await expect(page.getByLabel('搜索岗位、公司或技能')).toHaveValue('Java')
  await expect(page.getByLabel('城市', { exact: true })).toHaveValue('广州')
  await expect(page.locator('.card-relevance').first()).toBeVisible()
})
