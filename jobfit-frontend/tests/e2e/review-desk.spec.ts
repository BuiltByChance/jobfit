import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const cv = '我用 Java 开发预约接口。'
const jd = '使用 Java 开发预约接口。'

async function register(page: Page) {
  await button(page, '立即注册').click()
  await page.getByLabel('账号', { exact: true }).fill('review_' + randomUUID().slice(0, 8))
  await page.getByLabel('昵称', { exact: true }).fill('对照测试')
  await page.locator('[autocomplete=new-password]').fill(randomUUID())
  await button(page, '注册并登录').click()
  await expect(page.locator('.nickname')).toHaveText('对照测试')
}

test('不选站内岗位也能从文件核对，登录前后都不自动发送材料', async ({ page }) => {
  const writes: string[] = []
  page.on('request', (req) => {
    if (req.method() !== 'GET') writes.push(new URL(req.url()).pathname)
  })
  await page.goto('/')
  await page.getByRole('link', { name: 'AI 对照' }).click()
  const file = page.getByLabel('读取整份简历')
  const box = page.locator('#analysis-cv')
  await expect(box).toHaveValue('')
  await expect(page.locator('#analysis-job')).toHaveValue('')
  await file.setInputFiles({
    name: 'local.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(cv + '\nqa-review@example.invalid'),
  })
  await expect(box).toHaveValue(/邮箱已隐藏/)
  await expect(box).not.toHaveValue(/qa-review/)
  await page.locator('#analysis-job').fill(jd + '\n有 Redis 经验优先。')
  await button(page, '本地对照').click()
  await expect(page.locator('.review-summary')).toContainText('共 2 项')
  await expect(page.locator('.review-item')).toContainText('我用 Java 开发预约接口')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(writes).toEqual([])
  await page.locator('.analysis-notice button').click()
  await register(page)
  await expect(page.locator('.analysis-notice')).toContainText('未开通')
  await expect(box).toHaveValue(/我用 Java 开发预约接口/)
  await expect(button(page, '确认发送并分析')).toHaveCount(0)
  for (const width of [1366, 1024, 850, 741, 520, 390, 320]) {
    await page.setViewportSize({ width, height: 840 })
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1)
  }
  await page.reload()
  await expect(box).toHaveValue('')
  await expect(page.locator('#analysis-job')).toHaveValue('')
  expect(writes).toEqual(['/api/auth/register', '/api/auth/login'])
  expect(
    await page.evaluate(() =>
      [localStorage, sessionStorage].some((s) => Object.values(s).some((v) => v.includes('预约接口'))),
    ),
  ).toBe(false)
})
