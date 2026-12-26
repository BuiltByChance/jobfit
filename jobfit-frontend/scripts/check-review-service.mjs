// Explicitly opt in on a disposable, loopback-only staging stack with account 1 allowed.
// One paid question. The browser never needs a provider key, just a fresh local JobFit account.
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
  process.env.JOBFIT_EXERCISE_CHECK !== 'true'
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
  page.on('pageerror', (e) => failures.push(e.name))
  await context.route('**/*', (route) => {
    const r = route.request()
    const url = new URL(r.url())
    const privateMarker = decodeURIComponent(url.search) + (r.postData() || '')
    if (
      url.origin !== target.origin ||
      !url.pathname.startsWith('/staging/') ||
      privateMarker.includes(tag) ||
      privateMarker.includes('@example.invalid')
    ) {
      failures.push('unexpected route or text')
      return route.abort()
    }
    if (url.pathname.endsWith('/review/question')) {
      paid += 1
      const sent = r.postDataJSON()
      const allowed = {
        skill: 'Java',
        kind: 'required',
        clues: [{ signal: 'practice', topic: '接口' }],
        confirmed: true,
      }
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
  await button('更换材料').click()
  await dialog
    .locator('#review-resume')
    .fill('我用 Java 编写预约接口。' + tag + '。qa_contact@example.invalid')
  await dialog.locator('#review-posting').fill('必须熟悉 Java。团队欢迎沟通。')
  await button('开始对照').click()
  await button('AI 技能自测').click()
  await expect(button('确认发送并生成')).toBeEnabled()
  await expect(dialog.locator('.coach-preview')).toContainText('个人操作')
  await expect(label('线索 E1 的话题')).toHaveValue('接口')
  expect(paid).toBe(0)
  for (const width of [390, 320, 760, 1366]) await screen('preview', width)
  const wait = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/review/question'), {
    timeout: 30000,
  })
  await button('确认发送并生成').click()
  const reply = await wait
  expect(paid).toBe(1)
  expect(failures).toEqual([])
  if (reply.status() !== 200) throw new Error('生成未通过或服务不可用，HTTP ' + reply.status())
  const payload = await reply.json()
  expect(payload.advice.verdict).toBe('practice')
  expect(payload.advice.evidence).toEqual(['E1'])
  expect(payload.advice.guide).toBe('backend')
  expect(payload.advice.check).toMatch(/^记录/)
  expect(JSON.stringify(payload)).not.toMatch(/QA-LOCAL|example\.invalid|Bearer |sk-[a-zA-Z0-9]{12,}/)
  await expect(dialog.locator('.coach-scene')).toContainText(payload.advice.question)
  for (const width of [1366, 768, 390, 320]) await screen('exercise', width)
  await dialog.locator('summary').click()
  await expect(dialog.locator('details')).toContainText('简历第 1 句')
  await button('将自测题加入清单').click()
  await button('返回对照').click()
  await button('查看自测题').click()
  await expect(dialog.locator('.coach-scene')).toContainText(payload.advice.question)
  await button('返回对照').click()
  await dialog.locator('.review-summary button').click()
  const notes = await label('修改清单内容').inputValue()
  expect(notes).toContain('模拟练习')
  expect(notes).toContain(payload.advice.question)
  expect(notes).not.toContain(tag)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  const clean = await page.evaluate(
    ({ tag, q }) => {
      const stored = JSON.stringify(localStorage) + JSON.stringify(sessionStorage)
      return !stored.includes(tag) && !stored.includes(q)
    },
    { tag, q: payload.advice.question },
  )
  expect(clean).toBe(true)
  expect(paid).toBe(1)
  expect(failures).toEqual([])
  console.log(
    '通过  确认前无发送、真实模型调用一次、引用与技能一致、原文未出站、复看不扣费、清单与本机存储隔离',
  )
} finally {
  await browser.close()
}
