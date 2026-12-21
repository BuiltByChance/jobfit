import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import Pager from '../../src/components/Pager.vue'
import SkillField from '../../src/components/SkillField.vue'
import CompanyTile from '../../src/components/CompanyTile.vue'
import JobCard from '../../src/components/JobCard.vue'
import Modal from '../../src/components/Modal.vue'
import { intern } from './fixtures'

describe('Pager', () => {
  it('限制为五个页码，在首尾页禁用越界操作', async () => {
    const wrapper = mount(Pager, { props: { page: 1, size: 5, total: 46 } })
    expect(wrapper.get('[aria-label=上一页]').attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('button')).toHaveLength(7)
    await wrapper.get('[aria-label=下一页]').trigger('click')
    expect(wrapper.emitted('change')).toEqual([[2]])
    await wrapper.setProps({ page: 10 })
    expect(wrapper.get('[aria-current=page]').text()).toBe('10')
    expect(wrapper.get('[aria-label=下一页]').attributes('disabled')).toBeDefined()
    await wrapper.get('[aria-label=上一页]').trigger('click')
    expect(wrapper.emitted('change')?.at(-1)).toEqual([9])
    await wrapper.setProps({ page: 1, total: 5 })
    expect(wrapper.find('nav').exists()).toBe(false)
  })
})
function field(tags: string[] = []) {
  const skills = ref(tags)
  const wrapper = mount(SkillField, {
    props: {
      modelValue: skills.value,
      'onUpdate:modelValue': (v) => {
        skills.value = v
        void wrapper.setProps({ modelValue: v })
      },
    },
  })
  return { wrapper, skills, input: wrapper.get('input') }
}
describe('SkillField', () => {
  it('合并大小写和空格重复项，保留 Spring Boot，支持键盘删除', async () => {
    const { wrapper, input, skills } = field()
    await input.setValue(' Java，Spring Boot、springboot;JAVA, SQL ')
    await input.trigger('keydown', { key: 'Enter' })
    expect(skills.value).toEqual(['Java', 'Spring Boot', 'SQL'])
    expect(input.element.value).toBe('')
    await input.trigger('keydown', { key: 'Backspace' })
    await wrapper.get('[aria-label="移除 Java"]').trigger('click')
    expect(skills.value).toEqual(['Spring Boot'])
  })
  it('粘贴多行标签，单项输入在失去焦点时保存，中文选字不触发提交', async () => {
    const { input, skills } = field()
    await input.trigger('paste', { clipboardData: { getData: () => 'Vue\nDocker、Git' } })
    await input.setValue('中文')
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    expect(skills.value).toEqual(['Vue', 'Docker', 'Git'])
    await input.trigger('blur')
    expect(skills.value.at(-1)).toBe('中文')
  })
  it('超长或超过 30 项时保留原标签和输入，便于修正', async () => {
    const { wrapper, input, skills } = field(Array.from({ length: 29 }, (_, i) => String(i)))
    await input.setValue('X'.repeat(31))
    await input.trigger('blur')
    expect(wrapper.get('[role=alert]').text()).toContain('30 个字符')
    await input.setValue('Java,Python')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.get('[role=alert]').text()).toContain('30 个技能')
    expect(skills.value).toHaveLength(29)
    expect(input.element.value).toBe('Java,Python')
  })
})
describe('CompanyTile 和 JobCard', () => {
  it('图标是装饰，按公司稳定选择，允许传入样式', async () => {
    const w = mount(CompanyTile, { props: { company: '云帆科技' }, attrs: { class: 'mini' } })
    const first = w.html()
    expect(w.classes()).toContain('mini')
    expect(w.attributes('aria-hidden')).toBe('true')
    await w.setProps({ company: '极光智联' })
    expect(w.html()).not.toBe(first)
    await w.setProps({ company: '云帆科技' })
    expect(w.html()).toBe(first)
    await w.setProps({ company: '一家新公司' })
    expect(w.find('svg').exists()).toBe(true)
  })
  it('明确标示来源、收藏、匹配结果与计薪单位', async () => {
    const w = mount(JobCard, { props: { item: intern, active: true } })
    expect(w.get('button').attributes('aria-pressed')).toBe('true')
    expect(w.get('.money').text()).toBe('150–200 元/天')
    expect(w.get('.fit-badge').text()).toBe('76% 匹配')
    expect(w.find('.demo-tag').exists()).toBe(false)
    const job = { ...intern.job, sample: true, sourceUrl: null }
    await w.setProps({ item: { ...intern, job, saved: true }, active: false })
    expect(w.get('.demo-tag').text()).toBe('示例')
    expect(w.find('.saved-flag').exists()).toBe(true)
    await w.setProps({ item: { ...intern, job: { ...job, sample: false } } })
    expect(w.get('.demo-tag').text()).toBe('自建')
  })
})
it('Modal 正确聚焦，按取消和关闭发出事件，卸载回收原生对话框', async () => {
  const close = vi.fn()
  const w = mount(Modal, {
    props: { title: '输入信息', onClose: close },
    slots: { default: '<input data-autofocus />' },
  })
  const modal = document.querySelector('dialog')!
  expect(modal.open).toBe(true)
  expect(document.activeElement).toBe(modal.querySelector('input'))
  modal.querySelector('input')?.click()
  expect(close).not.toHaveBeenCalled()
  modal.querySelector('button')?.click()
  modal.dispatchEvent(new Event('cancel', { cancelable: true }))
  expect(close).toHaveBeenCalledTimes(2)
  w.unmount()
  expect(document.querySelector('dialog')).toBeNull()
})
