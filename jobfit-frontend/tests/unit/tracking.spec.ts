import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { nextTick } from 'vue'
import { user, dialog, options, resumes, feedback } from '../../src/state'
import {
  applicationPayload,
  applications,
  beijingToday,
  checkProgressDates,
  editor,
  findRecord,
  nextAction,
  openRecord,
  received,
  refreshRecords,
  removed,
  targetFor,
  targetForIndex,
  type Application,
  type Progress,
} from '../../src/tracking'
import TrackAction from '../../src/components/TrackAction.vue'
import ApplicationEditor from '../../src/components/ApplicationEditor.vue'
import ApplicationDesk from '../../src/views/ApplicationDesk.vue'
import { profile, optionsData, intern, response } from './fixtures'

const global = { stubs: { teleport: true, RouterLink: RouterLinkStub } }
const target = targetFor(intern.job)
const progress: Progress = {
  stage: 'APPLIED',
  resumeTitle: '研发一版',
  note: '准备演示',
  appliedOn: '2025-01-03',
  followUp: '2025-01-06',
}
const row: Application = { id: 42, revision: 3, ...target, ...progress }
const indexed = targetForIndex({
  id: 'sample3',
  title: target.title,
  company: target.company,
  cities: ['广州', '深圳'],
  kind: '实习',
  degree: '本科',
  requirements: '不应复制的任职要求',
  duties: '不应复制的职责',
  family: '后端开发',
  url: intern.job.sourceUrl!,
  seen: '2025-01-01',
  text_seen: '2024-12-31',
  deadline: '',
})
beforeEach(() => {
  user.value = null
  dialog.value = null
  applications.value = []
  editor.value = undefined
  options.value = optionsData
  resumes.value = []
  feedback.value = ''
})
it('普通岗位只发 ID，索引岗位只发必要字段，编辑只发版本和进度', () => {
  expect(applicationPayload(target, progress)).toEqual({ postingId: 3, progress })
  expect(applicationPayload(indexed, progress)).toEqual({
    listing: {
      title: target.title,
      company: target.company,
      city: '广州、深圳',
      jobType: '实习',
      sourceUrl: target.sourceUrl,
      deadline: null,
    },
    progress,
  })
  expect(applicationPayload(indexed, progress, row)).toEqual({ revision: 3, progress })
  expect(targetFor({ ...intern.job, sample: true, sourceUrl: null }).sourceType).toBe('SAMPLE')
  expect(targetFor({ ...intern.job, sourceUrl: null }).sourceType).toBe('CUSTOM')
  received(row)
  expect(findRecord(indexed)).toEqual(row)
  expect(findRecord({ ...indexed, sourceUrl: null })).toBeUndefined()
})
it('按北京时间比较提醒，待投递取更早时间，已结束不再提醒', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-02-28T16:20:00Z'))
  expect(beijingToday()).toBe('2026-03-01')
  expect(nextAction({ ...row, stage: 'PLANNED', deadline: '2025-01-02' })).toEqual({
    date: '2025-01-02',
    kind: '截止日',
  })
  expect(nextAction({ ...row, stage: 'PLANNED' })).toEqual({ date: '2025-01-06', kind: '跟进' })
  expect(nextAction({ ...row, stage: 'CLOSED' })).toBeNull()
  expect(nextAction({ ...row, followUp: null })).toBeNull()
  expect(checkProgressDates(progress, '2025-01-01')).toContain('不能晚于今天')
  expect(checkProgressDates({ ...progress, followUp: '2025-01-02' }, '2025-01-04')).toContain('不能早于')
})
it('登录后恢复原操作，从索引打开同链接的已有记录，退出便清空', async () => {
  const fetch = vi.fn(async () => response([row]))
  vi.stubGlobal('fetch', fetch)
  const w = mount(TrackAction, { props: { target: indexed } })
  await w.get('button').trigger('click')
  expect(dialog.value).toBe('login')
  expect(fetch).not.toHaveBeenCalled()
  dialog.value = 'register'
  user.value = profile
  dialog.value = null
  await flushPromises()
  expect(fetch).toHaveBeenCalledOnce()
  expect(editor.value?.existing).toEqual(row)
  expect(w.text()).toContain('已投递')
  expect(localStorage.length).toBe(0)
  user.value = null
  await nextTick()
  expect(w.text()).toContain('记录进度')
  expect(editor.value).toBeUndefined()
  expect(applications.value).toHaveLength(0)
})
it('关闭登录框后，下一次登录不再打开之前的投递表单', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await openRecord(target)
  dialog.value = null
  await nextTick()
  user.value = profile
  await flushPromises()
  expect(fetch).not.toHaveBeenCalled()
  expect(editor.value).toBeUndefined()
})
it('换账号后丢弃上一个账号尚未返回的结果，旧请求也不能盖过后续更改', async () => {
  let resolve!: (value: Response) => void
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>((ok) => (resolve = ok))),
  )
  user.value = profile
  const stale = refreshRecords()
  user.value = { ...profile, id: 13 }
  resolve(response([row]))
  expect(await stale).toBe(false)
  expect(applications.value).toHaveLength(0)
  const older = refreshRecords()
  removed(row.id)
  resolve(response([row]))
  expect(await older).toBe(false)
  expect(applications.value).toHaveLength(0)
})
it('新增需要手动保存，索引内容不会随输入过程发出', async () => {
  user.value = profile
  const fetch = vi.fn().mockResolvedValue(response({ ...row, ...indexed }, 201))
  vi.stubGlobal('fetch', fetch)
  editor.value = { target: indexed }
  const w = mount(ApplicationEditor, { props: { context: editor.value }, global })
  expect(w.text()).toContain('原文链接')
  expect(w.get('[aria-label=投递日期]').attributes('disabled')).toBeDefined()
  await w.get('select').setValue('APPLIED')
  await w.get('[aria-label=投递日期]').setValue('2025-01-03')
  await w.get('[aria-label=下次跟进]').setValue('2025-01-06')
  await w.get('input[list]').setValue('研发一版')
  await w.get('textarea').setValue(' 准备演示 ')
  expect(fetch).not.toHaveBeenCalled()
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(fetch.mock.calls[0][0]).toBe('/api/applications')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual(applicationPayload(indexed, progress))
  expect(editor.value).toBeUndefined()
  expect(applications.value[0].note).toBe('准备演示')
})
const retired = targetFor({ ...intern.job, board: true, id: 2 ** 52 + 7 })
it('填表时岗位移出，保留输入，只有明确确认后才按页面摘要记录', async () => {
  user.value = profile
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ message: '岗位不存在或已下架' }, 404))
    .mockResolvedValueOnce(response({ ...row, postingId: null, sourceType: 'INDEX' }, 201))
  vi.stubGlobal('fetch', fetch)
  editor.value = { target: retired }
  const w = mount(ApplicationEditor, { props: { context: editor.value }, global })
  await w.get('select').setValue('APPLIED')
  await w.get('[aria-label=投递日期]').setValue('2025-01-03')
  await w.get('[aria-label=下次跟进]').setValue('2025-01-06')
  await w.get('input[list]').setValue('研发一版')
  await w.get('textarea').setValue('准备演示')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(fetch).toHaveBeenCalledOnce()
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ postingId: retired.postingId, progress })
  expect(w.get('[role=alert]').text()).toContain('已移出')
  expect(w.text()).not.toContain('另一页面')
  expect(w.get('textarea').element.value).toBe('准备演示')
  await w.get('form').trigger('submit')
  expect(fetch).toHaveBeenCalledOnce()
  await w.get('textarea').setValue('修改后的备注')
  await w.get('.primary').trigger('click')
  await flushPromises()
  expect(fetch).toHaveBeenCalledTimes(2)
  const { title, company, city, jobType, sourceUrl, deadline } = retired
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    listing: { title, company, city, jobType, sourceUrl, deadline },
    progress: { ...progress, note: '修改后的备注' },
  })
  expect(findRecord(retired)?.id).toBe(row.id)
  expect(editor.value).toBeUndefined()
})
it('摘要确认前可取消关闭，另页已保存同一原文时不覆盖也不重复提交', async () => {
  user.value = profile
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ message: '已下架' }, 404))
    .mockResolvedValueOnce(response({ message: '已经记录过该岗位' }, 409))
    .mockResolvedValueOnce(response([{ ...row, note: '另一页保存的内容' }]))
  vi.stubGlobal('fetch', fetch)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
  editor.value = { target: retired }
  const w = mount(ApplicationEditor, { props: { context: editor.value }, global })
  await w.get('textarea').setValue('需要保留的备注')
  await w.get('form').trigger('submit')
  await flushPromises()
  await w.get('dialog').trigger('cancel')
  expect(confirm).toHaveBeenCalledOnce()
  expect(editor.value).toBeDefined()
  await w.get('.primary').trigger('click')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toContain('已经记录过')
  expect(w.get('textarea').element.value).toBe('需要保留的备注')
  expect(w.find('.primary').exists()).toBe(false)
  expect(findRecord(retired)?.note).toBe('另一页保存的内容')
  expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'POST', 'GET'])
})
it.each([
  { target },
  { target: retired, existing: { ...row, ...retired } },
  { target: { ...retired, sourceUrl: 'http://example.org' } },
  { target: { ...retired, sourceUrl: null } },
])('非在架快照或编辑旧记录，404 不得切换成新建摘要 %#', async (context) => {
  user.value = profile
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ message: '不存在' }, 404))
    .mockResolvedValueOnce(response([]))
  vi.stubGlobal('fetch', fetch)
  const w = mount(ApplicationEditor, { props: { context }, global })
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.find('.primary').exists()).toBe(false)
  expect(w.text()).not.toContain('另一页面')
  await w.get('form').trigger('submit')
  expect(fetch.mock.calls.filter(([, init]) => init.method !== 'GET')).toHaveLength(1)
})
it('结束时清除跟进日，冲突保留手头的备注并加载最新记录，不能重复提交', async () => {
  user.value = profile
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(response({ message: '记录已更新' }, 409))
    .mockResolvedValueOnce(response([{ ...row, note: '另一页', revision: 4 }]))
  vi.stubGlobal('fetch', fetch)
  const w = mount(ApplicationEditor, { props: { context: { target, existing: row } }, global })
  await w.get('select').setValue('CLOSED')
  await w.get('textarea').setValue('本页草稿')
  expect(w.text()).toContain('清除下次跟进日期')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(fetch.mock.calls[0][1].method).toBe('PUT')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    revision: 3,
    progress: { stage: 'CLOSED', followUp: null },
  })
  expect(w.get('[role=alert]').text()).toContain('记录已更新')
  expect(w.get('textarea').element.value).toEqual('本页草稿')
  expect(w.find('form .primary').exists()).toBe(false)
  await w.get('form').trigger('submit')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(applications.value[0].note).toBe('另一页')
})
it('访客看不到列表，登录后按到期日排序，支持搜索、进度筛选和更新', async () => {
  const fetch = vi.fn(async () =>
    response([
      {
        ...row,
        id: 10,
        title: '已归档',
        stage: 'CLOSED',
        followUp: null,
        sourceUrl: 'http://example.org',
      },
      row,
    ]),
  )
  vi.stubGlobal('fetch', fetch)
  const w = mount(ApplicationDesk, { global })
  expect(fetch).not.toHaveBeenCalled()
  await w.get('.primary').trigger('click')
  expect(dialog.value).toBe('login')
  user.value = profile
  dialog.value = null
  await flushPromises()
  expect(w.findAll('article')).toHaveLength(2)
  expect(w.findAll('article a')).toHaveLength(1)
  expect(w.get('article').text()).toContain('准备演示')
  await w.get('.track-stats button').trigger('click')
  expect(w.findAll('article')).toHaveLength(1)
  await w.get('select').setValue('CLOSED')
  expect(w.text()).toContain('没有符合条件')
  await w.get('.track-filters .plain').trigger('click')
  await w.get('input').setValue('研发一版')
  expect(w.findAll('article')).toHaveLength(2)
  await w.get('input').setValue('已归档')
  await w.get('article .outline').trigger('click')
  expect(editor.value?.existing?.id).toBe(10)
  user.value = null
  await nextTick()
  expect(w.text()).not.toContain('已归档')
})
it('列表可重试，删除需要确认且携带当前记录版本', async () => {
  user.value = profile
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(response([row]))
    .mockResolvedValueOnce(response(undefined, 204))
  vi.stubGlobal('fetch', fetch)
  const w = mount(ApplicationDesk, { global })
  await flushPromises()
  await w.get('[role=alert] button').trigger('click')
  await flushPromises()
  await w.get('.track-footer .icon-btn').trigger('click')
  await w.get('dialog .plain').trigger('click')
  expect(fetch).toHaveBeenCalledTimes(2)
  await w.get('.track-footer .icon-btn').trigger('click')
  await w.get('dialog .danger').trigger('click')
  await flushPromises()
  expect(fetch.mock.calls[2][0]).toBe('/api/applications/42?revision=3')
  expect(fetch.mock.calls[2][1].method).toBe('DELETE')
  expect(w.text()).toContain('还没有投递记录')
})
