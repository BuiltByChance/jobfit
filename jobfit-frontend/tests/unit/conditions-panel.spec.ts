import { it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ApplicationChecks from '../../src/components/ApplicationChecks.vue'
import { intern } from './fixtures'

const job = intern.job

it('没有条件片段时不占位，切换到有条件的岗位时只显示当前原句', async () => {
  const w = mount(ApplicationChecks, { props: { job } })
  expect(w.find('details').exists()).toBe(false)
  const first = { ...job, description: '<b>测试</b> 每周 4 天，实习 6 个月优先，时间可协商' }
  await w.setProps({ job: first })
  expect(w.get('summary').text()).toContain('实习时长、每周出勤')
  expect(w.get('.check-text').text()).toBe(first.description)
  expect(w.find('b').exists()).toBe(false)
  expect(w.findAll('mark').map((m) => m.text())).toEqual(['每周 4 天', '实习 6 个月'])
  const panel = w.get('details').element as HTMLDetailsElement
  panel.open = true
  await w.setProps({ job: { ...job, id: 33, description: '三年系统研发经验优先' } })
  expect(panel.open).toBe(false)
  expect(w.text()).not.toContain('每周')
  expect(w.text()).toContain('经验年限')
  await w.setProps({ job })
  expect(w.find('details').exists()).toBe(false)
})

it('长句保留每处命中和限定语，按原句独立展开并在换岗后复位', async () => {
  const paragraph = '💬'.repeat(260) + '每周三天即可' + '说明'.repeat(260) + '实习四个月优先' + '。'
  const description = paragraph + '在读即可' + '详情'.repeat(260)
  const w = mount(ApplicationChecks, { props: { job: { ...job, description } } })
  const excerpts = () => w.findAll('.check-text').map((s) => s.text())
  expect(excerpts()[0]).toContain('每周三天即可')
  expect(excerpts()[0]).toContain('实习四个月优先')
  expect(excerpts()[0]).not.toContain('�')
  expect(excerpts().every((s) => s.includes('…'))).toBe(true)
  await w.get('button').trigger('click')
  expect(w.get('button').attributes('aria-expanded')).toBe('true')
  expect(excerpts()[0]).toBe(paragraph.slice(0, -1))
  expect(excerpts()[1]).toContain('…')
  await w.get('button').trigger('click')
  expect(excerpts()[0]).toContain('…')
  await w.get('button').trigger('click')
  await w.setProps({ job: { ...job, id: 5, description } })
  expect(excerpts()[0]).toContain('…')
})
