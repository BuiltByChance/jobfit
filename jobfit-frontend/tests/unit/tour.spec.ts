import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AccountDialog from '../../src/components/AccountDialog.vue'
import TourGuide from '../../src/components/TourGuide.vue'
import ResumeFile from '../../src/components/ResumeFile.vue'
import { dialog, guidedDemo, user } from '../../src/state'
import * as reader from '../../src/imports/readResume'

const account = () => mount(AccountDialog, { global: { stubs: { teleport: true } } })
const resume = () => mount(ResumeFile, { props: { project: '原来的项目', skills: ['Java'] } })
beforeEach(() => {
  guidedDemo.value = true
  user.value = null
  dialog.value = 'login'
})
afterEach(() => {
  guidedDemo.value = false
  dialog.value = null
})

it('演练指南可以用原按钮展开和收起，包含选择实习岗的入口', async () => {
  const w = mount(TourGuide, { attachTo: document.body })
  const toggle = w.get('button')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  expect(w.get('ol').isVisible()).toBe(false)
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('true')
  expect(w.get('ol').isVisible()).toBe(true)
  expect(w.get('ol').text()).toContain('自建岗位')
  await toggle.trigger('click')
  expect(w.get('ol').isVisible()).toBe(false)
})

it('普通站点没有练习账号和练习简历按钮', () => {
  guidedDemo.value = false
  expect(account().text()).not.toContain('填写练习资料')
  expect(resume().text()).not.toContain('载入练习简历')
})

it('练习资料只填入本地表单，关闭窗口不会注册账号或写入本地存储', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  const w = account()
  await w.get('button.outline').trigger('click')
  expect(dialog.value).toBe('register')
  expect(w.get('[role=status]').text()).toContain('才会创建账号')
  expect(w.get<HTMLInputElement>('[autocomplete=username]').element.value).toMatch(/^tour_[a-f0-9]{8}$/)
  expect(w.get<HTMLInputElement>('[autocomplete=nickname]').element.value).toBe('小夏')
  expect(w.get<HTMLInputElement>('[type=password]').element.value.length).toBeGreaterThanOrEqual(8)
  await w.get('[aria-label=关闭]').trigger('click')
  expect(dialog.value).toBeNull()
  expect(request).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
})

it('已有手填账号时不显示填充按钮，切换注册模式仍保留输入', async () => {
  const w = account()
  await w.get('[autocomplete=username]').setValue('custom_01')
  expect(w.text()).not.toContain('填写练习资料')
  await w.get('.link').trigger('click')
  expect(w.get<HTMLInputElement>('[autocomplete=username]').element.value).toBe('custom_01')
  expect(w.text()).not.toContain('填写练习资料')
})

it('练习简历走本地文件读取流程，用户确认前不修改技能和经历', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  const read = vi.spyOn(reader, 'readResume').mockResolvedValue('负责 Docker 容器部署。')
  const w = resume()
  const start = w.findAll('button').find((item) => item.text() === '载入练习简历')!
  await start.trigger('click')
  await flushPromises()
  expect(read).toHaveBeenCalledOnce()
  expect(read.mock.calls[0][0].name).toBe('练习简历.txt')
  expect(w.get('.review').text()).toContain('Docker')
  expect(w.text()).not.toContain('载入练习简历')
  expect(w.emitted('update:skills')).toBeUndefined()
  expect(w.emitted('update:project')).toBeUndefined()
  expect(request).not.toHaveBeenCalled()
})
