// Exercise a guest review on a disposable local instance. No accounts or model calls.
import { chromium, expect } from '@playwright/test'
import { join } from 'node:path'

const target = new URL(process.argv[2] || 'about:blank')
if (
  target.hostname !== '127.0.0.1' ||
  target.pathname !== '/staging/' ||
  !['http:', 'https:'].includes(target.protocol) ||
  target.username ||
  target.password ||
  target.hash ||
  target.search
)
  throw new Error('需要本机隔离环境 /staging/ 地址')
const browser = await chromium.launch({
  channel: process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
})
const failures = []
try {
  const context = await browser.newContext({
    locale: 'zh-CN',
    serviceWorkers: 'block',
    viewport: { width: 1366, height: 860 },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(11000)
  page.on('pageerror', (e) => failures.push(e.name))
  const marker = 'QA-CV-127-LOCAL'
  const contact = 'qa_private@example.invalid'
  await context.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (
      req.method() === 'GET' &&
      url.origin === target.origin &&
      url.pathname.startsWith('/staging/') &&
      !decodeURIComponent(url.search).includes(marker) &&
      !decodeURIComponent(url.search).includes(contact)
    )
      return route.continue()
    failures.push('unexpected request')
    return route.abort()
  })
  const screenshot = async (name) => {
    if (process.env.JOBFIT_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.JOBFIT_SCREENSHOTS, 'review-' + name + '.png') })
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const item = dialog.locator('.review-item')
  const open = async () => {
    await page.locator('.review-entry').click()
    await expect(dialog).toBeVisible()
  }
  const fit = async (width) => {
    await page.setViewportSize({ width, height: width < 500 ? 750 : 860 })
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1)
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width)
    await expect
      .poll(() =>
        dialog.locator('.review-nav [aria-pressed=true]').evaluate((el) => {
          const item = el.getBoundingClientRect()
          const nav = el.parentElement.getBoundingClientRect()
          return item.left >= nav.left - 1 && item.right <= nav.right + 1
        }),
      )
      .toBe(true)
  }
  await page.goto(target.href)
  await expect(page.locator('.board-notice')).toContainText('Job Radar')
  await page.getByLabel('技能信息', { exact: true }).selectOption('true')
  await expect(page.locator('.browse')).toHaveAttribute('aria-busy', 'false')
  const score = await page.locator('#job-detail .ring').getAttribute('aria-label')
  expect(score).toMatch(/^匹配度 \d+%$/)
  await open()
  await expect(dialog.locator('.review-nav button').first()).toBeVisible()
  await expect(item).toContainText('仅有标签，无法判断是否必需')
  await button('更换材料').click()
  await page.getByLabel('选择临时简历').setInputFiles({
    name: '虚构简历.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      '我用 Java 开发预约接口，补充了单元测试。团队使用了 Redis。我尚未用过 Docker。计划学习 Python。\n' +
        marker +
        ' ' +
        contact,
    ),
  })
  const cv = dialog.locator('#review-resume')
  await expect(cv).toHaveValue(/邮箱已隐藏/)
  await expect(cv).not.toHaveValue(/qa_private/)
  await dialog
    .locator('#review-posting')
    .fill('必须掌握 Java 或 Go。Redis 经验优先。使用 Docker 部署。用 Python 开发脚本。熟悉 MySQL。')
  await button('开始对照').click()
  await expect(dialog.locator('.review-summary')).toContainText('共 5 项')
  await expect(item).toContainText('有实践描述')
  await expect(item).toContainText('预约接口')
  await screenshot('wide')
  await dialog.locator('.analysis-entry').click()
  await expect(dialog.locator('.cv-analysis')).toContainText('当前为本机预览')
  await expect(dialog.locator('#analysis-cv')).toHaveValue(/预约接口/)
  await expect(dialog.locator('#analysis-cv')).not.toHaveValue(/qa_private/)
  await expect(dialog.locator('#analysis-job')).toHaveValue(/Redis 经验优先/)
  await expect(button('确认发送并分析')).toHaveCount(0)
  await screenshot('guest')
  await button('返回对照').click()
  await button('下一项').click()
  await expect(item).toContainText('团队经历')
  await button('加入修改清单').click()
  await button('下一项').click()
  await expect(item).toContainText('明确否定')
  await button('下一项').click()
  await expect(item).toContainText('学习或计划')
  await button('下一项').click()
  await expect(item).toContainText('未提及')
  await expect(item).not.toContainText('已填技能标签')
  for (const width of [1024, 768, 700, 480, 390, 320]) {
    await fit(width)
    if (width === 390) await screenshot('phone')
  }
  await dialog.locator('.review-summary button').click()
  const notes = await dialog.getByLabel('修改清单内容').inputValue()
  expect(notes).toContain('Redis')
  expect(notes).not.toMatch(/QA-CV|example|我用 Java|Docker/)
  await button('返回对照').click()
  await fit(390)
  await expect(item).toContainText('MySQL')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.setViewportSize({ width: 1366, height: 860 })
  await expect(page.locator('#job-detail .ring')).toHaveAttribute('aria-label', score)
  await open()
  await expect(dialog.locator('.review-summary button')).toBeDisabled()
  await button('更换材料').click()
  await expect(cv).toHaveValue('')
  await expect(dialog.locator('#review-posting')).toHaveValue('')
  const stored = await page.evaluate(() =>
    [JSON.stringify(sessionStorage), JSON.stringify(localStorage)].join(' '),
  )
  expect(stored).not.toMatch(/QA-CV-127-LOCAL|qa_private/)
  expect(failures).toEqual([])
  console.log(
    '通过  访客临时简历、脱敏、岗位原文、任选与四类证据、清单隔离、保持评分、七种视口、无写请求',
  )
} finally {
  await browser.close()
}
