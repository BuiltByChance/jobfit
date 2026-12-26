// Exercise the published sample search in a fresh browser. Never sign in or write user data.
import { chromium, expect } from '@playwright/test'

const target = new URL(process.argv[2] || 'about:blank')
if (target.protocol !== 'https:' || target.href !== target.origin + '/') {
  throw new Error(
    '请指定 JobFit 演示站的 HTTPS 首页，例如 node scripts/check-online.mjs https://example.org/',
  )
}

const browser = await chromium.launch({
  channel: process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
})
const check = expect.configure({ timeout: 15000 })

async function verify(width) {
  const context = await browser.newContext({
    viewport: { width, height: 850 },
    locale: 'zh-CN',
    serviceWorkers: 'block',
  })
  try {
    const errors = []
    await context.route('**/*', (route) => {
      const req = route.request()
      if (req.method() === 'GET' && new URL(req.url()).origin === target.origin) {
        return route.continue()
      }
      errors.push('拦截了写请求或跨站请求')
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (err) => errors.push(err.name))
    page.on('response', (res) => {
      if (res.status() >= 400) errors.push(res.status() + ' ' + new URL(res.url()).pathname)
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const detail = page.locator('#job-detail')
    const cards = page.locator('.job-card')
    const bar = page.getByRole('complementary', { name: '岗位对比列表' })
    const fits = async () => {
      await check
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width)
    }
    async function select(query, title, score) {
      await page.getByRole('searchbox').fill(query)
      await button('搜索').click()
      const card = cards.filter({ hasText: title })
      await check(card).toHaveCount(1)
      await card.click()
      await check(detail.locator('h2')).toHaveText(title)
      await check(detail.locator('.ring strong')).toHaveText(score)
      await fits()
      await button('加入对比').click()
    }

    await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await check(page.getByLabel('岗位来源', { exact: true })).toHaveValue('sample')
    await check(page.locator('.result-count')).toHaveText('24')
    await check(page.locator('.signin')).toBeVisible()
    await fits()
    await select('云帆 Java', 'Java 后端开发工程师', '90%')
    await check(bar).toContainText('1 / 3')
    await button('评分明细').click()
    await check(detail.locator('.skills .missing')).toContainText('Docker')
    await check(detail).toContainText('50 / 60')
    await button('查看规则').click()
    await check(page.getByRole('dialog')).toContainText('日薪')
    await page.keyboard.press('Escape')
    if (await button('返回岗位列表').isVisible()) await button('返回岗位列表').click()
    await select('青禾 Java', 'Java 开发实习生', '83%')
    await check(bar).toContainText('2 / 3')
    await button('查看对比').click()
    const sheet = page.getByRole('dialog', { name: '岗位对比' })
    await check(sheet.locator('.compare-heading b')).toHaveText([
      'Java 后端开发工程师',
      'Java 开发实习生',
    ])
    const row = (name) =>
      sheet.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
    await check(row('招聘类型').getByRole('cell')).toHaveText(['校招', '实习'])
    await check(row('简历未列').getByRole('cell')).toContainText(['Docker', 'MyBatis'])
    await sheet.getByLabel('隐藏相同的基本条件').check()
    await check(row('工作城市')).toHaveCount(0)
    await check(row('招聘类型')).toBeVisible()
    await fits()
    await page.keyboard.press('Escape')
    await check(sheet).toHaveCount(0)
    await check(button('查看对比')).toBeFocused()
    expect(errors).toEqual([])
    console.log(width + 'px  24 条示例 · 90% 与 83% · 评分规则 · 双岗对比 · 键盘焦点恢复')
  } finally {
    await context.close()
  }
}

try {
  for (const width of [1366, 390]) await verify(width)
} finally {
  await browser.close()
}
