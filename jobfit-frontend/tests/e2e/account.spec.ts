import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })

test('登录页放久或应用重启后，首次提交即可注册和登录，不重发请求', async ({ page, context }) => {
  const username = 'resume_' + randomUUID().slice(0, 8)
  const password = randomUUID()
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET') writes.push(new URL(request.url()).pathname)
  })
  await page.goto('/')
  await page.locator('.signin').click()
  await button(page, '立即注册').click()
  await field(page, '账号').fill(username)
  await field(page, '昵称').fill('测试同学')
  await page.locator('[autocomplete=new-password]').fill(password)
  // Leave the tab and form intact, but remove its association with the previous server session.
  await context.clearCookies({ name: 'JOBFIT_SESSION' })
  await button(page, '注册并登录').click()
  await expect(page.locator('.nickname')).toHaveText('测试同学')
  await page.locator('.nickname').click()
  await button(page, '退出登录').click()
  await expect(page.locator('.toast')).toContainText('已安全退出')
  await page.locator('.signin').click()
  await field(page, '账号').fill(username)
  await page.locator('[autocomplete=current-password]').fill(password)
  await context.clearCookies({ name: 'JOBFIT_SESSION' })
  await button(page, '登录').click()
  await expect(page.locator('.nickname')).toHaveText('测试同学')
  expect(writes).toEqual([
    '/api/auth/register',
    '/api/auth/login',
    '/api/auth/logout',
    '/api/auth/login',
  ])
})

test('过期的登录页先恢复访客会话，凭据错误只显示一次登录失败并收起明文', async ({ page, context }) => {
  await page.goto('/')
  await page.locator('.signin').click()
  await field(page, '账号').fill('idle_' + randomUUID().slice(0, 8))
  const input = page.locator('[autocomplete=current-password]')
  await input.fill(randomUUID())
  await button(page, '显示密码').click()
  await expect(input).toHaveAttribute('type', 'text')
  await context.clearCookies({ name: 'JOBFIT_SESSION' })
  const statuses: number[] = []
  page.on('response', (r) => {
    if (r.url().endsWith('/api/auth/login')) statuses.push(r.status())
  })
  await button(page, '登录').click()
  await expect(page.locator('.account-form [role=alert]')).toHaveText('账号或密码不正确')
  await expect(input).toHaveAttribute('type', 'password')
  expect(statuses).toEqual([401])
})

test('修改密码后本人和第二台设备都需重登，同一账号的收藏保留', async ({ page, browser, baseURL }) => {
  const username = 'pwd_' + randomUUID().slice(0, 8)
  const old = randomUUID()
  const replacement = randomUUID()
  async function signIn(tab: Page, password: string) {
    await tab.locator('.signin').click()
    await field(tab, '账号').fill(username)
    await tab.locator('[autocomplete=current-password]').fill(password)
    await button(tab, '登录').click()
    await expect(tab.locator('.nickname')).toHaveText('测试同学')
  }
  await page.goto('/')
  await page.locator('.signin').click()
  await button(page, '立即注册').click()
  await field(page, '账号').fill(username)
  await field(page, '昵称').fill('测试同学')
  await page.locator('[autocomplete=new-password]').fill(old)
  await button(page, '注册并登录').click()
  await expect(page.locator('.nickname')).toHaveText('测试同学')
  await button(page, '收藏').click()
  await expect(button(page, '已收藏')).toBeVisible()
  const other = await browser.newContext({ baseURL, ignoreHTTPSErrors: !!process.env.JOBFIT_E2E_PROXY })
  try {
    const second = await other.newPage()
    await second.goto('/')
    await signIn(second, old)
    await page.locator('.nickname').click()
    await button(page, '修改密码').click()
    const box = page.getByRole('dialog')
    for (const width of [320, 390, 720, 1366]) {
      await page.setViewportSize({ width, height: 800 })
      await expect
        .poll(() => box.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1)
    }
    await field(page, '当前密码').fill(old)
    await field(page, '新密码').fill(replacement)
    await field(page, '再次输入新密码').fill(replacement)
    await button(page, '确认修改并退出').click()
    await expect(box.getByRole('status')).toContainText('密码已修改')
    await expect(page.locator('.nickname')).toHaveCount(0)
    await second.reload()
    await expect(second.locator('.signin')).toBeEnabled()
    await button(page, '重新登录').click()
    await field(page, '账号').fill(username)
    await page.locator('[autocomplete=current-password]').fill(replacement)
    await button(page, '登录').click()
    await expect(page.locator('.nickname')).toHaveText('测试同学')
    await expect(button(page, '已收藏')).toBeVisible()
  } finally {
    await other.close()
  }
})
