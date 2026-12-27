import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import ReviewDraft from '../../src/components/ReviewDraft.vue'
import { draftText, sections, type ReviewSession } from '../../src/review/analysis'
import { changedSpan, changes, saveChange, restoreChange } from '../../src/review/draft'
import { readDocx } from '../../src/imports/readDocx'
import { validateText } from '../../src/imports/readResume'
import { draftDocx } from '../../src/review/word'

const original = '项目经历\n  开发接口。完善文档！\n\n其他项目。\n编写测试。\n'
const initial: ReviewSession = {
  sent: { resume: original, posting: '需要熟悉 Java。', source: 'description' },
  report: { model: 'fixture', version: 'analysis4', remaining: 2, advice: { items: [], omitted: 0 } },
  edits: {},
}
const refs = sections(original)

it('合并句子按一组对比，允许从草稿进入编辑、还原和返回', async () => {
  const session = saveChange(initial, [refs[1], refs[4]], '开发并测试接口。')
  const w = mount(ReviewDraft, { props: { session } })
  expect(w.findAll('.draft-history article')).toHaveLength(1)
  expect(w.get('.draft-row').text()).toContain('第 2、5 句合并')
  const pair = w.findAll('.draft-pair p')
  expect(pair[0].element.textContent).toBe('开发接口。\n编写测试。')
  expect(pair[1].element.textContent).toBe('开发并测试接口。')
  expect(w.get('.draft-pair ins').text()).toContain('并测试')
  expect(w.get<HTMLTextAreaElement>('.analysis-draft').element.value).toBe(
    '项目经历\n  开发并测试接口。完善文档！\n\n其他项目。\n',
  )
  expect(w.text()).not.toContain('需要熟悉 Java')
  await w.get('.draft-row button').trigger('click')
  expect(w.emitted('edit')).toEqual([[2]])
  await w.findAll('.draft-row button')[1].trigger('click')
  const next = w.emitted<[ReviewSession]>('save')![0][0]
  expect(draftText(next)).toBe(original)
  await w.setProps({ session: next })
  expect(w.find('.draft-history').exists()).toBe(false)
  await w.get('.analysis-head button').trigger('click')
  expect(w.emitted('back')).toHaveLength(1)
  w.unmount()
})

it('合并后只保留首句也能恢复，撤销不会抹掉其他编辑或破坏原始分隔符', () => {
  const pair = [refs[1], refs[4]]
  const base = saveChange(initial, [refs[3]], '独立项目。')
  const once = saveChange(base, pair, '接口与测试。')
  const next = saveChange(once, pair, '开发接口。')
  expect(next.merged).toEqual([[2, 5]])
  expect(changes(next).map((item) => item.ids)).toEqual([[2, 5], [4]])
  expect(draftText(next)).toBe('项目经历\n  开发接口。完善文档！\n\n独立项目。\n')
  expect(draftText(restoreChange(next, 5))).toBe(draftText(base))
  expect(draftText(once)).toContain('接口与测试。')
  expect(draftText(saveChange(base, [refs[3]], '其他项目。'))).toBe(original)
  expect(initial.edits).toEqual({})
  expect(draftText(initial)).toBe(original)
  expect(saveChange(initial, [], '空')).toBe(initial)
  expect(saveChange(initial, pair, ' ')).toBe(initial)
})

it('高亮保留两端相同部分，正确处理纯插入、纯删除和成对代理字符', () => {
  expect(changedSpan('提交。', '提交测试。')).toEqual({
    prefix: '提交',
    removed: '',
    added: '测试',
    suffix: '。',
  })
  expect(changedSpan('提交测试。', '提交。')).toEqual({
    prefix: '提交',
    removed: '测试',
    added: '',
    suffix: '。',
  })
  expect(changedSpan('结果😀好', '结果😄好')).toEqual({
    prefix: '结果',
    removed: '😀',
    added: '😄',
    suffix: '好',
  })
  expect(changedSpan('相同', '相同')).toEqual({ prefix: '相同', removed: '', added: '', suffix: '' })
})

it('Word 草稿只含基础文档部件，中文、小于号、换行与表情均可重新读取', () => {
  const content = '项目经历\n预约 & 排期 <T> 📝\n\n  Java\tJUnit </w:t><w:instrText>文本'
  const bytes = draftDocx(content)
  const files = unzipSync(bytes)
  expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml'])
  expect(strFromU8(files['_rels/.rels'])).not.toContain('External')
  const xml = strFromU8(files['word/document.xml'])
  expect(xml).toContain('预约 &amp; 排期 &lt;T&gt;')
  expect(xml).toContain('<w:keepNext/>')
  expect(xml).not.toContain('<w:instrText>')
  expect(validateText(readDocx(bytes))).toBe(content.replace('\t', ' '))
  for (const bad of ['', ' \n ', 'x\u0001', '\uD83D', '\uFFFF', '文'.repeat(60001)])
    expect(() => draftDocx(bad)).toThrow()
})

it('异常草稿存在联系方式时禁止直接复制与下载', () => {
  const w = mount(ReviewDraft, {
    props: { session: { ...initial, edits: { 2: 'qa-only@example.invalid' } } },
  })
  expect(w.get('[role=alert]').text()).toContain('个人信息')
  expect(w.findAll('.draft-toolbar button[disabled]')).toHaveLength(3)
  w.unmount()
})

it('剪贴板仅接收草稿全文，拒绝访问时提示手动复制', async () => {
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error())
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const w = mount(ReviewDraft, { props: { session: initial } })
  const copy = w.get('.draft-toolbar button')
  await copy.trigger('click')
  await flushPromises()
  expect(writeText).toHaveBeenCalledWith(original)
  expect(w.get('[role=status]').text()).toContain('已复制')
  await copy.trigger('click')
  await flushPromises()
  expect(w.get('[role=status]').text()).toContain('手动复制')
  w.unmount()
})

it('仅在点击后创建文件链接，用完撤回，下载失败仍可保留原稿', async () => {
  vi.useFakeTimers()
  const create = vi
    .fn()
    .mockReturnValueOnce('blob:local')
    .mockImplementationOnce(() => {
      throw Error()
    })
  const revoke = vi.fn()
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
  const w = mount(ReviewDraft, { props: { session: initial } })
  const txt = w.findAll('.draft-toolbar button')[1]
  expect(create).not.toHaveBeenCalled()
  await txt.trigger('click')
  expect(create.mock.calls[0][0].type).toBe('text/plain;charset=utf-8')
  expect(click).toHaveBeenCalledOnce()
  expect(w.get('[role=status]').text()).toContain('JobFit-简历草稿.txt')
  await vi.advanceTimersByTimeAsync(30000)
  expect(revoke).toHaveBeenCalledWith('blob:local')
  await txt.trigger('click')
  expect(w.get('[role=status]').text()).toContain('失败')
  expect(w.get<HTMLTextAreaElement>('.analysis-draft').element.value).toBe(original)
  expect(click).toHaveBeenCalledOnce()
  w.unmount()
})
