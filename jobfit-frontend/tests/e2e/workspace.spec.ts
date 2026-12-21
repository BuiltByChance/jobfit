import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { textPdf } from './text-pdf'
import { strToU8, zipSync } from 'fflate'

const password = () => process.env.JOBFIT_E2E_PASSWORD!
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })
const list = (page: Page) => page.locator('.job-card')
const details = (page: Page) => page.locator('#job-detail')
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })
async function register(page: Page, account: string) {
  await button(page, '立即注册').click()
  await field(page, '账号').fill(account)
  await field(page, '昵称').fill('小夏')
  await page.locator('input[type=password]').fill(password())
  await button(page, '注册并登录').click()
  await expect(page.locator('.nickname')).toHaveText('小夏')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
async function login(page: Page, account: string) {
  await page.locator('.signin').click()
  await field(page, '账号').fill(account)
  await page.locator('input[type=password]').fill(password())
  await button(page, '登录').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
async function logout(page: Page) {
  await page.locator('.nickname').click()
  await button(page, '退出登录').click()
  await expect(page.locator('.signin')).toBeVisible()
  await expect(page.locator('.toast')).toContainText('已安全退出')
}
test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(list(page)).toHaveCount(6)
})

if (process.env.JOBFIT_E2E_PROXY) {
  test('代理通过 HTTPS 同源提供页面与接口，浏览器收到安全会话 Cookie', async ({ page }) => {
    const url = new URL(page.url())
    expect(url.protocol).toBe('https:')
    const response = await page.request.get('/api/session')
    expect(response.ok()).toBe(true)
    expect(new URL(response.url()).origin).toBe(url.origin)
    expect((await response.json()).csrfToken).toBeTruthy()
    const cookies = await page.context().cookies()
    expect(cookies.find((c) => c.name === 'JOBFIT_SESSION')).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    })
  })
}

test('示例简历的副本只增加 Docker 标签，匹配度从 90% 变为 100%，原件保持不变', async ({ page }) => {
  const findExample = async () => {
    await page.getByRole('searchbox').fill('云帆 Java')
    await button(page, '搜索').click()
    await expect(list(page)).toHaveCount(1)
    await expect(details(page).locator('h2')).toHaveText('Java 后端开发工程师')
  }
  await findExample()
  await expect(page.locator('.ring strong')).toHaveText('90%')
  await expect(page.locator('.skills .missing')).toContainText('Docker')
  await page.locator('.signin').click()
  await register(page, 'u_' + randomUUID().slice(0, 8))
  await link(page, '我的简历').click()
  await button(page, '从示例创建').click()
  await field(page, '技能标签').fill('Docker')
  await button(page, '保存并匹配').click()
  await expect(field(page, '选择匹配简历')).toBeVisible()
  await findExample()
  await expect(page.locator('.ring strong')).toHaveText('100%')
  await expect(page.locator('.skills .missing')).toHaveCount(0)
  await field(page, '选择匹配简历').selectOption('0')
  await expect(page.locator('.ring strong')).toHaveText('90%')
  await expect(page.locator('.skills .missing')).toContainText('Docker')
})

test('简历草稿只在本地识别，确认加入 Docker 并保存后才改变匹配度', async ({ page }) => {
  await page.locator('.signin').click()
  await register(page, 'u_' + randomUUID().slice(0, 8))
  await link(page, '我的简历').click()
  await button(page, '从示例创建').click()
  const text = '负责 Docker 部署，使用 JS 补充页面。尚未使用 Kubernetes。'
  const posted: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' || r.method() === 'PUT') posted.push(r.postData() || '')
  })
  await page.locator('dialog textarea').fill(text)
  await page.locator('.skill-hints summary').click()
  await expect(page.locator('.suggestion-list')).toContainText('负责 Docker 部署')
  await expect(page.locator('.suggestion-list')).not.toContainText('Kubernetes')
  await expect(page.locator('.tag-editor')).not.toContainText('Docker')
  await page.getByRole('checkbox', { name: '确认技能 Docker' }).check()
  await button(page, '加入已选技能（1）').click()
  await expect(page.locator('.tag-editor')).toContainText('Docker')
  await expect(page.locator('.tag-editor')).not.toContainText('JavaScript')
  expect(posted).toHaveLength(0)
  await button(page, '保存并匹配').click()
  await expect(field(page, '选择匹配简历')).toBeVisible()
  expect(posted.filter((x) => x.includes(text))).toHaveLength(1)
  await page.getByRole('searchbox').fill('云帆 Java')
  await button(page, '搜索').click()
  await expect(details(page).locator('h2')).toHaveText('Java 后端开发工程师')
  await expect(page.locator('.ring strong')).toHaveText('100%')
  await field(page, '选择匹配简历').selectOption('0')
  await expect(page.locator('.ring strong')).toHaveText('90%')
})

test('PDF、DOCX 和 TXT 本地预览，保存时仅包含本人选择的标签及段落', async ({ page }) => {
  await page.locator('.signin').click()
  await register(page, 'u_' + randomUUID().slice(0, 8))
  await link(page, '我的简历').click()
  await button(page, '从示例创建').click()
  const panel = page.locator('.local-file')
  const input = panel.locator('input[type=file]')
  const sent: string[] = []
  const origin = new URL(page.url()).origin
  page.on('request', (r) => {
    if (r.method() !== 'GET' || new URL(r.url()).origin !== origin) sent.push(r.postData() || r.url())
  })
  await input.setInputFiles({
    name: 'wrong.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('wrong'),
  })
  await expect(panel.getByRole('alert')).toContainText('格式不符')
  await input.setInputFiles({
    name: 'example.pdf',
    mimeType: 'application/pdf',
    buffer: textPdf('Built with Docker on Linux'),
  })
  await panel.locator('.skill-hints summary').click()
  await panel.getByRole('checkbox', { name: '确认技能 Docker' }).check()
  await panel.getByRole('button', { name: '加入已选技能（1）' }).click()
  await expect(page.locator('.tag-editor')).toContainText('Docker')
  await button(page, '清除预览').click()
  const word = zipSync({
    'word/document.xml': strToU8(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>通过 Playwright 检查页面。</w:t></w:r></w:p></w:body></w:document>',
    ),
  })
  await input.setInputFiles({
    name: 'test.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from(word),
  })
  await expect(panel).toContainText('通过 Playwright 检查页面')
  await button(page, '清除预览').click()
  await input.setInputFiles({
    name: 'demo.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('联系方式 demo@example.org\n维护发布流水线。\n不要保存这一行。'),
  })
  await panel.locator('.review > details summary').click()
  await expect(panel).toContainText('邮箱已隐藏')
  await expect(panel).not.toContainText('demo@example.org')
  await panel.getByRole('checkbox', { name: '维护发布流水线。' }).check()
  await button(page, '追加所选段落（1）').click()
  await button(page, '清除预览').click()
  await expect(page.locator('dialog textarea')).toHaveValue(/维护发布流水线/)
  expect(sent).toEqual([])
  await button(page, '保存并匹配').click()
  await expect(field(page, '选择匹配简历')).toBeVisible()
  expect(sent).toHaveLength(1)
  expect(JSON.parse(sent[0]).skills).toContain('Docker')
  expect(JSON.parse(sent[0]).projectText).toContain('维护发布流水线')
  expect(sent[0]).not.toMatch(/不要保存|联系方式|demo@example|Playwright|Built with|\.pdf|\.docx|\.txt/)
})

test('识别技能别名与复合查询，关键词命中和简历分数相互独立', async ({ page }) => {
  const run = async (text: string) => {
    await page.getByRole('searchbox').fill(text)
    await button(page, '搜索').click()
    await expect(page.locator('.browse')).toHaveAttribute('aria-busy', 'false')
  }
  await run('青禾 JS')
  await expect(list(page)).toHaveCount(1)
  await expect(page.locator('.search-hits')).toContainText('JavaScript')
  await expect(page.locator('.search-hits')).toContainText('JS')
  await expect(field(page, '岗位排序')).toHaveValue('relevance')
  await run('广州Java后端实习')
  await expect(details(page).locator('h2')).toHaveText('Java 开发实习生')
  await expect(page.locator('.ring strong')).toHaveText('83%')
  await expect(page.locator('.search-hits .hit')).toHaveCount(4)
  await field(page, '岗位排序').selectOption('match')
  await run('青禾 SpringBoot')
  await expect(page.locator('.search-hits')).toContainText('Spring Boot')
  await expect(page.locator('.ring strong')).toHaveText('83%')
  await expect(field(page, '岗位排序')).toHaveValue('match')
  await button(page, '清空关键词').click()
  await expect(page.locator('.search-hits')).toHaveCount(0)
})

test('公开演示库、翻页、组合筛选、评分依据和空结果恢复', async ({ page }) => {
  await expect(field(page, '岗位来源')).toHaveValue('sample')
  await expect(page.locator('.result-count')).toHaveText('24')
  await expect(details(page)).toContainText('虚构示例')
  await button(page, '下一页').click()
  await expect(button(page, '第 2 页')).toHaveAttribute('aria-current', 'page')
  await field(page, '城市').selectOption('广州')
  await field(page, '岗位方向').selectOption('后端开发')
  await field(page, '招聘类型').selectOption('实习')
  await page.getByRole('searchbox').fill('青禾 Java')
  await button(page, '搜索').click()
  await expect(list(page)).toHaveCount(1)
  await expect(details(page)).toContainText('Java 开发实习生')
  await expect(details(page)).toContainText('5–8K/月')
  await button(page, '评分明细').click()
  await expect(details(page)).toContainText('48 / 60')
  await expect(details(page)).toContainText('83 / 100')
  await button(page, '查看规则').click()
  await expect(page.getByRole('dialog')).toContainText('日薪')
  await page.keyboard.press('Escape')
  await field(page, '薪资范围').selectOption('DAY')
  await expect(page.getByText('没有符合条件的岗位')).toBeVisible()
  await field(page, '岗位排序').selectOption('salary')
  await field(page, '薪资范围').selectOption('UNKNOWN')
  await expect(field(page, '岗位排序')).toHaveValue('match')
  await button(page, '清空筛选').click()
  await expect(list(page)).toHaveCount(6)
  await expect(page.locator('.result-count')).toHaveText('24')
})

test('注册后接续收藏、管理多份简历、切换评分、退出后隔离并恢复会话', async ({ page }) => {
  const account = 'u_' + randomUUID().slice(0, 8)
  const title = await details(page).locator('h2').innerText()
  await button(page, '收藏').click()
  await register(page, account)
  await expect(button(page, '已收藏')).toBeVisible()
  await link(page, '我的简历').click()
  await button(page, '新建简历').click()
  await field(page, '简历名称').fill('实习版')
  await field(page, '目标岗位').fill('前端工程师')
  await field(page, '意向城市').fill('广州')
  await field(page, '期望月薪（元，0 表示不限）').fill('9000')
  const skills = field(page, '技能标签')
  await skills.fill('Vue,TS,CSS,Git')
  await skills.press('Enter')
  await skills.fill('Vitest')
  await button(page, '保存并匹配').click()
  await expect(field(page, '选择匹配简历').locator('option:checked')).toHaveText('实习版')
  await page.getByRole('searchbox').fill('白鹭 前端')
  await button(page, '搜索').click()
  await expect(page.locator('.ring strong')).toHaveText('100%')
  await field(page, '选择匹配简历').selectOption('0')
  await expect(page.locator('.ring strong')).toHaveText('64%')
  await link(page, '我的简历').click()
  await button(page, '编辑').click()
  await field(page, '简历名称').fill('毕业版')
  await button(page, '移除 Git').click()
  await button(page, '保存并匹配').click()
  await expect(field(page, '选择匹配简历').locator('option:checked')).toHaveText('毕业版')
  await page.reload()
  await expect(field(page, '选择匹配简历').locator('option:checked')).toHaveText('毕业版')
  await link(page, '我的简历').click()
  await button(page, '复制').click()
  await button(page, '保存并匹配').click()
  await expect(field(page, '选择匹配简历').locator('option')).toHaveCount(3)
  await page.locator('.nickname').click()
  await button(page, '个人资料').click()
  await field(page, '昵称').fill('小吴')
  await button(page, '保存修改').click()
  await expect(page.locator('.nickname')).toHaveText('小吴')
  await logout(page)
  await expect(field(page, '选择匹配简历')).toHaveCount(0)
  await page.goto('/#/admin')
  await expect(page.getByText('需要管理员权限')).toBeVisible()
  await login(page, account)
  await expect(page.locator('.nickname')).toHaveText('小吴')
  await expect(page.getByText('需要管理员权限')).toBeVisible()
  await page.locator('nav a[href="#/saved"]').click()
  await expect(details(page).locator('h2')).toHaveText(title)
  await button(page, '已收藏').click()
  await expect(page.getByText('还没有收藏岗位')).toBeVisible()
  await link(page, '我的简历').click()
  await button(page, '删除简历 毕业版 · 副本').click()
  await button(page, '确认删除').click()
  await expect(page.locator('.resume-card')).toHaveCount(2)
  await expect(page.locator('.resume-card').first()).toContainText('当前使用')
})

test('管理员发布、校验、编辑和下架自建岗位，保持示例记录不变', async ({ page }) => {
  await login(page, 'ui_admin')
  await link(page, '岗位管理').click()
  await button(page, '新增岗位').click()
  await field(page, '岗位名称').fill('测试用岗位')
  await field(page, '公司名称').fill('测试工作室')
  await field(page, '行业').fill('软件')
  await field(page, '岗位方向').fill('测试开发')
  await field(page, '工作城市').fill('广州、深圳')
  await field(page, '月薪下限（元）').fill('20000')
  await field(page, '技能标签').fill('Java、Git')
  await field(page, '岗位描述').fill('仅供自动化测试。')
  await button(page, '保存岗位').click()
  await expect(page.getByRole('alert')).toHaveText('薪资下限不能高于上限')
  await field(page, '月薪下限（元）').fill('10000')
  await button(page, '保存岗位').click()
  await expect(page.getByRole('table')).toContainText('测试用岗位')
  await button(page, '编辑').click()
  await field(page, '岗位名称').fill('更新用岗位')
  await button(page, '保存岗位').click()
  await expect(page.getByRole('table')).toContainText('更新用岗位')
  await link(page, '岗位发现').click()
  await expect(field(page, '岗位来源')).toHaveValue('sample')
  await field(page, '岗位来源').selectOption('custom')
  await field(page, '城市').selectOption('深圳')
  await expect(list(page)).toHaveCount(1)
  await expect(details(page)).toContainText('更新用岗位')
  await button(page, '收藏').click()
  await expect(button(page, '已收藏')).toBeVisible()
  await link(page, '岗位管理').click()
  await button(page, '删除').click()
  await button(page, '确认删除').click()
  await expect(page.getByText('暂时没有找到岗位')).toBeVisible()
  await expect(page.locator('.count')).toHaveCount(0)
  await link(page, '岗位发现').click()
  await expect(page.locator('.result-count')).toHaveText('24')
})

test('手机上从列表到详情可往返，无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const second = list(page).nth(1)
  const title = await second.locator('.card-title').innerText()
  await expect(details(page)).toBeHidden()
  await second.click()
  await expect(details(page).locator('h2')).toHaveText(title)
  await button(page, '评分明细').click()
  await expect(details(page).locator('.score-line')).toHaveCount(5)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await button(page, '返回岗位列表').click()
  await expect(second).toBeFocused()
  await page.setViewportSize({ width: 320, height: 660 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
