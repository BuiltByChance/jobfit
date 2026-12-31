import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { candidate, optionsData, profile } from './fixtures'
import { dialog, options, resumes, user } from '../../src/state'
import ReviewDesk from '../../src/views/ReviewDesk.vue'

const compose = () => mount(ReviewDesk, { global: { stubs: { teleport: true } } })
const net = vi.fn()
const access = () =>
  new Response(
    JSON.stringify({ available: true, remaining: 12, model: 'fixture', version: 'analysis4' }),
    { headers: { 'content-type': 'application/json' } },
  )
const own = '我用 Java 开发预约接口。'
const target = '使用 Java 开发接口。熟悉 Redis。'
it('主动清空需确认，取消保留材料，确认后不再显示或发送旧内容', async () => {
  const w = compose()
  const clear = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const before = w.get<HTMLTextAreaElement>('#analysis-cv')
  expect(w.find('.clear-review').exists()).toBe(false)
  await before.setValue(own)
  await w.get('#analysis-job').setValue(target)
  await w.get('.clear-review').trigger('click')
  expect(before.element.value).toBe(own)
  await w.get('.clear-review').trigger('click')
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe('')
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toBe('')
  expect(w.find('.clear-review').exists()).toBe(false)
  expect(clear).toHaveBeenCalledTimes(2)
  expect(net).not.toHaveBeenCalled()
})
beforeEach(() => {
  options.value = {
    ...optionsData,
    skillDictionary: ['Java', 'Redis', 'Docker'].map((label) => ({ label, aliases: [] })),
  }
  user.value = null
  vi.stubGlobal('fetch', net)
})
afterEach(() => {
  resumes.value = []
  user.value = null
  options.value = undefined
  dialog.value = null
  net.mockReset()
})

it('首次发送前的手工输入受离开保护，清空、登出和卸载均移除提醒', async () => {
  const warned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  const w = compose()
  expect(warned()).toBe(false)
  await w.get('#analysis-job').setValue(target)
  expect(warned()).toBe(true)
  await w.get('#analysis-job').setValue('')
  expect(warned()).toBe(false)
  await w.get('#analysis-cv').setValue(own)
  expect(warned()).toBe(true)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  await w.get('.clear-review').trigger('click')
  expect(warned()).toBe(false)
  net.mockImplementation(async () => access())
  user.value = profile
  await flushPromises()
  await w.get('#analysis-job').setValue(target)
  user.value = null
  await flushPromises()
  expect(warned()).toBe(false)
  await w.get('#analysis-job').setValue(target)
  w.unmount()
  expect(warned()).toBe(false)
  expect(net.mock.calls.every(([, request]) => request.method === 'GET')).toBe(true)
})

it('自带岗位从空白开始，访客无需注册即可本地核对，关闭后保留输入', async () => {
  const w = compose()
  const mine = w.get<HTMLTextAreaElement>('#analysis-cv')
  const posting = w.get<HTMLTextAreaElement>('#analysis-job')
  expect(mine.element.value).toBe('')
  expect(posting.element.value).toBe('')
  expect(w.find('.analysis-confirm').exists()).toBe(false)
  expect(w.get('.local-check button').attributes('disabled')).toBeDefined()
  await mine.setValue(own)
  await posting.setValue(target)
  await w.get('.local-check button').trigger('click')
  expect(w.get('.review-summary').text()).toContain('共 2 项')
  expect(w.get('.review-item').text()).toContain('我用 Java 开发预约接口')
  expect(w.get('.review-item').text()).not.toContain(candidate.projectText)
  expect(w.find('.analysis-entry').exists()).toBe(false)
  await w.get('.review-target button').trigger('click')
  expect(w.find('dialog').exists()).toBe(false)
  expect(mine.element.value).toBe(own)
  expect(posting.element.value).toBe(target)
  expect(net).not.toHaveBeenCalled()
})

it('访客登录后保留当前输入但不代为发送，切换已登录账号或退出清空材料', async () => {
  net.mockImplementation(async () => access())
  const w = compose()
  await w.get('#analysis-cv').setValue(own)
  await w.get('#analysis-job').setValue(target)
  await w.get('.analysis-notice button').trigger('click')
  expect(dialog.value).toBe('login')
  user.value = profile
  await flushPromises()
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe(own)
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  await w.get('.analysis-confirm input').setValue(true)
  await w.get('.local-check button').trigger('click')
  user.value = { ...profile, id: profile.id + 1 }
  await flushPromises()
  expect(w.find('dialog').exists()).toBe(false)
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe('')
  expect(w.get<HTMLTextAreaElement>('#analysis-job').element.value).toBe('')
  expect(w.get<HTMLInputElement>('.analysis-confirm input').element.checked).toBe(false)
  await w.get('#analysis-cv').setValue('第二位用户的材料')
  user.value = null
  await nextTick()
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe('')
  expect(net.mock.calls.map(([url, req]) => [url, req.method])).toEqual(
    Array(2).fill(['/api/review/options', 'GET']),
  )
})

it('仅主动选择时读取已保存简历并遮盖联系方式，不混入标题或示例简历', async () => {
  user.value = profile
  net.mockImplementation(async () => access())
  resumes.value = [
    { ...candidate, id: 22, title: '简历测试标题', projectText: own + '\nqa_case@example.invalid' },
  ]
  const w = compose()
  await flushPromises()
  expect(w.get<HTMLTextAreaElement>('#analysis-cv').element.value).toBe('')
  await w.get('.saved-source').setValue('22')
  const filled = w.get<HTMLTextAreaElement>('#analysis-cv').element.value
  expect(filled).toContain(own)
  expect(filled).not.toMatch(/qa_case|example|简历测试标题|一个练习项目/)
  expect(w.find('.saved-source').exists()).toBe(false)
  expect(net).toHaveBeenCalledTimes(1)
})
