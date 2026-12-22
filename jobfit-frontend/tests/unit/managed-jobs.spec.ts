import { expect, it, vi } from 'vitest'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import AdminDesk from '../../src/views/AdminDesk.vue'
import { options, user } from '../../src/state'
import type { Job, JobInput } from '../../src/types'
import { intern, optionsData, pageData, profile, response } from './fixtures'

async function editor(changes: Partial<Job> = {}) {
  const job = {
    ...intern.job,
    sourceName: null,
    sourceUrl: null,
    checkedOn: null,
    deadline: null,
    experienceMonths: 0,
    ...changes,
  }
  options.value = optionsData
  user.value = { ...profile, admin: true }
  const writes: JobInput[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit) => {
      if (init.method === 'PUT') {
        expect(path).toBe('/api/admin/jobs/' + job.id)
        const body = JSON.parse(String(init.body))
        writes.push(body)
        return response({ ...job, ...body })
      }
      if (path.endsWith('/options')) return response(optionsData)
      return response({ ...pageData, items: [{ ...intern, job }] })
    }),
  )
  const w = mount(AdminDesk, { global: { stubs: { RouterLink: RouterLinkStub, teleport: true } } })
  await flushPromises()
  await w.get('table button.link').trigger('click')
  const amounts = () => w.findAll<HTMLInputElement>('.job-pay input')
  const unit = w.get<HTMLSelectElement>('.job-pay select')
  const submit = async () => {
    await w.get('form').trigger('submit')
    await flushPromises()
  }
  return { w, amounts, unit, submit, writes }
}

it('编辑日薪岗位时还原数值，切换方式需要重填，校验失败不会提交', async () => {
  const { w, amounts, unit, submit, writes } = await editor()
  expect(unit.element.value).toBe('DAY')
  expect(amounts().map((el) => el.element.value)).toEqual(['150', '200'])
  await unit.setValue('MONTH')
  expect(amounts().map((el) => el.element.value)).toEqual(['', ''])
  await submit()
  expect(w.get('[role=alert]').text()).toContain('整数')
  await amounts()[0].setValue(13000)
  await amounts()[1].setValue(12000)
  await submit()
  expect(w.get('[role=alert]').text()).toBe('薪资下限不能高于上限')
  await amounts()[0].setValue('10000.5')
  await submit()
  expect(w.get('[role=alert]').text()).toContain('整数')
  expect(writes).toHaveLength(0)
  await amounts()[0].setValue('12000')
  await submit()
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ salaryUnit: 'MONTH', salaryMin: 12000, salaryMax: 12000 })
  expect(w.find('dialog').exists()).toBe(false)
})

it.each(['NEGOTIABLE', 'UNKNOWN'])('选择 %s 后隐藏并移除两项金额', async (unitValue) => {
  const { w, amounts, unit, submit, writes } = await editor()
  await unit.setValue(unitValue)
  expect(amounts()).toHaveLength(0)
  expect(w.get('.job-pay').text()).toContain('保存后不保留金额')
  await submit()
  expect(writes[0]).toMatchObject({ salaryUnit: unitValue, salaryMin: null, salaryMax: null })
})

it('未披露的自建岗位能重新填写日薪，取消编辑后新建表单没有预填的金额', async () => {
  const { w, amounts, unit, submit, writes } = await editor({
    salaryUnit: 'UNKNOWN',
    salaryMin: null,
    salaryMax: null,
  })
  expect(unit.element.value).toBe('UNKNOWN')
  expect(amounts()).toHaveLength(0)
  await unit.setValue('DAY')
  expect(amounts().map((el) => el.element.value)).toEqual(['', ''])
  await amounts()[0].setValue('150')
  await amounts()[1].setValue('200')
  await submit()
  expect(writes[0]).toMatchObject({ salaryUnit: 'DAY', salaryMin: 150, salaryMax: 200 })
  await w.get('table button.link').trigger('click')
  await w.get('dialog .form-actions .plain').trigger('click')
  await w.get('.desk-heading .primary').trigger('click')
  expect(w.get<HTMLSelectElement>('.job-pay select').element.value).toBe('MONTH')
  expect(amounts().map((el) => el.element.value)).toEqual(['', ''])
})

it('可清空已有的经验和截止日，保留 0 个月的明确含义', async () => {
  const { w, submit, writes } = await editor({ experienceMonths: 6, deadline: '2028-02-29' })
  const experience = w.get<HTMLInputElement>('input[max="600"]')
  const deadline = w.get<HTMLInputElement>('input[type=date]')
  expect(experience.element.value).toBe('6')
  expect(deadline.element.value).toBe('2028-02-29')
  await experience.setValue('')
  await deadline.setValue('')
  await submit()
  expect(writes[0]).toMatchObject({ experienceMonths: null, deadline: null })

  const blank = await editor({ experienceMonths: null })
  const months = blank.w.get<HTMLInputElement>('input[max="600"]')
  expect(months.element.value).toBe('')
  await months.setValue('0')
  await blank.w.get('input[type=date]').setValue('2028-03-01')
  await blank.submit()
  expect(blank.writes[0]).toMatchObject({ experienceMonths: 0, deadline: '2028-03-01' })
})
