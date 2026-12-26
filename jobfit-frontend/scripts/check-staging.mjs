// Public smoke test. Do not create accounts, follow recruiting links or save job content.
import { chromium, expect } from '@playwright/test'

const target = new URL(process.argv[2] || 'about:blank')
if (target.protocol !== 'https:' || target.href !== target.origin + '/staging/') {
  throw new Error(
    '请指定测试站 HTTPS 地址，例如 node scripts/check-staging.mjs https://example.org/staging/',
  )
}

const browser = await chromium.launch({
  channel: process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
})
const check = expect.configure({ timeout: 15000 })

try {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1366, height: 860 },
    serviceWorkers: 'block',
  })
  const errors = []
  await context.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.origin === target.origin &&
      url.pathname.startsWith(target.pathname)
    ) {
      return route.continue()
    }
    errors.push('拦截了写请求或测试路径以外的请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(res.status())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const detail = page.locator('#job-detail')
  const cards = page.locator('.job-card')
  const source = detail.locator('a.job-source')
  const ready = () => check(page.locator('.browse')).toHaveAttribute('aria-busy', 'false')
  const count = async () => {
    await ready()
    return Number(await page.locator('.result-count').innerText())
  }
  const fits = (width) =>
    check
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width)

  await page.goto(target.href)
  await check(page.locator('.preview-note')).toContainText('测试环境')
  await check(page.locator('.board-notice')).toContainText('Job Radar')
  await check(page.locator('.result-count')).toHaveText(/^[1-9]\d*$/)
  await check(page.locator('[aria-label="岗位来源"] option[value=sample], .demo-tag')).toHaveCount(0)
  await check(button('本机检索')).toHaveCount(0)
  const total = await count()
  await field('技能信息').selectOption('false')
  const untagged = await count()
  if (untagged > 0) {
    await check(detail).toContainText('未识别到技能')
    await check(detail.locator('.ring')).toHaveCount(0)
    await check(source).toBeVisible()
  }
  await field('技能信息').selectOption('true')
  expect((await count()) + untagged).toBe(total)
  await field('技能信息').selectOption('')
  expect(await count()).toBe(total)

  await field('搜索岗位、公司或技能').fill('Java')
  await button('搜索').click()
  await check(page.locator('.ranking-scope')).toContainText('BM25F')
  const java = await count()
  await field('城市').selectOption('广州')
  const city = await count()
  expect(city).toBeGreaterThan(6)
  expect(city).toBeLessThanOrEqual(java)
  await button('关键词全匹配').click()
  await check(detail.locator('.search-hits')).toBeVisible()
  await button('BM25F').click()
  await check(detail.locator('summary')).toContainText('BM25F')
  expect(await count()).toBe(city)

  // A normal locator assertion can miss one frame of stale React data after Vue updates.
  const discrepancies = await page.evaluateHandle(() => {
    const monitor = { checked: 0, stale: 0, stopped: false }
    const inspect = () => {
      if (monitor.stopped) return
      const card = document.querySelector('.job-card[aria-pressed="true"]')
      const panel = document.querySelector('#job-detail')
      if (card && panel) {
        monitor.checked++
        const title = card.querySelector('.card-title').textContent
        const score = card.querySelector('.fit-badge').textContent.split(' ')[0]
        const displayed =
          panel.querySelector('.ring strong')?.textContent ??
          (panel.querySelector('.analysis h3')?.textContent.includes('暂不评分') ? '暂不评分' : '')
        if (title !== panel.querySelector('h2').textContent || score !== displayed) monitor.stale++
      }
      requestAnimationFrame(inspect)
    }
    requestAnimationFrame(inspect)
    return monitor
  })
  await check(source).toHaveAttribute('target', '_blank')
  await check(source).toHaveAttribute('rel', 'noopener noreferrer')
  await check(source).toHaveAttribute('href', /^https:\/\//)
  const original = await source.getAttribute('href')
  for (const index of [1, 2, 0]) {
    await cards.nth(index).click()
    await check(cards.nth(index)).toHaveAttribute('aria-pressed', 'true')
    await check(detail.locator('h2')).toHaveText(
      await cards.nth(index).locator('.card-title').innerText(),
    )
  }
  for (const [action, number] of [
    ['下一页', '2'],
    ['上一页', '1'],
  ]) {
    await button(action).click()
    await check(page.locator('.pager [aria-current=page]')).toHaveText(number)
    await ready()
    expect((await source.getAttribute('href')) === original).toBe(number === '1')
  }
  const sample = await discrepancies.evaluate((monitor) => {
    monitor.stopped = true
    return { checked: monitor.checked, stale: monitor.stale }
  })
  await discrepancies.dispose()
  expect(sample.checked).toBeGreaterThan(0)
  expect(sample.stale).toBe(0)

  await detail.locator('details.score-details summary').click()
  await check(detail.locator('details.score-details[open]')).toContainText('IDF')
  for (const width of [320, 390, 740, 768, 1024, 1366]) {
    await page.setViewportSize({ width, height: 860 })
    await fits(width)
    if (width <= 920) await cards.first().click()
    await check(detail).toBeVisible()
    expect((await source.getAttribute('href')) === original).toBe(true)
    await fits(width)
    if (width <= 920) await button('返回岗位列表').click()
  }
  expect(errors).toEqual([])
  console.log('岗位', total, '未识别技能', untagged, 'Java', java, '广州 Java', city)
  console.log(
    '六种宽度、原文链接和翻页通过。检查',
    sample.checked,
    '帧，标题或分数不一致',
    sample.stale,
    '帧。',
  )
} finally {
  await browser.close()
}
