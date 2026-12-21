import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import ResumeFile from '../../src/components/ResumeFile.vue'
import * as reader from '../../src/imports/readResume'

function setup(project = '原先的内容') {
  const w = mount(ResumeFile, { props: { project, skills: [] } })
  const input = w.get('input[type=file]')
  Object.defineProperty(input.element, 'files', {
    value: { item: () => new File(['demo'], 'demo.txt') },
  })
  return {
    w,
    load: async () => {
      await input.trigger('change')
      await flushPromises()
    },
  }
}

it('段落按原顺序追加，关闭预览不会删除已确认的表单内容', async () => {
  vi.spyOn(reader, 'readResume').mockResolvedValue('第一段\n第二段\n第三段')
  const { w, load } = setup()
  await load()
  const lines = w.findAll('.lines input')
  await lines[2]!.setValue(true)
  await lines[0]!.setValue(true)
  expect(w.emitted('update:project')).toBeUndefined()
  await w.get('.review button').trigger('click')
  expect(w.emitted('update:project')).toEqual([['原先的内容\n第一段\n第三段']])
  expect(w.get('[role=status]').text()).toContain('已追加 2 段')
  await w.get('button.plain').trigger('click')
  expect(w.find('.review').exists()).toBe(false)
  expect(w.emitted('update:project')).toHaveLength(1)
})
it('不能靠追加导入的段落绕过项目长度限制', async () => {
  vi.spyOn(reader, 'readResume').mockResolvedValue('新的项目经验')
  const { w, load } = setup('甲'.repeat(2999))
  await load()
  await w.get('.lines input').setValue(true)
  expect(w.get('.review button').attributes('disabled')).toBeDefined()
  expect(w.text()).toContain('超过上限')
  expect(w.emitted('update:project')).toBeUndefined()
})
it('取消后丢弃延迟到达的文件内容，下一次读失败时不泄露异常路径', async () => {
  let finish!: (text: string) => void
  vi.spyOn(reader, 'readResume')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    .mockRejectedValueOnce(new Error('secret-path'))
  const { w, load } = setup()
  await load()
  await w.get('button.plain').trigger('click')
  finish('上一份简历的内容')
  await flushPromises()
  expect(w.text()).not.toContain('上一份简历')
  await load()
  expect(w.get('[role=alert]').text()).toContain('读取失败')
  expect(w.text()).not.toContain('secret-path')
})
