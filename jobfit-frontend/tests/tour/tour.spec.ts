import { test, expect, type Request } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

test('演练版退出登录只清理自己的会话，保留同一主机上的日常版 Cookie', async ({ page, baseURL }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  // A synthetic marker stands in for a session on a different port. Never use a real profile.
  await page
    .context()
    .addCookies([
      { name: 'JOBFIT_SESSION', value: 'ordinary-demo-marker', url: baseURL!, httpOnly: true },
    ])
  await page.goto('/')
  await button('登录 / 注册').click()
  await button('填写练习资料').click()
  await button('注册并登录').click()
  await page.locator('.nickname').click()
  const response = page.waitForResponse((r) => r.url() === baseURL + '/api/auth/logout')
  await button('退出登录').click()
  const cleared = (await (await response).headerValues('set-cookie'))
    .filter((cookie) => /Max-Age=0(?:;|$)/i.test(cookie))
    .map((cookie) => cookie.split('=')[0])
  expect(cleared).toContain('JOBFIT_TOUR_TEST_SESSION')
  expect(cleared).not.toContain('JOBFIT_SESSION')
  await expect(page.locator('.signin')).toBeVisible()
  const ordinary = (await page.context().cookies()).find((c) => c.name === 'JOBFIT_SESSION')
  expect(ordinary?.value).toBe('ordinary-demo-marker')
  expect((await page.request.get('/api/resumes')).status()).toBe(401)
})

test('用视频的三个岗位核对技能、出勤条件和一条投递计划', async ({ page, baseURL }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const link = (name: string) => page.getByRole('link', { name, exact: true })
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const score = page.locator('.ring strong')
  const sheet = page.getByRole('dialog', { name: '岗位对比' })
  const otherOrigins: string[] = []
  await page.route('**/*', async (route) => {
    const origin = new URL(route.request().url()).origin
    if (origin === baseURL) return route.continue()
    otherOrigins.push(origin)
    await route.abort()
  })

  await test.step('先确认演示库和独立会话，再注册临时账号', async () => {
    await page.goto('/')
    await expect(page.locator('.preview-note')).toContainText('停止演示服务后')
    await expect(score).toHaveText('90%')
    const cookies = await page.context().cookies()
    expect(cookies.map((c) => c.name)).toContain('JOBFIT_TOUR_TEST_SESSION')
    expect(cookies.map((c) => c.name)).not.toContain('JOBFIT_TOUR_SESSION')
    const options = await page.request.get('/api/jobs/options')
    expect((await options.json()).publicCount).toBe(0)
    await page.locator('.signin').click()
    await expect(page.locator('.account-form')).toContainText('虚构账号和临时密码')
    await button('立即注册').click()
    await field('账号').fill('tour_' + randomUUID().slice(0, 8))
    await field('昵称').fill('小夏')
    await page.locator('input[type=password]').fill(randomUUID().slice(0, 16))
    await button('注册并登录').click()
    await expect(page.locator('.nickname')).toHaveText('小夏')
  })

  await test.step('将两个校招岗和日薪实习岗加入对比', async () => {
    await expect(page.locator('#job-detail h2')).toHaveText('Java 后端开发工程师')
    await button('收藏').click()
    await expect(button('已收藏')).toBeVisible()
    await button('加入对比').click()
    await page.locator('.job-card').filter({ hasText: '极光智联' }).click()
    await button('加入对比').click()
    await field('岗位来源').selectOption('custom')
    await expect(page.locator('.job-card')).toHaveCount(1)
    await expect(score).toHaveText('82%')
    await button('加入对比').click()
    await button('查看对比').click()
    await expect(sheet.locator('.compare-heading b')).toHaveText([
      'Java 后端开发工程师',
      '后端研发工程师',
      '后端开发实习生',
    ])
    await expect(sheet.getByRole('row').filter({ hasText: '薪资' }).locator('td').last()).toContainText(
      '150–200 元/天',
    )
    await expect(sheet.getByRole('row').filter({ hasText: '简历未列' }).locator('td')).toHaveText([
      /Docker/,
      /均已列出/,
      /Docker/,
    ])
    await sheet.locator('.application-checks summary').click()
    await expect(sheet.locator('mark')).toHaveText([/3 个月/, /4 天/])
    await page.keyboard.press('Escape')
  })

  await test.step('从练习文件只确认 Docker，保存前不提交文件内容', async () => {
    await link('我的简历').click()
    await button('从示例创建').click()
    await field('简历名称').fill('后端项目版')
    const writes: Request[] = []
    const observe = (request: Request) => {
      if (request.method() !== 'GET') writes.push(request)
    }
    page.on('request', observe)
    await page
      .locator('.local-file input[type=file]')
      .setInputFiles(resolve('../demo/tour/练习简历.txt'))
    await page.locator('.local-file .skill-hints summary').click()
    await expect(field('确认技能 Kubernetes')).toHaveCount(0)
    await field('确认技能 Docker').check()
    await button('加入已选技能（1）').click()
    expect(writes).toHaveLength(0)
    await button('保存并匹配').click()
    await expect(field('选择匹配简历')).toBeVisible()
    page.off('request', observe)
    expect(writes).toHaveLength(1)
    expect(writes[0].method()).toBe('POST')
    expect(writes[0].url()).toBe(baseURL + '/api/resumes')
    expect(writes[0].postDataJSON().skills).toContain('Docker')
    expect(writes[0].postData()).not.toMatch(/练习简历|尚未使用 Kubernetes|负责 Docker 容器部署/)
  })

  await test.step('在收藏页切换两版简历，对比结果随之更新', async () => {
    await page.getByRole('link', { name: /^我的收藏\s*1$/ }).click()
    await expect(score).toHaveText('100%')
    const resume = field('选择匹配简历')
    const projectId = await resume.inputValue()
    await resume.selectOption('0')
    await expect(score).toHaveText('90%')
    await resume.selectOption(projectId)
    await expect(score).toHaveText('100%')
    await button('查看对比').click()
    await expect(field('岗位对比简历')).toHaveValue(projectId)
    await expect(sheet.getByRole('row').filter({ hasText: '简历未列' }).locator('td')).toHaveText([
      /均已列出/,
      /均已列出/,
      /均已列出/,
    ])
  })

  await test.step('只为 C 岗建档，刷新后保留记录并清空对比', async () => {
    await sheet.locator('.track-action').nth(2).click()
    const form = page.locator('.track-form')
    await expect(form).toContainText('后端开发实习生')
    await form.locator('input[list]').fill('后端项目版')
    await field('下次跟进').fill('2027-01-05')
    await button('保存记录').click()
    await expect(form).toHaveCount(0)
    await link('投递记录').click()
    const card = page.locator('.track-card')
    await expect(card).toHaveCount(1)
    await page.reload()
    await expect(card).toHaveCount(1)
    for (const value of ['后端开发实习生', '后端项目版', '2027-01-05', '2027-01-15'])
      await expect(card).toContainText(value)
    await expect(page.locator('.compare-bar')).toHaveCount(0)
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((key) => key.startsWith('jobfit:resume:')),
      ),
    ).toEqual([])
  })
  expect(otherOrigins).toEqual([])
})
test('页面内演练仅在确认后注册和保存，练习简历无需本地文件', async ({ page, baseURL }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const writes: string[] = []
  const outside: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.origin !== baseURL) outside.push(url.origin)
    if (r.method() !== 'GET') writes.push(url.pathname)
  })
  await page.goto('/')
  await expect(page.locator('#tour-instructions')).toBeHidden()
  await button('查看演练步骤').click()
  await expect(page.locator('#tour-instructions')).toBeVisible()
  await expect(page.locator('#tour-instructions')).toContainText('自建岗位')
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 860 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await button('收起演练步骤').click()
  await expect(page.locator('#tour-instructions')).toBeHidden()
  await button('登录 / 注册').click()
  await button('填写练习资料').click()
  await expect(field('昵称')).toHaveValue('小夏')
  await expect(page.locator('.account-form [role=status]')).toContainText('才会创建账号')
  expect(writes).toEqual([])
  await button('注册并登录').click()
  await expect(page.locator('.nickname')).toHaveText('小夏')
  expect(writes).toEqual(['/api/auth/register', '/api/auth/login'])
  await button('收藏').click()
  await expect(button('已收藏')).toBeVisible()
  await page.getByRole('link', { name: '我的简历', exact: true }).click()
  await button('从示例创建').click()
  const start = writes.length
  await button('载入练习简历').click()
  const panel = page.locator('.local-file')
  await panel.locator('.skill-hints summary').click()
  await expect(panel.locator('.skill-hints')).toContainText('负责 Docker 容器部署')
  await expect(field('确认技能 Kubernetes')).toHaveCount(0)
  await field('确认技能 Docker').check()
  await button('加入已选技能（1）').click()
  expect(writes.slice(start)).toEqual([])
  await button('保存并匹配').click()
  await expect(field('选择匹配简历')).toBeVisible()
  expect(writes.slice(start)).toEqual(['/api/resumes'])
  await page.getByRole('link', { name: /^我的收藏/ }).click()
  await expect(page.locator('.ring strong')).toHaveText('100%')
  const comparison = page.getByRole('dialog', { name: '对比简历' })
  const current = await field('选择匹配简历').inputValue()
  await button('评分明细').click()
  await button('对比简历').click()
  await expect(comparison).toContainText('对照版低 10 个百分点')
  await expect(comparison).toContainText('不再匹配Docker')
  await expect(field('对照简历')).toHaveValue('0')
  await expect(field('对照简历')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(comparison).toHaveCount(0)
  await expect(button('对比简历')).toBeFocused()
  await expect(button('收起明细')).toBeVisible()
  await expect(field('选择匹配简历')).toHaveValue(current)
  await field('选择匹配简历').selectOption('0')
  await expect(page.locator('.ring strong')).toHaveText('90%')
  await button('对比简历').click()
  await expect(comparison).toContainText('对照版高 10 个百分点')
  await expect(comparison.locator('.version strong')).toHaveText(['90%', '100%'])
  await expect(comparison).toContainText('新增匹配Docker')
  await page.setViewportSize({ width: 320, height: 650 })
  await expect(comparison).toBeVisible()
  expect(await comparison.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await comparison.getByRole('button', { name: '关闭' }).click()
  await expect(comparison).toHaveCount(0)
  expect(writes.slice(start)).toEqual(['/api/resumes'])
  expect(outside).toEqual([])
})
