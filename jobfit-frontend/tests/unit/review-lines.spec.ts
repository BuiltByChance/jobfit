import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import ReviewLines from '../../src/components/ReviewLines.vue'
import { sections, type ReviewSession } from '../../src/review/analysis'

const repeated = '为 C++ 项目接入 .NET 测试工具。'
const sent = {
  resume: ['📚 维护前端。', repeated, '完成 C# 桌面窗口。', repeated].join('\n'),
  posting: '开发桌面应用。',
  source: 'description' as const,
}
const session: ReviewSession = {
  sent,
  edits: { 2: '用 C++ 实现工具。', 4: '' },
  merged: [[2, 4]],
  report: { model: 'fixture', remaining: 1, version: 'analysis6', advice: { items: [], omitted: 0 } },
}
const lines = sections(sent.resume)

it('按关键词和原编号查找，不重排同文句，不把 C++ 等字符当成正则', async () => {
  const w = mount(ReviewLines, { props: { lines, session, query: '' } })
  const field = w.get('input')
  await field.setValue('  .NET  ｃ＋＋ ')
  expect(w.emitted('update:query')).toEqual([['  .NET  ｃ＋＋ ']])
  await w.setProps({ query: '  .NET  ｃ＋＋ ' })
  expect(w.get('[role="status"]').text()).toBe('2 句')
  const buttons = w.findAll('.result-lines button')
  expect(buttons[0].text()).toContain('草稿中已修改')
  expect(buttons[1].text()).toContain('草稿中已合并')
  expect(buttons[1].attributes('aria-describedby')).toBe(
    buttons[1].get('span:nth-child(2)').attributes('id'),
  )
  await buttons[1].trigger('click')
  expect(w.emitted('edit')).toEqual([[lines[3]]])
  await w.setProps({ query: '＃０４' })
  expect(w.findAll('.result-lines button')).toHaveLength(1)
  expect(w.get('.result-lines button').text()).toContain('第 4 句')
  await w.setProps({ query: '[.*' })
  expect(w.find('.result-lines').exists()).toBe(false)
  expect(w.get('[role="status"]').text()).toBe('未找到')
  await w.get('button[aria-label="清空查找内容"]').trigger('click')
  expect(w.emitted('update:query')?.at(-1)).toEqual([''])
  w.unmount()
})

it('从最长的简历里找到第 320 句，查找条件变化时回到列表开头', async () => {
  const resume = '编写接口。\n'.repeat(319) + '完成验证。'
  const long = { ...session, sent: { ...sent, resume }, edits: {}, merged: [] }
  const parts = sections(resume)
  const w = mount(ReviewLines, { props: { lines: parts, session: long, query: '' } })
  w.get('.result-lines').element.scrollTop = 1000
  await w.setProps({ query: '#320' })
  expect(w.get('.result-lines').element.scrollTop).toBe(0)
  await w.get('.result-lines button').trigger('click')
  expect(w.emitted('edit')).toEqual([[parts[319]]])
  await w.setProps({ query: '#321' })
  expect(w.find('.result-lines').exists()).toBe(false)
  w.unmount()
})

it('输入法确认不会跳走，回车定位结果，Esc 清空查找词', async () => {
  const w = mount(ReviewLines, { attachTo: document.body, props: { session, lines, query: '窗口' } })
  const field = w.get('input')
  field.element.focus()
  await field.trigger('keydown', { key: 'Enter', isComposing: true })
  expect(document.activeElement).toBe(field.element)
  await field.trigger('keydown', { key: 'Enter' })
  expect(document.activeElement).toBe(w.get('.result-lines button').element)
  expect(w.emitted('edit')).toBeUndefined()
  field.element.focus()
  await field.trigger('keydown', { key: 'Escape' })
  expect(w.emitted('update:query')).toEqual([['']])
  w.unmount()
})

it('普通证据列表不开启搜索，按传入的原句范围显示', () => {
  const w = mount(ReviewLines, { props: { lines: [lines[2]], session, label: 'C#' } })
  expect(w.find('input').exists()).toBe(false)
  expect(w.text()).not.toContain('C++')
  expect(w.get('button').attributes('aria-label')).toBe('C# · 修改简历第 3 句')
  w.unmount()
})
