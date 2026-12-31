// Public smoke test. Do not create accounts, follow recruiting links or save job content.
import { chromium, expect } from '@playwright/test'

const target = new URL(process.argv[2] || 'about:blank')
const live = target.href === target.origin + '/'
if (target.protocol !== 'https:' || (!live && target.href !== target.origin + '/staging/')) {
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
  const widths = [320, 390, 740, 768, 1024, 1366]
  let reviewOnly = false
  await context.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      request.method() === 'GET' &&
      url.origin === target.origin &&
      url.pathname.startsWith(target.pathname) &&
      (!reviewOnly ||
        (!url.search &&
          /^assets\/[A-Za-z0-9_.-]+\.(js|css|woff2)$/.test(url.pathname.slice(target.pathname.length))))
    ) {
      return route.continue()
    }
    errors.push('拦截了写请求、非预期路径或填写临时材料后的数据请求')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('response', (res) => {
    if (res.status() < 400) return
    errors.push(res.status())
    console.error('站点响应异常', res.status(), res.request().resourceType())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const detail = page.locator('#job-detail')
  const overlay = page.getByRole('dialog')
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
  if (live) await check(page.locator('.preview-note')).toHaveCount(0)
  else await check(page.locator('.preview-note')).toContainText('测试环境')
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
    const href = await source.getAttribute('href')
    await detail.locator('.review-entry-ai').click()
    await check(overlay.locator('#analysis-job')).toHaveValue('')
    await check(overlay).toContainText('摘要里没有技能标签')
    const origin = overlay.getByRole('link', { name: '查看招聘原文' })
    expect((await origin.getAttribute('href')) === href).toBe(true)
    await check(origin).toHaveAttribute('rel', /noreferrer/)
    await page.keyboard.press('Escape')
    await check(overlay).toHaveCount(0)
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
  for (const width of widths) {
    await page.setViewportSize({ width, height: 860 })
    await fits(width)
    if (width <= 920) await cards.first().click()
    await check(detail).toBeVisible()
    expect((await source.getAttribute('href')) === original).toBe(true)
    await fits(width)
    if (width <= 920) await button('返回岗位列表').click()
  }
  // Exercise both review entry points in this fresh guest context. Do not
  // hard-code a posting ID, since a later catalog can retire any given job.
  await detail.locator('.review-entry-ai').click()
  await check(overlay.locator('#analysis-cv')).toHaveValue('')
  if (await detail.getByText('未识别到技能', { exact: false }).count())
    await check(overlay.locator('#analysis-job')).toHaveValue('')
  else await check(overlay.locator('#analysis-job')).not.toHaveValue('')
  await page.keyboard.press('Escape')
  await check(overlay).toHaveCount(0)
  await page.getByRole('link', { name: 'AI 对照', exact: true }).click()
  const resume = page.locator('#analysis-cv')
  const posting = page.locator('#analysis-job')
  await check(resume).toHaveValue('')
  await check(posting).toHaveValue('')
  await check(page.locator('.analysis-send')).toHaveCount(0)
  await button('AI 评测').click()
  const quality = page.getByRole('dialog', { name: 'AI 对照评测' })
  await check(quality).toContainText('两轮都通过')
  await check(quality).toContainText('发布版')
  await button('第 6 版').click()
  await check(quality).toContainText('AI 问答')
  await page.keyboard.press('Escape')
  await check(quality).toHaveCount(0)

  // Once material is present, allow only lazy-loaded static resources.
  reviewOnly = true
  await field('读取整份简历').setInputFiles({
    name: 'qa-review.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('我用 Java 开发预约接口。\nqa-review@example.invalid'),
  })
  await check(resume).toHaveValue(/邮箱已隐藏/)
  await check(resume).not.toHaveValue(/qa-review|example\.invalid/)
  await posting.fill('使用 Java 开发预约接口。\n有 Redis 经验优先。')
  for (const width of widths) {
    await page.setViewportSize({ width, height: 860 })
    await fits(width)
  }
  await button('本地对照').click()
  await check(overlay.locator('.review-summary')).toContainText('共 2 项')
  await check(overlay.locator('.review-item')).toContainText('我用 Java 开发预约接口')
  await button('返回材料').click()
  await check(resume).toHaveValue(/预约接口/)
  for (const clear of [false, true]) {
    page.once('dialog', (prompt) => (clear ? prompt.accept() : prompt.dismiss()))
    await button('清空本次').click()
    await check(resume).toHaveValue(clear ? '' : /预约接口/)
  }
  await check(posting).toHaveValue('')
  await check(resume).toBeFocused()
  await check(button('清空本次')).toHaveCount(0)
  expect(
    await page.evaluate(() =>
      [localStorage, sessionStorage].some((s) =>
        Object.values(s).some((value) => /qa-review|预约接口|Redis 经验优先/.test(value)),
      ),
    ),
  ).toBe(false)
  expect(errors).toEqual([])
  console.log('岗位', total, '未识别技能', untagged, 'Java', java, '广州 Java', city)
  console.log(
    '六种宽度、原文链接和翻页通过。检查',
    sample.checked,
    '帧，标题或分数不一致',
    sample.stale,
    '帧。',
  )
  console.log('岗位详情与独立对照页通过。访客材料自动遮盖、本地核对、取消和确认清空均未发送数据请求。')
} finally {
  await browser.close()
}
