import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

test('连接池回收全部空闲连接后，演练账号、收藏和样本仍在', async ({ request }) => {
  const session = async () => {
    const response = await request.get('/api/session')
    expect(response.ok()).toBe(true)
    const data = await response.json()
    expect(data.guidedDemo).toBe(true)
    return data
  }
  const username = 'idle_' + randomUUID().slice(0, 8)
  const password = randomUUID()
  const guest = await session()
  const headers = { 'X-CSRF-TOKEN': guest.csrfToken }
  const created = await request.post('/api/auth/register', {
    headers,
    data: { username, password, displayName: '演练' },
  })
  expect(created.status()).toBe(201)
  const login = await request.post('/api/auth/login', { headers, form: { username, password } })
  expect(login.ok()).toBe(true)
  const signedIn = await session()
  expect(signedIn.user.username).toBe(username)
  const jobs = async (filters: string) => {
    const response = await request.get('/api/jobs?size=1&' + filters)
    expect(response.status()).toBe(200)
    return response.json()
  }
  const samples = await jobs('source=sample')
  expect(samples.total).toBe(24)
  const id = samples.items[0].job.id
  const saved = await request.put('/api/favorites/' + id, {
    headers: { 'X-CSRF-TOKEN': signedIn.csrfToken },
  })
  expect(saved.status()).toBe(204)
  const checkFavorite = async () => {
    const results = await jobs('saved=true')
    expect(results.total).toBe(1)
    expect(results.items[0].job.id).toBe(id)
  }
  await checkFavorite()

  // An idle interval is the test input. No polling or browser traffic during rotation.
  await delay(35000)
  expect((await jobs('source=sample')).total).toBe(24)
  expect((await jobs('source=custom')).total).toBe(1)
  expect((await session()).user.username).toBe(username)
  await checkFavorite()
})
