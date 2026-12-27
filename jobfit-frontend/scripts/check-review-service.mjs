// Explicitly opt in on a disposable, loopback-only staging stack with account 1 allowed.
// One paid analysis on synthetic texts. The browser never needs a provider key, just a fresh local JobFit account.
import { chromium, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const target = new URL(process.argv[2] || 'about:blank')
if (
  target.hostname !== '127.0.0.1' ||
  !target.port ||
  target.pathname !== '/staging/' ||
  target.protocol !== 'http:' ||
  target.username ||
  target.password ||
  target.hash ||
  target.search ||
  process.env.JOBFIT_ANALYSIS_CHECK !== 'true'
)
  throw new Error('需要明确启用本机隔离环境的真实模型联调')
const browser = await chromium.launch({
  channel: process.env.JOBFIT_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
})
try {
  const context = await browser.newContext({
    locale: 'zh-CN',
    serviceWorkers: 'block',
    viewport: { width: 1366, height: 900 },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  const failures = []
  let paid = 0
  const tag = 'QA-LOCAL-NOT-FOR-REQUEST'
  const resume = [
    '求职方向　后端开发实习',
    '教育背景　软件工程本科',
    '实验室预约系统',
    '我用 Java 编写预约接口，校验用户所选的时段。',
    'Redis 缓存由队友负责。',
    '在另一个课程项目中用 Python 编写日志清洗脚本。',
    '为预约接口写了并发测试，核对同一时段是否只创建一条预约记录。',
  ].join('\n')
  const posting = '用 Java 开发预约接口并验证并发请求。\n熟悉 Redis 缓存。\n有 Docker 经验优先。'
  const localEdit = 'QA-LOCAL-DRAFT'
  page.on('pageerror', (e) => failures.push(e.name))
  await context.route('**/*', (route) => {
    const r = route.request()
    const url = new URL(r.url())
    const privateMarker = decodeURIComponent(url.search) + (r.postData() || '')
    if (
      url.origin !== target.origin ||
      !url.pathname.startsWith('/staging/') ||
      privateMarker.includes(tag) ||
      privateMarker.includes(localEdit) ||
      privateMarker.includes('@example.invalid')
    ) {
      failures.push('unexpected route or text')
      return route.abort()
    }
    if (url.pathname.endsWith('/review/analysis')) {
      paid += 1
      const sent = r.postDataJSON()
      const allowed = { resume, posting, source: 'description', confirmed: true }
      if (paid > 1 || r.method() !== 'POST' || JSON.stringify(sent) !== JSON.stringify(allowed)) {
        failures.push('unexpected model payload')
        return route.abort()
      }
    }
    return route.continue()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const label = (name) => page.getByLabel(name, { exact: true })
  const dialog = page.getByRole('dialog')
  async function screen(name, width) {
    await page.setViewportSize({ width, height: width < 560 ? 800 : 900 })
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1)
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width)
    if (process.env.JOBFIT_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.JOBFIT_SCREENSHOTS, 'model-' + name + '-' + width + '.png'),
      })
  }
  await page.goto(target.href)
  await expect(page.locator('.board-notice')).toContainText('Job Radar')
  await page.locator('.signin').click()
  await button('立即注册').click()
  await label('账号').fill('model_' + randomUUID().slice(0, 9).replace('-', ''))
  await label('昵称').fill('练习同学')
  await page.locator('input[type=password]').fill(randomUUID())
  await button('注册并登录').click()
  await expect(page.locator('.nickname')).toHaveText('练习同学')
  await expect(dialog).toHaveCount(0)
  await page.locator('.review-entry').click()
  await dialog.locator('.analysis-entry').click()
  const before = await dialog.locator('#analysis-job').inputValue()
  expect(before).not.toMatch(/https?:|@example/)
  await button('改用岗位原文').click()
  await label('读取整份简历').setInputFiles({
    name: '虚构简历.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('姓名：示例同学｜qa_contact@example.invalid\\n' + tag + '\\n' + resume),
  })
  const cv = dialog.locator('#analysis-cv')
  const jd = dialog.locator('#analysis-job')
  await expect(cv).toHaveValue(/日志清洗/)
  await expect(cv).not.toHaveValue(/qa_contact|示例同学/)
  await cv.fill(resume)
  await jd.fill(posting)
  const checkbox = dialog.getByRole('checkbox')
  const send = button('确认发送并分析')
  await expect(send).toBeDisabled()
  await checkbox.check()
  await expect(send).toBeEnabled()
  await jd.fill(posting + '\\n核对')
  await expect(checkbox).not.toBeChecked()
  await expect(send).toBeDisabled()
  await jd.fill(posting)
  expect(paid).toBe(0)
  for (const width of [390, 320, 760, 1366]) await screen('documents', width)
  const wait = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/review/analysis'), {
    timeout: 70000,
  })
  await checkbox.check()
  await send.click()
  const reply = await wait
  expect(paid).toBe(1)
  expect(failures).toEqual([])
  if (reply.status() !== 200) throw new Error('分析未通过或服务不可用，HTTP ' + reply.status())
  const payload = await reply.json()
  const items = payload.advice.items
  const java = items.find((row) => row.point.includes('Java'))
  expect(java.status).toBe('direct')
  expect(java.evidence.map((ref) => ref.number)).toEqual([4, 7])
  expect(items.find((row) => row.point.includes('Redis'))?.status).toBe('boundary')
  expect(items.find((row) => row.point.includes('Docker'))?.status).toBe('missing')
  expect(JSON.stringify(payload)).not.toMatch(/QA-LOCAL|example\.invalid|Bearer |sk-[a-zA-Z0-9]{12,}/)
  const result = dialog.locator('.result-card[data-target*="Java"]')
  await expect(result).toContainText('核对同一时段是否')
  await expect(result).not.toContainText('日志清洗')
  await expect(dialog.locator('.result-card')).toHaveCount(items.length)
  for (const width of [1366, 768, 390, 320]) await screen('results', width)
  await result.getByRole('button', { name: '修改简历第 4 句' }).click()
  for (const width of [390, 1366]) await screen('editor', width)
  await dialog.locator('#edit-evidence').fill(localEdit)
  await button('保存到草稿').click()
  await button('返回对照').click()
  await dialog.locator('.analysis-entry').click()
  await dialog.getByRole('button', { name: /查看草稿/ }).click()
  const draft = await label('脱敏简历草稿').inputValue()
  expect(draft).toContain(localEdit)
  expect(draft).toContain('日志清洗')
  expect(draft).toContain('核对同一时段是否')
  page.once('dialog', (prompt) => prompt.dismiss())
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  page.once('dialog', (prompt) => prompt.accept())
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  const storage = await page.evaluate(
    () => JSON.stringify(localStorage) + JSON.stringify(sessionStorage),
  )
  for (const value of [localEdit, tag, '日志清洗', 'qa_contact', java.tip])
    expect(storage).not.toContain(value)
  expect(paid).toBe(1)
  expect(failures).toEqual([])
  console.log(
    '通过  两份预览逐字核对、编辑失效、真实调用一次、跨段引用、分工与缺证、改写仅进本地草稿、复看不扣费',
  )
} finally {
  await browser.close()
}
