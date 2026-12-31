import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { sections, type Materials } from '../../src/review/analysis'
import type { Results } from '../../src/types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const cv = '我用 Java 开发预约接口。'
const jd = '使用 Java 开发预约接口。'
const revised = '我用 Java 开发预约接口，并用 JUnit 检查重复预约。'

test('窄屏可查阅逐轮评测，关闭后保留输入且没有分析请求', async ({ page }) => {
  const calls: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/review/analysis')) calls.push(r.url())
  })
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/#/review')
  const field = page.locator('#analysis-cv')
  await field.fill(cv)
  await button(page, 'AI 评测').click()
  const overlay = page.getByRole('dialog', { name: 'AI 对照评测' })
  await expect(overlay).toBeVisible()
  for (const n of [6, 7, 8, 9, 10]) {
    await button(page, '第 ' + n + ' 版').click()
    await expect(overlay.getByRole('table', { name: '第 ' + n + ' 版的逐轮结果' })).toBeVisible()
    expect(await overlay.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 320, height: 640 })
  expect(await overlay.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)
  await expect(field).toHaveValue(cv)
  expect(calls).toHaveLength(0)
})

async function openResults(page: Page, fromDetail: boolean, resume: string) {
  const requests: Materials[] = []
  const access = { model: 'fixture', version: 'analysis4', available: true, remaining: 12 }
  await page.route('**/api/review/options', (r) =>
    r.fulfill({ json: { ...access, remaining: 12 - requests.length } }),
  )
  await page.route('**/api/review/analysis', (r) => {
    const sent: Materials = r.request().postDataJSON()
    requests.push(sent)
    const [target] = sections(sent.posting)
    const [evidence] = sections(sent.resume)
    const status = sent.resume.includes('JUnit') ? 'direct' : 'related'
    return r.fulfill({
      json: {
        model: access.model,
        version: access.version,
        remaining: 12 - requests.length,
        advice: {
          omitted: 0,
          items: [
            {
              target,
              point: 'Java',
              evidence: [evidence],
              status,
              action: 'method',
              tip: '补充独立完成的验证步骤。',
            },
          ],
        },
      },
    })
  })
  if (fromDetail) {
    // Only change what the browser sees. Keep the backend's synthetic examples intact.
    await page.route('**/api/jobs?*', async (route) => {
      const response = await route.fetch()
      const json: Results = await response.json()
      for (const { job } of json.items) {
        job.sample = false
        job.board = true
      }
      await route.fulfill({ response, json })
    })
    await page.goto('/#/')
    await page.locator('.signin').click()
    await register(page)
    await page.locator('.review-entry-ai').click()
    await button(page, '改用岗位原文').click()
  } else {
    await page.goto('/#/review')
    await page.locator('.analysis-notice button').click()
    await register(page)
  }
  await page.locator('#analysis-cv').fill(resume)
  await page.locator('#analysis-job').fill(jd)
  await page.locator('.analysis-confirm input').check()
  await button(page, '确认发送并分析').click()
  await expect(page.locator('.result-card')).toHaveCount(1)
  return requests
}

async function simulateAnalysis(page: Page, fromDetail = false) {
  const requests = await openResults(page, fromDetail, cv)
  await button(page, '修改简历第 1 句').click()
  await page.locator('#edit-evidence').fill(revised)
  await button(page, '保存到草稿').click()
  await button(page, '查看草稿（已修改）').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(revised)
  expect(requests).toEqual([{ resume: cv, posting: jd, source: 'description', confirmed: true }])
  return requests
}

async function register(page: Page) {
  await button(page, '立即注册').click()
  await page.getByLabel('账号', { exact: true }).fill('review_' + randomUUID().slice(0, 8))
  await page.getByLabel('昵称', { exact: true }).fill('对照测试')
  await page.locator('[autocomplete=new-password]').fill(randomUUID())
  await button(page, '注册并登录').click()
  await expect(page.locator('.nickname')).toHaveText('对照测试')
}

test('手机端另选同文经历只改选中句，返回时保留搜索和焦点，不发第二次请求', async ({ page }) => {
  const other = '我用 Java 和 JUnit 核对订单状态。'
  const lines = [cv, other, '完成了界面样式调整。', other]
  const original = lines.join('\n')
  const requests = await openResults(page, false, original)
  await page.setViewportSize({ width: 320, height: 720 })
  await button(page, '另选经历修改').click()
  const search = page.getByRole('searchbox', { name: '查找简历原句' })
  await search.fill('junit 状态')
  await expect(page.locator('.other-lines .result-lines button')).toHaveCount(2)
  await search.fill('#4')
  await expect(page.locator('.other-lines .result-lines button')).toHaveCount(1)
  await expect(search).toBeFocused()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(320)
  const fourth = button(page, '修改简历第 4 句')
  await fourth.click()
  await expect(page.getByLabel('我的改写')).toHaveValue(other)
  const changed = '用 JUnit 验证取消订单后库存是否恢复。'
  await page.getByLabel('我的改写').fill(changed)
  await button(page, '保存到草稿').click()
  await expect(search).toHaveValue('#4')
  await expect(fourth).toBeFocused()
  await expect(fourth).toContainText('草稿中已修改')
  await expect(button(page, '修改简历第 1 句')).toContainText(cv)
  await button(page, '清空查找内容').click()
  await expect(search).toBeFocused()
  await expect(page.locator('.other-lines .result-lines button')).toHaveCount(3)
  await button(page, '查看草稿（已修改）').click()
  await expect(page.locator('.analysis-draft')).toHaveValue([...lines.slice(0, 3), changed].join('\n'))
  expect(requests).toEqual([{ resume: original, posting: jd, source: 'description', confirmed: true }])
})

test('岗位弹窗内按 Esc 只清空正在查找的词，回车定位后再选择经历', async ({ page }) => {
  const original = cv + '\n维护预约列表。'
  const requests = await openResults(page, true, original)
  await button(page, '另选经历修改').click()
  const dialog = page.getByRole('dialog')
  const search = dialog.getByRole('searchbox', { name: '查找简历原句' })
  await search.fill('仅本机查找')
  await search.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(search).toHaveValue('')
  await search.fill('预约 列表')
  await search.press('Enter')
  await expect(button(page, '修改简历第 2 句')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('我的改写')).toHaveValue('维护预约列表。')
  expect(requests).toHaveLength(1)
})

test('只有职位信息时等待原文，补入非技术岗位职责可发送，改回空摘要则取消确认', async ({ page }) => {
  const sourceUrl = 'https://example.invalid/posting/42'
  const apiCalls: string[] = []
  await page.route('**/api/jobs?*', async (route) => {
    const response = await route.fetch()
    const json: Results = await response.json()
    for (const { job } of json.items)
      Object.assign(job, {
        sample: false,
        board: true,
        sourceUrl,
        title: '实习助理',
        description: '未识别到技能标签。',
        skills: [],
      })
    await route.fulfill({ response, json })
  })
  await page.route('**/api/review/options', (r) =>
    r.fulfill({ json: { model: 'fixture', version: 'analysis5', remaining: 12, available: true } }),
  )
  await page.route('**/api/review/analysis', (route) => {
    apiCalls.push('analysis')
    return route.abort()
  })
  await page.goto('/#/')
  await page.locator('.signin').click()
  await register(page)
  await page.locator('.review-entry-ai').click()
  const dialog = page.getByRole('dialog')
  const link = dialog.getByRole('link', { name: '查看招聘原文' })
  await expect(link).toHaveAttribute('href', sourceUrl)
  await expect(link).toHaveAttribute('rel', /noreferrer/)
  const field = dialog.locator('#analysis-job')
  const consent = dialog.getByRole('checkbox')
  const send = button(page, '确认发送并分析')
  await dialog.locator('#analysis-cv').fill('我整理了课堂材料。')
  await expect(field).toHaveValue('')
  await expect(dialog).toContainText('摘要里没有技能标签')
  await expect(consent).toBeDisabled()
  await expect(send).toBeDisabled()
  await field.fill('编写教案并组织活动。')
  await consent.check()
  await expect(send).toBeEnabled()
  await field.fill('职位　实习助理\n类型　实习\n学历　本科')
  await expect(consent).not.toBeChecked()
  await expect(consent).toBeDisabled()
  await expect(send).toBeDisabled()
  await expect(dialog.getByRole('alert')).toContainText('请补充岗位职责或任职要求')
  expect(apiCalls).toEqual([])
})

test('混合要求共用岗位原句，八项结果能在手机上分别修改简历证据', async ({ page }) => {
  const access = { model: 'fixture', version: 'analysis6', available: true, remaining: 12 }
  const lines = ['我用 MySQL 设计预约表。', '我没有做过慢查询调优。']
  const updated = '我用 MySQL 设计预约表，设置了时段唯一约束。'
  const points = ['掌握 MySQL 表设计', '有慢查询调优经验优先。']
  const original = points.join('，')
  const other = ['Redis', 'Spring Boot', 'Java', 'Vue', 'TypeScript', 'CSS']
  const requests: Materials[] = []
  await page.route('**/api/review/options', (r) => r.fulfill({ json: access }))
  await page.route('**/api/review/analysis', (r) => {
    const sent: Materials = r.request().postDataJSON()
    requests.push(sent)
    const targets = sections(sent.posting)
    const evidence = sections(sent.resume)
    const items = [...points, ...other].map((point, i) => ({
      target: targets[Math.max(i - 1, 0)],
      point,
      evidence: i < 2 ? [evidence[i]] : [],
      status: ['direct', 'boundary'][i] ?? 'missing',
      action: ['keep', 'scope'][i] ?? 'skip',
      tip: '请核对实际分工。',
    }))
    return r.fulfill({ json: { ...access, remaining: 11, advice: { items, omitted: 0 } } })
  })
  await page.goto('/#/review')
  await page.locator('.analysis-notice button').click()
  await register(page)
  await page.locator('#analysis-cv').fill(lines.join('\n'))
  await page.locator('#analysis-job').fill([original, ...other].join('\n'))
  await page.locator('.analysis-confirm input').check()
  await button(page, '确认发送并分析').click()
  const cards = page.locator('.result-card')
  await expect(cards).toHaveCount(8)
  await expect(page.locator('.analysis-results .analysis-foot')).toContainText('最多列 8 项')
  await page.setViewportSize({ width: 320, height: 720 })
  for (const i of [1, 0]) {
    const card = cards.nth(i)
    await expect(card.locator('h4')).toHaveText(points[i])
    await expect(card.locator('.result-source')).toContainText('岗位第 1 句 · ' + original)
    await expect(card.locator('.result-label')).toHaveText(['有实践描述', '需核对表述'][i])
    await expect(card.locator('.result-lines button')).toHaveCount(1)
    await card.getByRole('button', { name: '修改简历第 ' + (i + 1) + ' 句' }).click()
    const editor = page.getByLabel('我的改写')
    await expect(editor).toHaveValue(lines[i])
    if (i === 1) await button(page, '返回分析结果').click()
    else {
      await editor.fill(updated)
      await button(page, '保存到草稿').click()
    }
  }
  await button(page, '查看草稿（已修改）').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(updated + '\n' + lines[1])
  expect(requests).toHaveLength(1)
  expect(requests[0].posting).toBe([original, ...other].join('\n'))
})

test('摘要的第六项可在本机定位并修改，手机上操作不会再发请求', async ({ page }) => {
  const access = { model: 'fixture', version: 'analysis5', available: true, remaining: 12 }
  const line = '下一步计划用 Playwright 测试表单。'
  const updated = '计划学习 Playwright，练习验证表单提交。'
  const resume = '我用 Vue 开发问卷页面。\n' + line
  const tags = ['Vue', 'React', 'TypeScript', 'CSS', 'Vitest', 'Playwright']
  const requests: Materials[] = []
  await page.route('**/api/jobs?*', async (route) => {
    const response = await route.fetch()
    const json: Results = await response.json()
    for (const { job } of json.items) {
      job.sample = false
      job.board = true
      job.skills = tags
      job.description =
        '任职要求提到　' + tags.slice(0, 3).join('、') + '\n岗位职责提到　' + tags.slice(3).join('、')
    }
    await route.fulfill({ response, json })
  })
  await page.route('**/api/review/options', (r) => r.fulfill({ json: access }))
  await page.route('**/api/review/analysis', (r) => {
    const sent: Materials = r.request().postDataJSON()
    requests.push(sent)
    const [top, bottom] = sections(sent.posting).slice(-2)
    const items = tags.slice(0, 5).map((point, i) => ({
      target: i < 3 ? top : bottom,
      point,
      evidence: !i ? [sections(sent.resume)[0]] : [],
      status: !i ? 'direct' : 'missing',
      action: !i ? 'keep' : 'skip',
      tip: !i ? '保留具体开发经历。' : '请核对实际经历。',
    }))
    return r.fulfill({ json: { ...access, remaining: 11, advice: { items, omitted: 0 } } })
  })
  await page.goto('/#/')
  await page.locator('.signin').click()
  await register(page)
  await page.locator('.review-entry-ai').click()
  await page.locator('#analysis-cv').fill(resume)
  await page.locator('.analysis-confirm input').check()
  await button(page, '确认发送并分析').click()
  await expect(page.locator('.result-card')).toHaveCount(5)
  const panel = page.getByRole('region', { name: '摘要中未单列的技能' })
  await expect(panel).toContainText('Playwright')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ resume, source: 'summary', confirmed: true })
  const extra: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET' || request.url().includes('/api/review/'))
      extra.push(request.method())
  })
  await page.setViewportSize({ width: 375, height: 780 })
  await panel.locator('.unlisted-toggle').click()
  await expect(panel).toContainText(line)
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await button(page, 'Playwright · 修改简历第 2 句').click()
  await expect(page.locator('#edit-evidence')).toHaveValue(line)
  await page.locator('#edit-evidence').fill(updated)
  await button(page, '保存到草稿').click()
  await expect(panel).toBeFocused()
  await expect(panel).toContainText('草稿中已修改')
  await button(page, '查看草稿（已修改）').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(resume.replace(line, updated))
  expect(extra).toEqual([])
  expect(requests).toHaveLength(1)
})

test('访客核对原文时单列豁免，不纳入统计或待修改项', async ({ page }) => {
  const writes: string[] = []
  page.on('request', (req) => {
    if (req.method() !== 'GET') writes.push(new URL(req.url()).pathname)
  })
  await page.goto('/#/review')
  await page.locator('#analysis-cv').fill('我用 Docker 部署课程系统。')
  const job = page.locator('#analysis-job')
  await job.fill('必须熟悉 Java，掌握 Redis 优先。无需 Docker 和 Linux 实战经验。')
  await button(page, '本地对照').click()
  await expect(page.locator('.review-summary')).toContainText('共 2 项，0 项有实践描述')
  await expect(page.locator('.review-nav button')).toHaveCount(2)
  await expect(page.locator('.review-nav')).not.toContainText('Docker')
  const waived = page.locator('.review-exempt')
  await expect(waived.locator('summary')).toContainText('Docker、Linux')
  await waived.locator('summary').press('Enter')
  await expect(waived.locator('.review-quote')).toHaveCount(1)
  await expect(waived.locator('.review-quote')).toBeVisible()
  await expect(waived).toContainText('岗位第 2 句')
  await page.setViewportSize({ width: 320, height: 780 })
  await expect(waived).toContainText('无需 Docker 和 Linux 实战经验')
  expect(await waived.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await button(page, '返回材料').click()
  await job.fill('不要求 Docker 实战经验。')
  await button(page, '本地对照').click()
  await expect(waived.locator('.review-quote')).toBeVisible()
  await expect(button(page, '加入修改清单')).toHaveCount(0)
  await expect(page.locator('.review-summary')).toHaveCount(0)
  await button(page, '返回材料').click()
  await expect(job).toHaveValue('不要求 Docker 实战经验。')
  expect(writes).toEqual([])
})

test('从岗位预览回到本地对照，保留遮盖和岗位来源，关闭后清除临时材料', async ({ page }) => {
  await page.route('**/api/jobs?*', async (route) => {
    const response = await route.fetch()
    const json: Results = await response.json()
    for (const { job } of json.items) {
      job.sample = false
      job.board = true
      job.skills = ['Java']
      job.description = '任职要求提到　Java'
    }
    await route.fulfill({ response, json })
  })
  const writes: string[] = []
  page.on('request', (req) => {
    if (req.method() !== 'GET') writes.push(new URL(req.url()).pathname)
  })
  await page.goto('/')
  await page.locator('.review-entry-ai').click()
  await button(page, '改用岗位原文').click()
  const resume = page.locator('#analysis-cv')
  const posting = page.locator('#analysis-job')
  await resume.fill('练习商店用 Redis 处理缓存。')
  await posting.fill('练习商店需要 Redis。')
  await resume.focus()
  await page.keyboard.press('Home')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
  await button(page, '遮盖所有选中文字').click()
  await expect(posting).toHaveValue('［已隐去］需要 Redis。')
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 820 })
    await expect
      .poll(() => page.locator('dialog').evaluate((d) => d.scrollWidth - d.clientWidth))
      .toBeLessThanOrEqual(1)
  }
  await button(page, '按预览本地对照').click()
  await expect(page.locator('.review-item')).toContainText('Redis')
  await expect(page.locator('.review-nav')).not.toContainText('Java')
  await expect(page.getByRole('dialog')).not.toContainText('练习商店')
  await page.locator('.analysis-entry').click()
  await expect(resume).toHaveValue('［已隐去］用 Redis 处理缓存。')
  await button(page, '使用岗位摘要').click()
  await button(page, '按预览本地对照').click()
  await expect(page.locator('.review-nav')).toContainText('Java')
  await expect(page.locator('.review-inputs')).toContainText('岗位技能标签')
  await page.locator('.analysis-entry').click()
  await button(page, '改用岗位原文').click()
  await expect(posting).toHaveValue('［已隐去］需要 Redis。')
  page.once('dialog', (d) => d.accept())
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('.job-card').first().click()
  await page.locator('.review-entry-ai').click()
  await expect(resume).toHaveValue('')
  await button(page, '改用岗位原文').click()
  await expect(posting).toHaveValue('')
  expect(writes).toEqual([])
})

test('未发送时允许取消离开，放弃后重新进入不恢复任何简历或岗位', async ({ page }) => {
  await page.goto('/#/review')
  await page.locator('#analysis-cv').fill(cv)
  await page.locator('#analysis-job').fill(jd)
  const jobs = page.getByRole('link', { name: '岗位发现', exact: true })
  const messages: string[] = []
  page.on('dialog', async (d) => {
    messages.push(d.message())
    if (messages.length === 1) await d.dismiss()
    else await d.accept()
  })
  await jobs.click()
  await expect.poll(() => messages.length).toBe(1)
  expect(messages[0]).toContain('预览')
  await expect(page.locator('#analysis-cv')).toHaveValue(cv)
  await expect(page.locator('#analysis-job')).toHaveValue(jd)
  await jobs.click()
  await expect(page).toHaveURL(/#\/$/)
  await page.getByRole('link', { name: 'AI 对照', exact: true }).click()
  await expect(page.locator('#analysis-cv')).toHaveValue('')
  await expect(page.locator('#analysis-job')).toHaveValue('')
  expect(messages).toHaveLength(2)
})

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
  const beforeReload: string[] = []
  page.once('dialog', async (d) => {
    beforeReload.push(d.type())
    await d.accept()
  })
  await page.reload()
  expect(beforeReload).toEqual(['beforeunload'])
  await expect(box).toHaveValue('')
  await expect(page.locator('#analysis-job')).toHaveValue('')
  expect(writes).toEqual(['/api/auth/register', '/api/auth/login'])
  expect(
    await page.evaluate(() =>
      [localStorage, sessionStorage].some((s) => Object.values(s).some((v) => v.includes('预约接口'))),
    ),
  ).toBe(false)
})

test('修改对比、二次编辑和两种下载都留在本地，Word 文件可作为新简历重新导入', async ({ page }) => {
  const requests = await simulateAnalysis(page)
  const after = revised + '\n\n项目经历\n输入校验 & 边界 <T>。'
  await expect(page.locator('.draft-pair del')).toHaveCount(0)
  await expect(page.locator('.draft-pair ins')).toContainText('JUnit')
  await button(page, '编辑').click()
  await expect(page.locator('#edit-evidence')).toHaveValue(revised)
  await page.locator('#edit-evidence').fill(after)
  await button(page, '保存到草稿').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(after)
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 790 })
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1)
  }
  const download = async (kind: 'Word' | 'TXT') => {
    const pending = page.waitForEvent('download')
    await button(page, '下载 ' + kind).click()
    const output = await pending
    expect(output.suggestedFilename()).toBe('JobFit-简历草稿.' + (kind === 'Word' ? 'docx' : 'txt'))
    return readFile(await output.path())
  }
  expect((await download('TXT')).toString('utf8')).toBe('\ufeff' + after)
  const file = await download('Word')
  const xml = strFromU8(unzipSync(file)['word/document.xml'])
  expect(xml).toContain('输入校验 &amp; 边界 &lt;T&gt;')
  expect(xml).not.toContain(jd)
  expect(xml).not.toContain('补充独立完成')
  await button(page, '还原').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(cv)
  await page.reload()
  await page.getByLabel('读取整份简历').setInputFiles({
    name: 'return.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: file,
  })
  await expect(page.locator('#analysis-cv')).toHaveValue(after)
  await expect(page.locator('#analysis-job')).toHaveValue('')
  expect(requests).toHaveLength(1)
})

test('用修改稿重新核对前单独确认，第二次仅发送新版，按相同岗位要求对比并以新稿继续', async ({
  page,
}) => {
  const requests = await simulateAnalysis(page)
  await button(page, '用修改稿再核对').click()
  const check = page.locator('.analysis-confirm input')
  const send = button(page, '确认发送并分析')
  await expect(page.locator('#analysis-cv')).toHaveValue(revised)
  await expect(page.locator('#analysis-job')).toHaveValue(jd)
  await expect(check).not.toBeChecked()
  await expect(send).toBeDisabled()
  await check.check()
  await button(page, '改用上次原稿').click()
  await expect(check).not.toBeChecked()
  await expect(page.locator('#analysis-cv')).toHaveValue(cv)
  await button(page, '改用修改稿').click()
  await expect(check).not.toBeChecked()
  expect(requests).toHaveLength(1)
  await check.check()
  await send.click()
  const comparison = page.locator('.review-comparison')
  await expect(comparison.locator('summary')).toContainText('判断变化 1 项')
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual({ resume: revised, posting: jd, source: 'description', confirmed: true })
  await comparison.locator('summary').click()
  const versions = comparison.locator('.comparison-pair > div')
  await expect(versions.first()).toContainText('有相关线索')
  await expect(versions.first()).toContainText(cv)
  await expect(versions.last()).toContainText('有实践描述')
  await expect(versions.last()).toContainText(revised)
  for (const width of [1366, 740, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1)
  }
  await button(page, '查看草稿').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(revised)
  await expect(page.locator('.draft-row')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('#analysis-cv')).toHaveValue('')
  await expect(comparison).toHaveCount(0)
  expect(requests).toHaveLength(2)
})

test('未导出的草稿可以取消离开，下载后正常切换页面，新修改和清空分别受到保护', async ({ page }) => {
  const requests = await simulateAnalysis(page)
  const jobs = page.getByRole('link', { name: '岗位发现', exact: true })
  const messages: string[] = []
  let discard = false
  page.on('dialog', async (d) => {
    messages.push(d.message())
    if (discard) await d.accept()
    else await d.dismiss()
  })
  await jobs.click()
  await expect(page).toHaveURL(/#\/review$/)
  expect(messages).toHaveLength(1)
  await expect(page.locator('.analysis-draft')).toHaveValue(revised)
  const file = page.waitForEvent('download')
  await button(page, '下载 TXT').click()
  await file
  await button(page, '编辑').click()
  await page.locator('#edit-evidence').fill(revised + '补充验证过程。')
  await button(page, '保存到草稿').click()
  await jobs.click()
  expect(messages).toHaveLength(2)
  await button(page, '清空本次').click()
  expect(messages.at(-1)).toContain('还有未留存')
  await expect(page.locator('.analysis-draft')).toHaveValue(/补充验证过程/)
  const second = page.waitForEvent('download')
  await button(page, '下载 Word').click()
  await second
  await jobs.click()
  await expect(page).toHaveURL(/#\/$/)
  expect(messages).toHaveLength(3)
  await page.getByRole('link', { name: 'AI 对照', exact: true }).click()
  await expect(page.locator('#analysis-cv')).toHaveValue('')
  await page.locator('#analysis-cv').fill(revised)
  await page.locator('#analysis-job').fill(jd)
  await page.locator('.analysis-confirm input').check()
  discard = true
  await button(page, '清空本次').click()
  await expect(page.locator('#analysis-cv')).toHaveValue('')
  await expect(page.locator('#analysis-job')).toHaveValue('')
  await expect(page.locator('.analysis-confirm input')).not.toBeChecked()
  await expect(button(page, '清空本次')).toHaveCount(0)
  expect(requests).toHaveLength(1)
})

test('岗位弹窗中按 Esc 可以保留正在输入的经历，换岗位原文核对后依旧提醒保留修改稿', async ({ page }) => {
  const requests = await simulateAnalysis(page, true)
  const messages: string[] = []
  let discard = false
  page.on('dialog', async (d) => {
    messages.push(d.message())
    if (discard) await d.accept()
    else await d.dismiss()
  })
  await button(page, '编辑').click()
  const edit = page.locator('#edit-evidence')
  await edit.fill(revised + '检查错误提示。')
  await page.keyboard.press('Escape')
  await expect.poll(() => messages.length).toBe(1)
  await expect(edit).toHaveValue(/错误提示/)
  await edit.fill(revised)
  await button(page, '返回草稿').click()
  await button(page, '用修改稿再核对').click()
  await page.locator('#analysis-job').fill(jd + '还需写接口测试。')
  await page.locator('.analysis-confirm input').check()
  await button(page, '确认发送并分析').click()
  await button(page, '查看草稿').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(revised)
  await button(page, '关闭').click()
  await expect(page.locator('.analysis-draft')).toHaveValue(revised)
  expect(messages).toHaveLength(2)
  discard = true
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(messages).toHaveLength(3)
  expect(requests).toHaveLength(2)
})
