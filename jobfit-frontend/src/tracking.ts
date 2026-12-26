import { shallowRef, ref, watch } from 'vue'
import { api, ApiError, messageOf } from './api'
import { user, dialog, notify, recoverSession } from './state'
import type { Job } from './types'
import type { LabHit } from './lab'

export const stageNames = {
  PLANNED: '待投递',
  APPLIED: '已投递',
  TEST: '笔试',
  INTERVIEW: '面试',
  OFFER: '已获录用',
  CLOSED: '已结束',
} as const
export type Stage = keyof typeof stageNames
export type Listing = Pick<Job, 'title' | 'company' | 'city' | 'jobType' | 'sourceUrl' | 'deadline'>
export type Target = Listing & {
  postingId: number | null
  sourceType: 'SAMPLE' | 'CUSTOM' | 'PUBLIC' | 'INDEX'
}
export type Progress = {
  stage: Stage
  resumeTitle: string
  note: string
  appliedOn: string | null
  followUp: string | null
}
export type Application = Target & Progress & { id: number; revision: number }
type Status = Pick<Application, 'postingId' | 'sourceUrl' | 'stage'>
export type Editor = { target: Target; existing?: Application }

export function targetFor(job: Job): Target {
  const { title, company, city, jobType, sourceUrl, deadline } = job
  return {
    postingId: job.id,
    title,
    company,
    city,
    jobType,
    sourceUrl,
    deadline,
    sourceType: job.sample ? 'SAMPLE' : sourceUrl ? 'PUBLIC' : 'CUSTOM',
  }
}
export function targetForIndex(job: LabHit['job']): Target {
  return {
    postingId: null,
    title: job.title,
    company: job.company,
    city: job.cities.join('、'),
    jobType: job.kind,
    sourceUrl: job.url,
    deadline: job.deadline || null,
    sourceType: 'INDEX',
  }
}
export function applicationPayload(target: Target, progress: Progress, existing?: Application) {
  if (existing) return { revision: existing.revision, progress }
  if (target.postingId !== null) return { postingId: target.postingId, progress }
  const { title, company, city, jobType, sourceUrl, deadline } = target
  return { listing: { title, company, city, jobType, sourceUrl, deadline }, progress }
}
export function nextAction(item: Application) {
  if (item.stage === 'CLOSED') return null
  if (item.stage === 'PLANNED' && item.deadline && (!item.followUp || item.deadline <= item.followUp)) {
    return { date: item.deadline, kind: '截止日' }
  }
  return item.followUp ? { date: item.followUp, kind: '跟进' } : null
}
export function beijingToday() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
}

export function checkProgressDates(value: Progress, today: string) {
  if (value.appliedOn && value.appliedOn > today) return '投递日期不能晚于今天。'
  if (value.appliedOn && value.followUp && value.followUp < value.appliedOn)
    return '跟进日期不能早于投递日期。'
  return ''
}

export const applications = shallowRef<Application[]>([])
const statuses = shallowRef<Status[]>()
let badgesRequest = 0
export const opening = ref(false)
export const editor = shallowRef<Editor>()
let owner: number | undefined
let pending: Target | undefined
let revision = 0

// Records are fetched only when the tracker is used. Never persist notes to browser storage.
watch(
  () => user.value?.id,
  (id, previous) => {
    revision++
    badgesRequest++
    statuses.value = undefined
    applications.value = []
    owner = undefined
    opening.value = false
    editor.value = undefined
    if (!id || previous) pending = undefined
  },
  { flush: 'sync' },
)
watch(dialog, (value) => {
  if (value !== null || !pending) return
  const target = pending
  pending = undefined
  if (user.value) openRecord(target)
})

export function sameJob(item: Status, target: Target) {
  return Boolean(
    (target.postingId !== null && item.postingId === target.postingId) ||
    (target.sourceUrl && item.sourceUrl === target.sourceUrl),
  )
}
export function findRecord(target: Target) {
  return applications.value.find((item) => sameJob(item, target))
}

export function findStage(target: Target) {
  return (statuses.value ?? applications.value).find((item) => sameJob(item, target))?.stage
}

// Do not load the user's notes or resume titles just to mark a job in the list.
export async function refreshStages() {
  const id = user.value?.id
  if (!id) return
  const request = ++badgesRequest
  const version = revision
  try {
    const rows = await api<Status[]>('/applications/statuses')
    if (request !== badgesRequest || version !== revision || id !== user.value?.id) return
    statuses.value = rows
    owner = undefined // Re-read the full record on edit, including changes made in another tab.
  } catch {
    // Opening a record still does an authoritative read. Browsing doesn't require badges.
    if (request === badgesRequest && version === revision) owner = undefined
  }
}

export async function refreshRecords() {
  const id = user.value?.id
  if (!id) return false
  const n = ++revision
  const rows = await api<Application[]>('/applications')
  if (n !== revision || id !== user.value?.id) return false
  applications.value = rows
  statuses.value = rows
  owner = id
  return true
}

export async function openRecord(target: Target) {
  if (!user.value) {
    pending = target
    dialog.value = 'login'
    return
  }
  if (opening.value) return
  const id = user.value.id
  opening.value = true
  try {
    if (owner !== id && !(await refreshRecords())) return
    if (id !== user.value?.id) return
    const existing = findRecord(target)
    editor.value = { target: existing ?? target, existing }
  } catch (e) {
    if (id !== user.value?.id) return
    if (e instanceof ApiError && [401, 403].includes(e.status)) await recoverSession(e)
    else notify(messageOf(e))
  } finally {
    if (id === user.value?.id) opening.value = false
  }
}

export function received(entry: Application) {
  revision++
  applications.value = [entry, ...applications.value.filter((row) => row.id !== entry.id)]
  statuses.value = [
    entry,
    ...(statuses.value ?? applications.value).filter((row) => !sameJob(row, entry)),
  ]
}
export function removed(id: number) {
  revision++
  applications.value = applications.value.filter((row) => row.id !== id)
  statuses.value = applications.value
}
