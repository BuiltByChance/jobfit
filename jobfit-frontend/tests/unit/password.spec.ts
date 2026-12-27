import { beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PasswordDialog from '../../src/components/PasswordDialog.vue'
import { dialog, resumes, savedCount, selection, user } from '../../src/state'
import { candidate, profile, response } from './fixtures'

const setup = () => mount(PasswordDialog, { global: { stubs: { teleport: true } } })
beforeEach(() => {
  dialog.value = 'password'
  user.value = profile
  selection.value = 3
  resumes.value = [{ ...candidate, id: 3 }]
  savedCount.value = 1
})

async function fill(w: ReturnType<typeof setup>, current: string, next: string, repeat = next) {
  const inputs = w.findAll('input[type=password]')
  expect(inputs).toHaveLength(3)
  await inputs[0].setValue(current)
  await inputs[1].setValue(next)
  await inputs[2].setValue(repeat)
}

it('本人修改密码只发送一次，清空账户视图后可以重新登录', async () => {
  const w = setup()
  const old = crypto.randomUUID()
  const replacement = crypto.randomUUID()
  await fill(w, old, replacement)
  let finish!: (result: Response) => void
  const fetch = vi.fn().mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
  )
  vi.stubGlobal('fetch', fetch)
  await w.get('form').trigger('submit')
  await w.get('form').trigger('submit')
  expect(fetch).toHaveBeenCalledOnce()
  const [path, init] = fetch.mock.calls[0]
  expect(path).toBe('/api/account/password')
  expect(init.method).toBe('PUT')
  expect(JSON.parse(init.body)).toEqual({ currentPassword: old, newPassword: replacement })
  expect(w.get('button.primary').attributes('disabled')).toBeDefined()
  finish(response(undefined, 204))
  await flushPromises()
  expect(w.get('[role=status]').text()).toContain('密码已修改')
  expect(w.findAll('input')).toHaveLength(0)
  expect(user.value).toBeNull()
  expect(resumes.value).toHaveLength(0)
  expect(selection.value).toBe(0)
  expect(savedCount.value).toBe(0)
  expect(localStorage.length).toBe(0)
  await w.get('button.primary').trigger('click')
  expect(dialog.value).toBe('login')
})

it('两次输入不一致、未更新或超过限制时，不提交表单', async () => {
  const w = setup()
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const current = crypto.randomUUID()
  const next = crypto.randomUUID()
  for (const [value, repeat, message] of [
    [current, current, '相同'],
    [next, current, '不一致'],
    ['短', '短', '至少 8'],
    ['密'.repeat(25), '密'.repeat(25), '72 个'],
  ]) {
    await fill(w, current, value, repeat)
    await w.get('form').trigger('submit')
    expect(w.get('[role=alert]').text()).toContain(message)
  }
  expect(fetch).not.toHaveBeenCalled()
})

it('当前密码错误保留当前会话，下一次需要手工重新输入', async () => {
  const w = setup()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ message: '当前密码不正确' }, 400)))
  await fill(w, crypto.randomUUID(), crypto.randomUUID())
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(w.get('[role=alert]').text()).toBe('当前密码不正确')
  expect(w.get<HTMLInputElement>('[autocomplete=current-password]').element.value).toBe('')
  expect(user.value).toEqual(profile)
})

it.each([401, 403, 409])('改密期间会话失效（%s）时清除表单和私人数据，不重发', async (status) => {
  const w = setup()
  const fetch = vi.fn().mockResolvedValue(response({}, status))
  vi.stubGlobal('fetch', fetch)
  await fill(w, crypto.randomUUID(), crypto.randomUUID())
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(fetch).toHaveBeenCalledOnce()
  expect(w.get('[role=status]').text()).toContain('会话已失效')
  expect(w.findAll('input')).toHaveLength(0)
  expect(user.value).toBeNull()
  expect(resumes.value).toEqual([])
})
