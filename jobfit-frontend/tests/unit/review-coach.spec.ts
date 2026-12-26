import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import EvidenceReview from '../../src/components/EvidenceReview.vue'
import { options, user } from '../../src/state'
import { candidate, intern, optionsData, profile } from './fixtures'
import { compareEvidence, fromDescription } from '../../src/review/evidence'
import { previewFor, requestFor, matchesPreview, type Practice } from '../../src/review/coach'

const terms = [
  { label: 'Java', aliases: [] },
  { label: 'Redis', aliases: [] },
  { label: 'Vue', aliases: ['Vue.js'] },
  { label: 'Go', aliases: ['Golang'] },
]
const skill = 'Redis'
const access = { available: true, model: 'test-model', remaining: 3, version: 'v5' }
const answer: Practice = {
  model: access.model,
  version: access.version,
  remaining: 2,
  advice: {
    guide: 'cache',
    title: '缓存与数据结构',
    focus: '过期',
    verdict: 'team',
    evidence: ['E1'],
    scene: '商品库存使用临时缓存，设定有效时间。',
    question: '如何核对商品缓存过期前后的读取结果？',
    check: '记录到期前后的读值和缓存状态。',
    exercise: '对照键过期前后的结果。',
  },
}
function setup(text = '团队使用 Redis 缓存，QA-LOCAL-PRIVATE 我设计界面。') {
  return mount(EvidenceReview, {
    props: {
      job: { ...intern.job, skills: [skill], board: true, description: '任职要求提到　Redis' },
      resume: { ...candidate, skills: [], projectText: text },
    },
    global: { stubs: { teleport: true } },
  })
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
  mock.mockReset()
})
it('匿名预览完全留在浏览器，不请求模型或账号接口', async () => {
  user.value = null
  const w = setup()
  await w.get('.coach-entry').trigger('click')
  expect(w.text()).toContain('本地预览')
  expect(w.text()).toContain('E1 · 团队采用')
  expect(w.text()).not.toContain('QA-LOCAL')
  expect(w.find('.coach-actions .primary').exists()).toBe(false)
  expect(mock).not.toHaveBeenCalled()
  w.unmount()
})
it('只发白名单字段，保留本地原句编号，重复标签归并到同一技能', () => {
  const items = fromDescription('必须掌握 Java 或 Go。Vue.js 优先。', terms)
  const found = compareEvidence(
    items,
    { skills: ['Golang'], projectText: '前端工作。用 Golang 实现接口。用 Go 编写工具。计划学习 Vue3。' },
    terms,
  )
  const one = previewFor(found[0], terms)!
  expect(one.skill).toBe('Go')
  expect(one.clues[0].sentence).toBe(2)
  expect(requestFor(one)).toEqual({
    skill: 'Go',
    kind: 'required',
    confirmed: true,
    clues: [
      { signal: 'practice', topic: '接口' },
      { signal: 'tag', topic: '未细分' },
    ],
  })
  expect(previewFor(found[1], terms)?.skill).toBe('Vue')
  expect(previewFor({ ...found[0], skill: '陌生技能或原文' }, terms)).toBeUndefined()
  expect(previewFor({ ...found[0], status: 'conflict' }, terms)).toBeUndefined()
  expect(previewFor({ ...found[0], need: { ...found[0].need, kind: 'exempt' } }, terms)).toBeUndefined()
})
it('必须先确认，发送的内容不含原句、来源、联系方式和账号，选中的题目单独列在清单', async () => {
  mock.mockResolvedValueOnce(response(access)).mockResolvedValueOnce(response(answer))
  const w = setup()
  expect(mock).not.toHaveBeenCalled()
  await w.get('.coach-entry').trigger('click')
  await flushPromises()
  expect(mock).toHaveBeenCalledTimes(1)
  expect(mock.mock.calls[0][0]).toMatch(/review\/options$/)
  expect(mock.mock.calls[0][1].method).toBe('GET')
  expect(w.text()).toContain('还可用 3 次')
  expect(w.get<HTMLSelectElement>('.coach-clue select').element.value).toBe('未细分')
  await w.get('.coach-clue select').setValue('协作')
  await w.get('.coach-actions .primary').trigger('click')
  await flushPromises()
  const [url, init] = mock.mock.calls[1]
  expect(url).toMatch(/review\/question$/)
  expect(init.method).toBe('POST')
  expect(JSON.parse(init.body)).toEqual({
    skill: 'Redis',
    kind: 'mentioned',
    confirmed: true,
    clues: [{ signal: 'team', topic: '协作' }],
  })
  expect(w.text()).toContain(answer.advice.question)
  expect(w.text()).toContain('个人分工')
  expect(w.text()).toContain('简历第 1 句')
  await w.get('.coach-actions .outline').trigger('click')
  await w.get('.coach-actions .link').trigger('click')
  await w.get('.coach-entry').trigger('click')
  expect(w.text()).toContain('已加入清单')
  expect(mock).toHaveBeenCalledTimes(2)
  await w.get('.coach-actions .link').trigger('click')
  await w.get('.review-summary button').trigger('click')
  const text = w.get<HTMLTextAreaElement>('.review-list textarea').element.value
  expect(text).toContain('模拟练习')
  expect(text).toContain(answer.advice.question)
  expect(text).not.toContain('QA-LOCAL-PRIVATE')
  expect(localStorage.length).toBe(0)
  await w.get('.review-list .link').trigger('click')
  await w.get('.review-target button').trigger('click')
  await w.get('#review-resume').setValue('我使用 Redis 实现缓存。')
  await w.get('form').trigger('submit')
  expect(w.get('.coach-entry').text()).not.toContain('查看自测题')
  expect(w.get('.review-summary button').attributes('disabled')).toBeDefined()
  w.unmount()
})
it.each([
  { ...access, remaining: 0 },
  { ...access, available: false },
])('无权限或额度耗尽时不显示发送入口 %#', async (status) => {
  mock.mockResolvedValueOnce(response(status))
  const w = setup()
  await w.get('.coach-entry').trigger('click')
  await flushPromises()
  expect(w.find('.coach-actions .primary').exists()).toBe(false)
  expect(mock).toHaveBeenCalledTimes(1)
  await w.get('.coach-actions .link').trigger('click')
  expect(w.text()).toContain('团队经历')
  w.unmount()
})
it('不接收跨技能或跨版本的来源，不因失败再次扣费', async () => {
  mock
    .mockResolvedValueOnce(response(access))
    .mockResolvedValueOnce(
      response({
        ...answer,
        advice: { ...answer.advice, evidence: ['E7'] },
      }),
    )
    .mockResolvedValueOnce(response({ ...access, remaining: 2 }))
  const w = setup()
  await w.get('.coach-entry').trigger('click')
  await flushPromises()
  await w.get('.coach-actions .primary').trigger('click')
  await flushPromises()
  expect(w.text()).toContain('线索不一致')
  expect(w.text()).not.toContain(answer.advice.question)
  expect(mock.mock.calls.filter((c) => c[1].method === 'POST')).toHaveLength(1)
  expect(w.text()).toContain('还可用 2 次')
  const finding = compareEvidence(fromDescription('Redis', terms), candidate, terms)[0]
  const preview = previewFor(finding, terms)!
  const empty = { ...answer, advice: { ...answer.advice, verdict: 'missing' as const, evidence: [] } }
  expect(matchesPreview(empty, preview, finding, access)).toBe(true)
  expect(matchesPreview({ ...empty, version: 'v1' }, preview, finding, access)).toBe(false)
  w.unmount()
})
it('断开窗口会取消本地等待，连点只发一次生成请求', async () => {
  mock.mockResolvedValueOnce(response(access)).mockImplementationOnce(() => new Promise(() => {}))
  const w = setup()
  await w.get('.coach-entry').trigger('click')
  await flushPromises()
  const go = w.get('.coach-actions .primary')
  await Promise.all([go.trigger('click'), go.trigger('click')])
  expect(mock).toHaveBeenCalledTimes(2)
  expect(go.attributes('disabled')).toBeDefined()
  const signal = mock.mock.calls[1][1].signal as AbortSignal
  w.unmount()
  expect(signal.aborted).toBe(true)
})
it('服务失败时保留本地建议，不自动重发', async () => {
  mock
    .mockResolvedValueOnce(response(access))
    .mockResolvedValueOnce(response({ message: '练习未通过核对' }, 502))
    .mockResolvedValueOnce(response({ ...access, remaining: 0 }))
  const w = setup()
  await w.get('.coach-entry').trigger('click')
  await flushPromises()
  await w.get('.coach-actions .primary').trigger('click')
  await flushPromises()
  expect(w.text()).toContain('未通过核对')
  expect(w.text()).toContain('已用完')
  expect(mock.mock.calls.filter((c) => c[1].method === 'POST')).toHaveLength(1)
  await w.get('.coach-actions .link').trigger('click')
  expect(w.text()).toContain('团队经历')
  w.unmount()
})
