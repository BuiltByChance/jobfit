import { DOMWrapper, mount } from '@vue/test-utils'
import { it, expect, vi } from 'vitest'
import ReviewDesk from '../../src/views/ReviewDesk.vue'
import quality from '../../src/review/quality.json'

it('切换评测版本只展示固定案例，不发送输入，也不清空预览', async () => {
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('禁止请求'))
  const w = mount(ReviewDesk, { attachTo: document.body })
  try {
    const entry = w.get<HTMLTextAreaElement>('#analysis-cv')
    await entry.setValue('我的临时预览')
    await w.get('.review-quality').trigger('click')
    const panel = new DOMWrapper(document.querySelector('dialog')!)
    expect(panel.text()).not.toContain('我的临时预览')
    expect(panel.get('[aria-pressed="true"]').text()).toBe('第 ' + quality.published + ' 版')
    for (const v of quality.versions) {
      const button = panel
        .findAll('.versions button')
        .find((x) => x.text() === '第 ' + v.number + ' 版')!
      await button.trigger('click')
      expect(panel.get('[aria-pressed="true"]').text()).toBe('第 ' + v.number + ' 版')
      expect(panel.get('.summary strong').text()).toBe(v.both + ' / 61')
      expect(
        panel
          .get('tbody tr')
          .findAll('td')
          .map((cell) => cell.text()),
      ).toEqual(v.rounds.map((r) => r.complete + ' / 61'))
      expect(panel.find('.extra').exists()).toBe(!!v.transfer)
      expect(panel.get('.example').text()).toContain(
        [6, 9].includes(v.number) ? 'AI 问答' : v.number === 8 ? '用 Git' : '容器编排',
      )
      expect(panel.get('footer').text()).toContain(v.digest.slice(0, 8))
    }
    await panel.get('button[aria-label="关闭"]').trigger('click')
    expect(document.querySelector('dialog')).toBeNull()
    expect(entry.element.value).toBe('我的临时预览')
    expect(network).not.toHaveBeenCalled()
  } finally {
    w.unmount()
    network.mockRestore()
  }
})
