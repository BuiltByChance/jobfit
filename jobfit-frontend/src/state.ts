import { computed, ref, type InjectionKey, type ShallowRef } from 'vue'
import { api, messageOf, session } from './api'
import type { User, Options, Resume, Results, Filters } from './types'

// One in-memory search per app instance, never the rows, scores or a resume.
export type BoardVisit = {
  batch: string
  filters: Filters
  page: number
  job?: number
  showDetail: boolean
}
export const boardVisitKey: InjectionKey<ShallowRef<BoardVisit | undefined>> = Symbol('board visit')

export const user = ref<User | null>(null)
export const guidedDemo = ref(false)
export const persistent = ref(false)
export const staging = import.meta.env.BASE_URL === '/staging/'
export const options = ref<Options>()
export const resumes = ref<Resume[]>([])
export const selection = ref(0)
export const selected = computed(
  () => resumes.value.find((r) => r.id === selection.value) || options.value?.sample,
)
export const savedCount = ref(0)
export const dialog = ref<'login' | 'register' | 'profile' | 'password' | 'rules' | null>(null)
export const feedback = ref('')
export const authRevision = ref(0)
const selectionKey = () => (staging ? 'jobfit:staging:resume:' : 'jobfit:resume:') + user.value?.id
const rememberResume = () => !guidedDemo.value && (!staging || persistent.value)
let timer: ReturnType<typeof setTimeout>
let loading = 0

export function notify(text: string) {
  feedback.value = text
  clearTimeout(timer)
  timer = setTimeout(() => {
    feedback.value = ''
  }, 3300)
}

export function selectResume(id: number) {
  selection.value = id
  if (user.value && rememberResume()) {
    try {
      localStorage.setItem(selectionKey(), String(id))
    } catch {
      /* use in-memory selection */
    }
  }
}

export async function reloadResumes() {
  const id = user.value?.id
  const latest = id ? await api<Resume[]>('/resumes') : []
  if (id !== user.value?.id) return
  resumes.value = latest
  let preferred: number | undefined
  try {
    // Disposable demo accounts can reuse IDs after the server restarts.
    const local = id && rememberResume() ? localStorage.getItem(selectionKey()) : null
    if (local !== null) preferred = Number(local)
  } catch {
    /* storage may be unavailable */
  }
  selection.value =
    preferred === 0 || latest.some((r) => r.id === preferred) ? preferred! : (latest[0]?.id ?? 0)
}

export async function loadOptions() {
  options.value = await api<Options>('/jobs/options')
}

// Drop personal data immediately, even if the next request for an anonymous session fails.
export function forgetAccount() {
  loading++
  user.value = null
  resumes.value = []
  selection.value = 0
  savedCount.value = 0
  authRevision.value++
}

export async function syncSession() {
  const revision = ++loading
  const current = await session()
  if (revision !== loading) return
  guidedDemo.value = current.guidedDemo
  persistent.value = current.persistent
  user.value = current.user
  resumes.value = []
  selection.value = 0
  savedCount.value = 0
  if (current.user) {
    const [, saved] = await Promise.all([reloadResumes(), api<Results>('/jobs?saved=true&size=1')])
    if (revision !== loading) return
    savedCount.value = saved.savedCount
  }
  authRevision.value++
}

export async function recoverSession(error: unknown) {
  if (error instanceof Error && 'status' in error && (error.status === 401 || error.status === 403)) {
    try {
      await syncSession()
    } catch (refreshError) {
      notify(messageOf(refreshError))
      return
    }
    if (!user.value) dialog.value = 'login'
  }
  notify(messageOf(error))
}
