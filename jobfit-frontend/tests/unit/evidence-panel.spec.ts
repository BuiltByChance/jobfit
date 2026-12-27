import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import EvidenceReview from '../../src/components/EvidenceReview.vue'
import ReviewMaterials from '../../src/components/ReviewMaterials.vue'
import JobDetail from '../../src/components/JobDetail.vue'
import { options, authRevision } from '../../src/state'
import { candidate, intern, optionsData } from './fixtures'
import * as reader from '../../src/imports/readResume'

const job = {
  ...intern.job,
  board: true,
  skills: ['Java', 'Redis', 'Docker'],
  description: '任职要求提到　Java、Redis\n岗位职责提到　Docker',
}
const setup = (posting = job) =>
  mount(EvidenceReview, {
    props: { job: posting, resume: candidate },
    global: { stubs: { teleport: true } },
  })
beforeEach(() => {
  options.value = {
    ...optionsData,
    skillDictionary: ['Java', 'Docker', 'Redis', 'Go', 'Vue', 'Python'].map((label) => ({
      label,
      aliases: [],
    })),
  }
})
afterEach(() => {
  options.value = undefined
})

it('区分精简字段和岗位原句，支持按项切换、取消选择与清单复核', async () => {
  const w = setup()
  expect(w.get('.review-evidence').text()).toContain('任职要求')
  expect(w.get('.review-skill').text()).toContain('仅有标签')
  expect(w.get('.review-summary button').attributes('disabled')).toBeDefined()
  await w.get('[aria-label="下一项"]').trigger('click')
  expect(w.get('.review-skill').text()).toContain('Redis')
  await w.get('.review-actions .outline').trigger('click')
  expect(w.get('.review-actions .outline').attributes('aria-pressed')).toBe('true')
  await w.get('.review-summary button').trigger('click')
  expect(w.get<HTMLTextAreaElement>('.review-list textarea').element.value).toContain('Redis')
  expect(w.get<HTMLTextAreaElement>('.review-list textarea').element.value).not.toContain('Docker')
  await w.get('.review-list .link').trigger('click')
  await w.get('.review-actions .outline').trigger('click')
  expect(w.get('.review-summary button').attributes('disabled')).toBeDefined()
})
it('分析临时材料时不混入存量技能，不发网络请求，恢复默认材料时清除选择', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const w = setup()
  await w.get('.review-target button').trigger('click')
  await w.get('#review-resume').setValue('暂未使用 Java。我用 Go 编写日志工具，手机号 13800138000。')
  await w.get('#review-posting').setValue('使用 Java 或 Go 编写工具。Docker 优先。')
  await w.get('form').trigger('submit')
  expect(w.get('.review-quote').text()).toContain('使用 Java 或 Go 编写工具')
  expect(w.get('.review-skill').text()).toContain('有实践描述')
  expect(w.text()).not.toContain('13800138000')
  expect(w.text()).not.toContain('已填技能标签')
  await w.get('.review-actions .outline').trigger('click')
  await w.get('.review-target button').trigger('click')
  await w.get('#review-resume').setValue('')
  await w.get('#review-posting').setValue('')
  await w.get('form').trigger('submit')
  expect(w.get('.review-skill').text()).toContain('仅有标签')
  expect(w.get('.review-summary button').attributes('disabled')).toBeDefined()
  expect(fetch).not.toHaveBeenCalled()
  expect(localStorage.length).toEqual(0)
})
it('没有标签时可补贴正文，未命中词表时不制造结论', async () => {
  const w = setup({ ...job, skills: [] })
  await w.get('.review-empty button').trigger('click')
  await w.get('#review-posting').setValue('提供餐补，轮班制')
  await w.get('form').trigger('submit')
  expect(w.text()).toContain('原文中未识别到技能')
  expect(w.find('.review-actions').exists()).toBe(false)
})
it('本机核对把明确豁免单列，统计、导航和修改清单只含其余技能', async () => {
  const w = setup()
  await w.get('.review-target button').trigger('click')
  await w.get('#review-resume').setValue('我用 Docker 部署应用。')
  await w.get('#review-posting').setValue('熟悉 Java。无需 Docker 实战经验。')
  await w.get('form').trigger('submit')
  expect(w.get('.review-summary').text()).toContain('共 1 项，0 项有实践描述')
  expect(w.get('.review-nav').text()).not.toContain('Docker')
  expect(w.get('.review-exempt summary').text()).toContain('Docker')
  expect(w.get('.review-exempt').text()).toContain('第 2 句')
  expect(w.get('.review-exempt').text()).toContain('无需 Docker 实战经验')
  await w.get('.review-actions .outline').trigger('click')
  await w.get('.review-summary button').trigger('click')
  const text = w.get<HTMLTextAreaElement>('.review-list textarea').element.value
  expect(text).toContain('Java')
  expect(text).not.toContain('Docker')
  await w.get('.review-list .link').trigger('click')
  await w.get('.review-target button').trigger('click')
  await w.get('#review-posting').setValue('必须掌握 Docker。')
  await w.get('form').trigger('submit')
  expect(w.find('.review-exempt').exists()).toBe(false)
  expect(w.get('.review-summary').text()).toContain('共 1 项，1 项有实践描述')
  expect(w.get('.review-summary button').attributes('disabled')).toBeDefined()
})
it('只识别到明确豁免时仍能查原文并返回材料，不显示未识别或修改按钮', async () => {
  const w = mount(EvidenceReview, {
    props: {
      manual: { resume: '学习 Docker。', posting: '不要求 Docker 实战经验。', source: 'description' },
    },
    global: { stubs: { teleport: true } },
  })
  expect(w.text()).not.toContain('未识别到技能')
  expect(w.find('.review-actions').exists()).toBe(false)
  expect(w.find('.review-summary').exists()).toBe(false)
  expect(w.get<HTMLDetailsElement>('.review-exempt').element.open).toBe(true)
  expect(w.get('.review-exempt').text()).toContain('不要求 Docker 实战经验')
  await w.get('.review-target button').trigger('click')
  expect(w.emitted('close')).toHaveLength(1)
})
it('异步读取取消后迟到的内容不能覆盖用户编辑', async () => {
  let complete!: (value: string) => void
  vi.spyOn(reader, 'readResume').mockImplementation(
    () =>
      new Promise((r) => {
        complete = r
      }),
  )
  const w = mount(ReviewMaterials, {
    props: { localText: '本人材料', posting: '', currentName: '默认', hasChecklist: false },
  })
  const picker = w.get('input[type=file]')
  Object.defineProperty(picker.element, 'files', {
    value: { item: () => new File(['demo'], '材料.txt') },
  })
  await picker.trigger('change')
  await w.get('.material-header button').trigger('click')
  complete('故意迟到的结果')
  await flushPromises()
  expect(w.get<HTMLTextAreaElement>('#review-resume').element.value).toBe('本人材料')
})
it('复制失败时只选中清单，不复制原文、个人信息和完整文件', async () => {
  const clipboard = { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
  vi.stubGlobal('navigator', { clipboard })
  const w = setup()
  await w.get('.review-actions .outline').trigger('click')
  await w.get('.review-summary button').trigger('click')
  await w.get('.review-list .primary').trigger('click')
  await flushPromises()
  expect(clipboard.writeText).toHaveBeenCalledTimes(1)
  expect(clipboard.writeText.mock.calls[0][0]).not.toContain(candidate.projectText)
  expect(w.text()).toContain('请手动复制')
})
it('从岗位详情直接进 AI 预览，只带岗位摘要，不把示例简历当成用户材料', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const w = mount(JobDetail, {
    props: { item: { ...intern, job }, resume: candidate, saving: false },
    global: { stubs: { RouterLink: true, teleport: true } },
  })
  await w.get('.review-entry-ai').trigger('click')
  await vi.waitFor(() => expect(w.find('#analysis-job').exists()).toBe(true))
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toContain(
    '任职要求提到　Java、Redis',
  )
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe('')
  expect(fetch).not.toHaveBeenCalled()
})
it('在岗位切换或会话更新时关闭对照，对话框不带入下一份材料', async () => {
  const w = mount(JobDetail, {
    props: { item: { ...intern, job }, resume: candidate, saving: false },
    global: { stubs: { RouterLink: true, teleport: true } },
  })
  await w.get('.review-entry').trigger('click')
  await vi.waitFor(() => expect(w.find('.review-target').exists()).toBe(true))
  await w.setProps({ item: { ...intern, job: { ...job, id: 88 } } })
  expect(w.find('.review-target').exists()).toBe(false)
  await w.get('.review-entry').trigger('click')
  await flushPromises()
  expect(w.find('.review-target').exists()).toBe(true)
  authRevision.value++
  await nextTick()
  expect(w.find('.review-target').exists()).toBe(false)
})
