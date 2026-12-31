import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import EvidenceReview from '../../src/components/EvidenceReview.vue'
import ReviewAnalysis from '../../src/components/ReviewAnalysis.vue'
import { options, user } from '../../src/state'
import { candidate, intern, optionsData, profile } from './fixtures'
import {
  makePreview,
  matchesPreview,
  sections,
  problem,
  requestFor,
  draftText,
  type Analysis,
  type Materials,
} from '../../src/review/analysis'
import * as files from '../../src/imports/readResume'

const terms = ['Java', 'Vue', 'Redis'].map((label) => ({ label, aliases: [] }))
const cv =
  '我用 Java 开发预约接口。\n另一个项目维护导航栏样式。\n对预约接口做并发测试，核对是否只生成一条记录。'
const jd = '使用 Java 编写并测试预约接口。\n有 Redis 经验优先。'
const access = { available: true, remaining: 3, model: 'fixture-model', version: 'analysis3' }
const board = {
  ...intern.job,
  skills: ['Java'],
  board: true,
  description: '任职要求提到　Java\n点击 https://example.invalid/full',
}
const saved = {
  ...candidate,
  id: 12,
  title: 'PRIVATE-CV',
  projectText: cv + '\n学号：202612342222\nQA-LOCAL-ONLY',
}
const sent: Materials = { resume: cv, posting: jd, source: 'description' }

function setup() {
  return mount(EvidenceReview, {
    props: { job: board, resume: saved },
    // A stable slot preserves child components on prop updates, like a real Teleport.
    global: { stubs: { teleport: { template: '<div><slot /></div>' } } },
  })
}
function report(): Analysis {
  const role = sections(jd),
    experience = sections(cv)
  return {
    model: access.model,
    version: access.version,
    remaining: 2,
    advice: {
      omitted: 0,
      items: [
        {
          target: role[0],
          point: 'Java',
          status: 'direct',
          evidence: [experience[0], experience[2]],
          action: 'join',
          tip: '先确认属于同一项目。',
        },
        {
          target: role[1],
          point: 'Redis',
          status: 'missing',
          evidence: [],
          action: 'skip',
          tip: '有实际经历时再补充。',
        },
      ],
    },
  }
}
const response = (object: unknown, status = 200) =>
  new Response(JSON.stringify(object), { status, headers: { 'content-type': 'application/json' } })
const mock = vi.fn()
beforeEach(() => {
  user.value = profile
  options.value = { ...optionsData, skillDictionary: terms }
  vi.stubGlobal('fetch', mock)
})
afterEach(() => {
  user.value = null
  options.value = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  mock.mockReset()
})
it('仅有站内基本信息或遮盖标记不能发送，保留自带岗位原文与单个技能', () => {
  const header = '职位　实习助理\n类型　实习\n学历　本科'
  for (const copy of [
    { ...sent, posting: header },
    { ...sent, source: 'summary' as const, posting: '职位　课程助理' },
    { ...sent, source: 'summary' as const, posting: header + '\n技能标签　［已隐去］、［已隐去］' },
    { ...sent, posting: '［已隐去］。' },
    { ...sent, resume: '［已隐去］\n[邮箱已隐藏] ｜ [手机号已隐藏]' },
  ]) {
    expect(problem(copy)).toContain('核对')
    expect(() => requestFor(copy, true)).toThrow()
  }
  for (const copy of [
    { ...sent, posting: header + '\n编写教案并组织活动。' },
    {
      ...sent,
      source: 'summary' as const,
      posting: '职位　后端开发。任职要求提到　Java、Redis。岗位职责提到　Vue',
    },
    { ...sent, posting: '学历 本科及以上，能撰写活动材料。' },
    { ...sent, source: 'summary' as const, posting: '职位　实习生\n职位名称提到　C++' },
    { ...sent, source: 'summary' as const, posting: '技能标签　C', resume: 'C' },
  ])
    expect(requestFor(copy, true)).toEqual({ ...copy, confirmed: true })
})

it('无标签的站内岗位直接填原文，不把职位、原文网址和来源信息拼进请求', async () => {
  mock.mockResolvedValueOnce(response(access))
  const empty = {
    ...board,
    title: '实习助理！欢迎报名',
    skills: [],
    description: '本次未识别到技能标签。',
    sourceUrl: 'https://example.invalid/recruit/42',
  }
  const w = mount(ReviewAnalysis, { props: { job: empty, resume: saved, localText: cv } })
  expect(makePreview(empty, saved, cv, '').posting).toBe('')
  await flushPromises()
  const check = w.get<HTMLInputElement>('.analysis-confirm input')
  const post = w.get<HTMLTextAreaElement>('#analysis-job')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(cv)
  expect(post.element.value).toBe('')
  expect(check.element.disabled).toBe(true)
  expect(w.text()).toContain('摘要里没有技能标签')
  expect(w.text()).not.toContain('使用岗位摘要')
  const link = w.get('.posting-guide a')
  expect(link.attributes('href')).toBe(empty.sourceUrl)
  expect(link.attributes('rel')).toContain('noreferrer')
  expect(link.attributes('target')).toBe('_blank')
  await post.setValue('编写教案并组织活动。')
  await check.setValue(true)
  expect(w.get<HTMLButtonElement>('.analysis-send .primary').element.disabled).toBe(false)
  await post.setValue('职位　助理\n类型　实习\n学历　本科')
  expect(check.element.checked).toBe(false)
  expect(check.element.disabled).toBe(true)
  expect(mock).toHaveBeenCalledTimes(1)
  await post.setValue(jd)
  await check.setValue(true)
  mock.mockResolvedValueOnce(response(report()))
  await w.get('.analysis-send .primary').trigger('click')
  await flushPromises()
  expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({ ...sent, confirmed: true })
  expect(mock).toHaveBeenCalledTimes(2)
  w.unmount()
})

it('不可信的来源网址不生成原文入口，保留有效摘要供核对', async () => {
  user.value = null
  const w = mount(ReviewAnalysis, {
    props: { job: { ...board, sourceUrl: 'http://example.invalid/' }, resume: saved },
  })
  expect(w.find('.posting-guide a').exists()).toBe(false)
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toContain('任职要求提到　Java')
  expect(mock).not.toHaveBeenCalled()
  w.unmount()
})

async function open(active: typeof access & { digest?: string } = access) {
  mock.mockResolvedValueOnce(response(active))
  const w = setup()
  await w.get('.analysis-entry').trigger('click')
  await flushPromises()
  await w.get('#analysis-cv').setValue(cv)
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  await w.get('#analysis-job').setValue(jd)
  return w
}
async function submit(w: ReturnType<typeof setup>) {
  await w.get('.analysis-confirm input').setValue(true)
  await w.get('.analysis-send .primary').trigger('click')
  await flushPromises()
}
async function completed() {
  const w = await open()
  mock.mockResolvedValueOnce(response(report()))
  await submit(w)
  return w
}

it('保存的简历只预填求职相关字段，完整临时简历和岗位原文不会混入默认材料', () => {
  const preview = makePreview(board, saved, '', '')
  expect(preview.resume).toContain('后端开发')
  expect(preview.resume).toContain('技能　Java、Vue 3')
  expect(preview.resume).toContain('并发测试')
  expect(preview.posting).toContain('任职要求提到　Java')
  expect(preview.source).toBe('summary')
  expect(JSON.stringify(preview)).not.toMatch(/PRIVATE-CV|202612|10000|广州|示例公司|example|https/)
  expect(makePreview(board, saved, cv, jd)).toEqual(sent)
  expect(requestFor({ ...sent, secret: 'not included' } as Materials, true)).toEqual({
    ...sent,
    confirmed: true,
  })
  expect(() => requestFor(sent, false)).toThrow()
  expect(problem({ ...sent, resume: 'A'.repeat(16001) })).toContain('截断')
  expect(problem({ ...sent, posting: 'x。'.repeat(241) })).toContain('最多')
  expect(problem({ ...sent, resume: '电话：13912340000' })).toContain('遮盖')
})

it('选中的内部名称在两份预览中一并遮盖，切换摘要再返回不会恢复原词', async () => {
  const w = await open()
  const field = w.get<HTMLTextAreaElement>('#analysis-cv')
  const job = w.get<HTMLTextAreaElement>('#analysis-job')
  await field.setValue('测试项目甲的经历。再次使用测试项目甲。')
  await job.setValue('需要熟悉测试项目甲。')
  await w.get('.analysis-confirm input').setValue(true)
  field.element.setSelectionRange(0, 5)
  await field.trigger('select')
  await w.get('.hide-selection').trigger('click')
  expect(field.element.value).toBe('［已隐去］的经历。再次使用［已隐去］。')
  expect(job.element.value).not.toContain('测试项目甲')
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  expect(job.element.value).toBe('需要熟悉［已隐去］。')
  expect(mock).toHaveBeenCalledTimes(1)
  w.unmount()
})

it('粘贴岗位时就地遮盖联系方式，编辑时不对外发送', async () => {
  const w = await open()
  const job = w.get<HTMLTextAreaElement>('#analysis-job')
  job.element.select()
  await job.trigger('paste', {
    clipboardData: { getData: () => '用 Java 编写接口。联系人：演示同学，13800138000。' },
  })
  expect(job.element.value).not.toMatch(/138|演示同学/)
  expect(job.element.value).toContain('Java')
  expect(mock).toHaveBeenCalledTimes(1)
  w.unmount()
})

it('缺证时只在主动展开后显示可供选择的其他经历', async () => {
  const w = await completed()
  const missing = w.findAll('.result-card')[1]
  expect(missing.text()).not.toContain('导航栏样式')
  await missing.get('.other-lines > button').trigger('click')
  expect(missing.text()).toContain('导航栏样式')
  await missing.findAll('.result-lines button')[1].trigger('click')
  expect(w.get<HTMLTextAreaElement>('#edit-evidence').element.value).toContain('导航栏样式')
  expect(mock).toHaveBeenCalledTimes(2)
  w.unmount()
})

it('已有引用时可以手动另选，修改与还原只作用于所选经历并保留原引用', async () => {
  const w = await completed()
  const pick = '.other-lines button[aria-expanded]'
  const search = '.line-search input'
  await w.findAll('.result-card')[0].get(pick).trigger('click')
  expect(w.findAll('.other-lines .result-lines button')).toHaveLength(1)
  await w.get(search).setValue('#1')
  expect(w.find('.other-lines .result-lines').exists()).toBe(false)
  await w.get(search).setValue('导航')
  await w.get('.other-lines .result-lines button').trigger('click')
  expect(w.text()).toContain('这是你另选的经历')
  expect(w.text()).not.toContain('先确认属于同一项目')
  expect(w.get<HTMLTextAreaElement>('#edit-evidence').element.value).toBe(cv.split('\n')[1])
  const update = '我在另一个项目维护了导航栏样式。'
  await w.get('#edit-evidence').setValue(update)
  await w.get('.analysis-buttons .primary').trigger('click')
  expect(w.get<HTMLInputElement>(search).element.value).toBe('导航')
  expect(w.get('.other-lines .result-lines').text()).toContain('草稿中已修改')
  expect(
    w
      .findAll('.result-card')[0]
      .findAll(':scope > .result-lines button')
      .map((b) => b.attributes('aria-label')),
  ).toEqual(['修改简历第 1 句', '修改简历第 3 句'])
  await w.get('.other-lines .result-lines button').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#edit-evidence').element.value).toBe(update)
  await w.get('.analysis-buttons .link').trigger('click')
  expect(w.text()).not.toContain('草稿中已修改')
  await w.findAll('.result-card')[1].get(pick).trigger('click')
  expect(w.findAll(search)).toHaveLength(1)
  expect(w.get<HTMLInputElement>(search).element.value).toBe('')
  expect(w.findAll('.other-lines .result-lines button')).toHaveLength(3)
  expect(mock).toHaveBeenCalledTimes(2)
  w.unmount()
})

it('在另一个要求中选中已合并的原句时编辑原组，不覆盖中间经历', async () => {
  const w = await completed()
  await w.get('.result-join').trigger('click')
  const value = '用 Java 实现预约并验证并发行为。'
  await w.get('#edit-evidence').setValue(value)
  await w.get('.analysis-buttons .primary').trigger('click')
  await w.findAll('.result-card')[1].get('.other-lines button').trigger('click')
  await w.get('.line-search input').setValue('#3')
  await w.get('.other-lines .result-lines button').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#edit-evidence').element.value).toBe(value)
  expect(w.get('.edit-original').text()).toContain('并发测试')
  expect(w.get('.edit-original').text()).not.toContain('导航栏')
  await w.get('.analysis-buttons .link').trigger('click')
  await w.get('.analysis-results .outline').trigger('click')
  expect(w.get<HTMLTextAreaElement>('.analysis-draft').element.value).toBe(cv)
  expect(mock).toHaveBeenCalledTimes(2)
  w.unmount()
})

it('未登录只做本机预览，没有任何请求', async () => {
  user.value = null
  const w = setup()
  await w.get('.analysis-entry').trigger('click')
  expect(w.text()).toContain('本机预览')
  expect(w.find('.analysis-send').exists()).toBe(false)
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).not.toContain('202612')
  expect(mock).not.toHaveBeenCalled()
  w.unmount()
})

it('确认后仅发送两份编辑后的副本，编辑会重置确认，重复点击只请求一次', async () => {
  const w = await open()
  expect(w.get('.analysis-send .primary').attributes('disabled')).toBeDefined()
  expect(mock).toHaveBeenCalledTimes(1)
  const box = w.get<HTMLInputElement>('.analysis-confirm input')
  await box.setValue(true)
  await w.get('#analysis-cv').setValue(cv + '\nqa_private@example.invalid')
  expect(box.element.checked).toBe(false)
  expect(box.attributes('disabled')).toBeDefined()
  await w.get('.analysis-privacy button').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).not.toContain('qa_private')
  await w.get('#analysis-cv').setValue(cv)
  await box.setValue(true)
  await w.get('#analysis-job').setValue(jd + ' ')
  expect(box.element.checked).toBe(false)
  await w.get('#analysis-job').setValue(jd)
  let release!: (value: Response) => void
  mock.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      release = resolve
    }),
  )
  await submit(w)
  expect(w.get('.analysis-send .primary').attributes('disabled')).toBeDefined()
  await w.get('.analysis-send .primary').trigger('click')
  expect(mock).toHaveBeenCalledTimes(2)
  const [url, init] = mock.mock.calls[1]
  expect(url).toMatch(/\/api\/review\/analysis$/)
  expect(init.method).toBe('POST')
  expect(JSON.parse(init.body)).toEqual({ ...sent, confirmed: true })
  expect(init.body).not.toMatch(/QA-LOCAL|2026|PRIVATE|demo_user|广州|example/)
  release(response(report()))
  await flushPromises()
  expect(w.findAll('.result-card')).toHaveLength(2)
  expect(w.findAll('.result-card')[0].text()).toContain('并发测试')
  expect(w.findAll('.result-card')[0].text()).not.toContain('导航栏')
  w.unmount()
})

it('引用相隔的两句并合并到草稿，保留无关段落，能从任意原句撤销整组合并', async () => {
  const w = await completed()
  await w.get('.result-join').trigger('click')
  const change = '用 Java 实现预约功能，编写并发测试核对同一时段的预约记录数。'
  await w.get('#edit-evidence').setValue(change)
  await w.get('.analysis-buttons .primary').trigger('click')
  await w.get('.analysis-results .outline').trigger('click')
  const current = () => w.get<HTMLTextAreaElement>('.analysis-draft').element.value
  expect(current().trim()).toBe(change + '\n另一个项目维护导航栏样式。')
  await w.get('.analysis-results .analysis-head .link').trigger('click')
  await w.get('[aria-label="修改简历第 3 句"]').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#edit-evidence').element.value).toBe(change)
  expect(w.get('.analysis-buttons .link').text()).toContain('撤销合并')
  await w.get('.analysis-buttons .link').trigger('click')
  await w.get('.analysis-results .outline').trigger('click')
  expect(current()).toBe(cv)
  expect(saved.projectText).toContain('QA-LOCAL')
  expect(mock).toHaveBeenCalledTimes(2)
  w.unmount()
})

it('草稿重新输入联系方式时需先遮盖，改写后可在草稿内二次编辑并还原', async () => {
  const w = await completed()
  await w.get('[aria-label="修改简历第 1 句"]').trigger('click')
  const field = () => w.get<HTMLTextAreaElement>('#edit-evidence')
  const save = () => w.get('.analysis-buttons .primary')
  await field().setValue('预约系统。联系我 qa-edit@example.invalid')
  expect(save().attributes('disabled')).toBeDefined()
  await w.get('.invalid .link').trigger('click')
  expect(field().element.value).not.toContain('qa-edit')
  expect(save().attributes('disabled')).toBeUndefined()
  await field().setValue('改'.repeat(16000))
  expect(save().attributes('disabled')).toBeDefined()
  await field().setValue('使用 Java 编写预约接口。')
  await save().trigger('click')
  await w.get('.analysis-results .outline').trigger('click')
  await w.get('.draft-row button').trigger('click')
  expect(w.get('.analysis-results .analysis-head button').text()).toContain('返回草稿')
  expect(field().element.value).toBe('使用 Java 编写预约接口。')
  await field().setValue('用 Java 编写预约接口并检查日期。')
  await save().trigger('click')
  await flushPromises()
  expect(w.get('.draft-pair').text()).toContain('检查日期')
  await w.findAll('.draft-row button')[1].trigger('click')
  expect(w.find('.draft-history').exists()).toBe(false)
  expect(w.get<HTMLTextAreaElement>('.analysis-draft').element.value).toBe(cv)
  expect(mock).toHaveBeenCalledTimes(2)
  w.unmount()
})

it('修改与复看均不扣费，重发需要重新授权，换材料清空结果', async () => {
  const w = await completed()
  await w.get('[aria-label="修改简历第 1 句"]').trigger('click')
  await w.get('#edit-evidence').setValue('QA-LOCAL-EDIT')
  await w.get('.analysis-buttons .primary').trigger('click')
  await w.get('.analysis-buttons .link').trigger('click')
  expect(w.get('.review-inputs').text()).toContain('粘贴的岗位原文')
  expect(w.get('.review-nav').text()).toContain('Redis')
  expect(w.get('.analysis-entry').text()).toContain('查看 AI 对照结果')
  await w.get('.analysis-entry').trigger('click')
  await w.get('.analysis-results .outline').trigger('click')
  expect(w.get<HTMLTextAreaElement>('.analysis-draft').element.value).toContain('QA-LOCAL-EDIT')
  expect(mock).toHaveBeenCalledTimes(2)
  await w.get('.analysis-results .analysis-head .link').trigger('click')
  mock.mockResolvedValueOnce(response(access))
  await w.findAll('.analysis-buttons .link')[1].trigger('click')
  await flushPromises()
  expect(w.get('.analysis-send .primary').attributes('disabled')).toBeDefined()
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(
    cv.replace('我用 Java 开发预约接口。', 'QA-LOCAL-EDIT'),
  )
  expect(w.get('.revision-preview').text()).toContain('已带入修改稿')
  await w.get('.analysis-confirm input').setValue(true)
  await w.get('.revision-preview .link').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(cv)
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  await w.get('.revision-preview .link').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toContain('QA-LOCAL-EDIT')
  await w.get('.analysis-head .link').trigger('click')
  await w.get('.analysis-buttons .link').trigger('click')
  await w.get('.review-target button').trigger('click')
  await w.get('#review-resume').setValue('只留一条新经历。')
  const discard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  await w.get('form').trigger('submit')
  expect(discard).toHaveBeenCalledOnce()
  expect(w.find('#review-resume').exists()).toBe(true)
  await w.get('form').trigger('submit')
  expect(w.get('.analysis-entry').text()).not.toContain('查看 AI 对照结果')
  expect(mock.mock.calls.filter(([, req]) => req.method === 'POST')).toHaveLength(1)
  w.unmount()
})

it('再次核对中途取消或模型失败时保留原结果和合并草稿，不会自动重发', async () => {
  const w = await completed()
  await w.get('.result-join').trigger('click')
  await w.get('#edit-evidence').setValue('预约接口经历合并后的说明。')
  await w.get('.analysis-buttons .primary').trigger('click')
  const current = '预约接口经历合并后的说明。\n另一个项目维护导航栏样式。'
  await w.get('.analysis-results .outline').trigger('click')
  for (const fail of [false, true]) {
    mock.mockResolvedValueOnce(response(access))
    await w.get('.draft-again button').trigger('click')
    await flushPromises()
    expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(current)
    expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
    if (fail) {
      mock
        .mockResolvedValueOnce(response({ message: '模型超时' }, 502))
        .mockResolvedValueOnce(response(access))
      await submit(w)
      expect(w.text()).toContain('模型超时')
      expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
    } else {
      await w.get('#analysis-job').setValue('另一份工作。')
      expect(w.get('.revision-preview').text()).toContain('单独分析')
    }
    await w.get('.analysis-head .link').trigger('click')
    expect(w.findAll('.result-card')).toHaveLength(2)
    await w.get('.analysis-results .outline').trigger('click')
    expect(w.get<HTMLTextAreaElement>('.analysis-draft').element.value).toBe(current)
  }
  const posts = mock.mock.calls.filter(([, req]) => req.method === 'POST')
  expect(posts).toHaveLength(2)
  expect(JSON.parse(posts[1][1].body)).toEqual({ ...sent, resume: current, confirmed: true })
  w.unmount()
})

it('绑定发送前显示的模型与版本，更新后保留预览、不自动重试，并要求重新确认', async () => {
  const before = { ...access, version: 'analysis6', digest: 'a'.repeat(64) }
  const current = { ...access, version: 'analysis10', digest: 'b'.repeat(64) }
  const w = await open(before)
  expect(w.get('.analysis-send').text()).toContain('提示词第 6 版')
  mock
    .mockResolvedValueOnce(response({ message: 'AI 分析版本已更新' }, 409))
    .mockResolvedValueOnce(response(current))
  await submit(w)
  expect(mock.mock.calls[1][1].headers['X-JobFit-Review-Version']).toBe(
    [before.model, before.version, before.digest].join('/'),
  )
  expect(mock).toHaveBeenCalledTimes(3)
  expect(w.text()).toContain('AI 分析版本已更新')
  expect(w.get('.analysis-send').text()).toContain('提示词第 10 版')
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(cv)
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toBe(jd)
  const next = { ...report(), version: current.version, digest: current.digest }
  expect(matchesPreview({ ...next, digest: before.digest }, sent, current)).toBe(false)
  expect(matchesPreview({ ...next, digest: undefined }, sent, current)).toBe(false)
  expect(matchesPreview({ ...next, advice: { ...next.advice, omitted: 6 } }, sent, current)).toBe(true)
  expect(matchesPreview({ ...next, advice: { ...next.advice, omitted: 7 } }, sent, current)).toBe(false)
  mock.mockResolvedValueOnce(response(next))
  await submit(w)
  expect(w.get('.analysis-foot').text()).toContain('提示词第 10 版')
  expect(mock.mock.calls[3][1].headers['X-JobFit-Review-Version']).toContain(current.digest)
  w.unmount()
})

it('第六版连同省略项最多八条，旧版本保留五条上限', () => {
  const result = report()
  const current = { ...access, version: 'analysis6' }
  result.advice.omitted = 3
  expect(matchesPreview(result, sent, access)).toBe(true)
  result.advice.omitted = 4
  expect(matchesPreview(result, sent, access)).toBe(false)
  result.version = current.version
  result.advice.omitted = 6
  expect(matchesPreview(result, sent, current)).toBe(true)
  result.advice.omitted = 7
  expect(matchesPreview(result, sent, current)).toBe(false)
})

it('拒绝错引、逆序、其他版本或无来源的回复，失败不自动重发', async () => {
  expect(matchesPreview(report(), sent, access)).toBe(true)
  const wrong = report()
  wrong.advice.items[0].evidence[0].end++
  expect(matchesPreview(wrong, sent, access)).toBe(false)
  const backwards = report()
  backwards.advice.items[0].evidence.reverse()
  expect(matchesPreview(backwards, sent, access)).toBe(false)
  expect(matchesPreview({ ...report(), version: 'different' }, sent, access)).toBe(false)
  const invented = report()
  invented.advice.items[1].point = '不存在的要求'
  expect(matchesPreview(invented, sent, access)).toBe(false)
  const w = await open()
  mock.mockResolvedValueOnce(response(wrong)).mockResolvedValueOnce(response(access))
  await submit(w)
  expect(w.text()).toContain('未显示本次结果')
  expect(w.get('.analysis-send .primary').attributes('disabled')).toBeDefined()
  expect(mock.mock.calls.filter(([, req]) => req.method === 'POST')).toHaveLength(1)
  w.unmount()
})

it('跨段证据保留空白及 UTF-16 偏移，多个编辑按原始位置应用', () => {
  const value = '📌 ' + cv.replaceAll('\n', '\n\n')
  expect(
    draftText({ sent: { ...sent, resume: value }, report: report(), edits: { 1: '甲。', 3: '乙。' } }),
  ).toEqual('甲。\n\n另一个项目维护导航栏样式。\n\n乙。')
})

it('读取本机文件会清除确认，只把脱敏文本放入预览，移除文件名', async () => {
  const w = await open()
  vi.spyOn(files, 'readResume').mockResolvedValue('姓名：虚构者\n我用 Java 开发接口。\n138 0013 8000')
  await w.get('.analysis-confirm input').setValue(true)
  const f = w.get<HTMLInputElement>('[aria-label="读取整份简历"]')
  Object.defineProperty(f.element, 'files', { value: { item: () => new File(['x'], 'file_name.docx') } })
  await f.trigger('change')
  await flushPromises()
  const value = w.get<HTMLTextAreaElement>('#analysis-cv').element.value
  expect(value).toContain('开发接口')
  expect(value).not.toMatch(/138|虚构者|file_name/)
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  expect(mock).toHaveBeenCalledTimes(1)
  w.unmount()
})
it('额度耗尽或无权限的账号不能点击发送', async () => {
  for (const data of [
    { ...access, remaining: 0 },
    { ...access, available: false },
  ]) {
    mock.mockResolvedValueOnce(response(data))
    const w = setup()
    await w.get('.analysis-entry').trigger('click')
    await flushPromises()
    expect(w.find('.analysis-send').exists()).toBe(false)
    w.unmount()
  }
  expect(mock.mock.calls.every(([, req]) => req.method === 'GET')).toBe(true)
})
it('关闭时停止等待，模型超时后不自动重试', async () => {
  const w = await open()
  mock
    .mockResolvedValueOnce(response({ message: '模型暂时不可用' }, 502))
    .mockResolvedValueOnce(response(access))
  await submit(w)
  expect(w.text()).toContain('模型暂时不可用')
  const signal = mock.mock.calls[1][1].signal
  w.unmount()
  expect(signal.aborted).toBe(true)
  expect(mock.mock.calls.filter(([, req]) => req.method === 'POST')).toHaveLength(1)
})

const warningsActive = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
it('首次对照返回时使用编辑后的材料，保留手动遮盖，清除上次同意', async () => {
  const w = await open()
  const text = '甲项目用 Redis 开发了缓存。'
  const area = w.get<HTMLTextAreaElement>('#analysis-cv')
  await area.setValue(text)
  await w.get('#analysis-job').setValue('甲项目必须熟悉 Redis。')
  area.element.setSelectionRange(0, 3)
  await area.trigger('select')
  await w.get('.hide-selection').trigger('click')
  await w.get('.analysis-confirm input').setValue(true)
  await w.get('.analysis-head .link').trigger('click')
  expect(w.get('.review-inputs').text()).toContain('粘贴的岗位原文')
  expect(w.get('.review-item').text()).toContain('Redis')
  expect(w.text()).not.toContain('甲项目')
  expect(warningsActive()).toBe(true)
  await w.get('.analysis-entry').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(
    '［已隐去］用 Redis 开发了缓存。',
  )
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toBe('［已隐去］必须熟悉 Redis。')
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toContain('任职要求提到　Java')
  await w.get('.analysis-head .link').trigger('click')
  expect(w.get('.review-inputs').text()).toContain('岗位技能标签')
  expect(w.get('.review-nav').text()).not.toContain('Redis')
  expect(w.get('.review-nav').text()).toContain('Java')
  await w.get('.analysis-entry').trigger('click')
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toBe('［已隐去］必须熟悉 Redis。')
  expect(mock.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
  w.unmount()
  expect(warningsActive()).toBe(false)
})
it('本地核对只看修改后摘要中仍可见的技能，不把标题当要求', async () => {
  user.value = null
  const w = setup()
  await w.get('.analysis-entry').trigger('click')
  await w
    .get('#analysis-job')
    .setValue('职位　Java 工程师\n任职要求提到　［已隐去］、Redis\n岗位职责提到　Redis')
  await w.get('.analysis-head .link').trigger('click')
  expect(w.get('.review-inputs').text()).toContain('岗位技能标签')
  expect(w.get('.review-nav').text()).not.toContain('Java')
  expect(w.get('.review-nav').text()).toContain('Redis')
  expect(w.get('.review-summary').text()).toContain('共 1 项')
  expect(w.get('.review-item').text()).toContain('岗位职责')
  expect(w.get('.review-item').text()).toContain('任职要求')
  expect(mock).not.toHaveBeenCalled()
})

it('更换本地材料可取消，确认后清除暂存预览和隐藏的岗位原文', async () => {
  const w = await open()
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  await w.get('.analysis-head .link').trigger('click')
  await w.get('.review-target button').trigger('click')
  await w.get('#review-resume').setValue('另一份材料。')
  const discard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  await w.get('form').trigger('submit')
  expect(discard).toHaveBeenCalledOnce()
  expect(w.find('#review-resume').exists()).toBe(true)
  await w.get('form').trigger('submit')
  expect(warningsActive()).toBe(false)
  mock.mockResolvedValueOnce(response(access))
  await w.get('.analysis-entry').trigger('click')
  await flushPromises()
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe('另一份材料。')
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toBe('')
  expect(mock.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
})

it('未填完的预览在弹窗内保留，取消关闭后能回到原来的输入', async () => {
  user.value = null
  const w = setup()
  await w.get('.analysis-entry').trigger('click')
  expect(warningsActive()).toBe(false)
  await w.get('#analysis-cv').setValue('')
  await w.get('.analysis-field:nth-child(2) button').trigger('click')
  await w.get('#analysis-job').setValue('我只填写了岗位原文。')
  await w.get('.analysis-head .link').trigger('click')
  expect(w.text()).toContain('继续编辑预览')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  await w.get('dialog').trigger('cancel')
  expect(confirm).toHaveBeenCalledOnce()
  expect(w.emitted('close')).toBeUndefined()
  await w.get('.analysis-entry').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe('')
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toBe('我只填写了岗位原文。')
  expect(mock).not.toHaveBeenCalled()
})

it('发送时关闭须先确认，取消后继续等待，失败保留材料且不自动重发', async () => {
  const w = await open()
  let release!: (response: Response) => void
  mock.mockReturnValueOnce(new Promise<Response>((resolve) => (release = resolve)))
  mock.mockResolvedValueOnce(response(access))
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  await submit(w)
  await w.get('dialog').trigger('cancel')
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('已发出'))
  expect(w.emitted('close')).toBeUndefined()
  expect(mock.mock.calls[1][1].signal.aborted).toBe(false)
  release(response({ message: '暂时不可用' }, 502))
  await flushPromises()
  expect(warningsActive()).toBe(true)
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(cv)
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  expect(mock.mock.calls.filter(([, req]) => req.method === 'POST')).toHaveLength(1)
})

it('编辑中和未留存时提醒，弹窗取消关闭后保留输入，复制成功后可以直接离开', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const w = await completed()
  expect(warningsActive()).toBe(false)
  await w.get('[aria-label="修改简历第 1 句"]').trigger('click')
  const edit = w.get<HTMLTextAreaElement>('#edit-evidence')
  expect(warningsActive()).toBe(false)
  await edit.setValue('我检查了每个预约时段。')
  expect(warningsActive()).toBe(true)
  await w.get('.analysis-results .analysis-head .link').trigger('click')
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(w.get<HTMLTextAreaElement>('#edit-evidence').element.value).toBe('我检查了每个预约时段。')
  await w.get('dialog').trigger('cancel')
  expect(w.emitted('close')).toBeUndefined()
  await w.get('.analysis-buttons .primary').trigger('click')
  await w.get('.analysis-results .outline').trigger('click')
  expect(warningsActive()).toBe(true)
  await w.get('.icon-btn').trigger('click')
  expect(w.emitted('close')).toBeUndefined()
  vi.stubGlobal('navigator', {
    clipboard: { writeText: vi.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce(undefined) },
  })
  await w.get('.draft-toolbar button').trigger('click')
  await flushPromises()
  expect(warningsActive()).toBe(true)
  await w.get('.draft-toolbar button').trigger('click')
  await flushPromises()
  expect(warningsActive()).toBe(false)
  await w.get('dialog').trigger('cancel')
  expect(w.emitted('close')).toHaveLength(1)
  expect(confirm).toHaveBeenCalledTimes(3)
  expect(mock).toHaveBeenCalledTimes(2)
  w.unmount()
})

it('替换未留存的草稿需要确认，拒绝替换时不发送、不丢失草稿，卸载后解除提醒', async () => {
  const w = await completed()
  const discard = vi.spyOn(window, 'confirm').mockReturnValue(false)
  await w.get('[aria-label="修改简历第 1 句"]').trigger('click')
  await w.get('#edit-evidence').setValue('我补充了一个实际步骤。')
  await w.get('.analysis-buttons .primary').trigger('click')
  mock.mockResolvedValueOnce(response(access))
  await w.findAll('.analysis-buttons .link')[1].trigger('click')
  await flushPromises()
  await w.get('#analysis-cv').setValue('另一份经历。')
  await submit(w)
  expect(discard).toHaveBeenCalledOnce()
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  expect(mock.mock.calls.filter(([, req]) => req.method === 'POST')).toHaveLength(1)
  await w.get('.analysis-head .link').trigger('click')
  await w.get('.analysis-results .outline').trigger('click')
  expect(w.get<HTMLTextAreaElement>('.analysis-draft').element.value).toContain('我补充了一个实际步骤。')
  expect(warningsActive()).toBe(true)
  w.unmount()
  expect(warningsActive()).toBe(false)
})
