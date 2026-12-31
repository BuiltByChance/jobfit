import { computed, inject, onBeforeUnmount, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import { matchedRouteKey, onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { draftText, type ReviewSession } from './analysis'

type Safeguard = {
  typing: Ref<boolean>
  activity: Ref<'preview' | 'sending' | 'reading' | undefined>
  retained: (current: ReviewSession) => void
  mayDiscard: (action?: 'leave' | 'replace' | 'submit') => boolean
}
export const reviewGuard: InjectionKey<Safeguard> = Symbol('review draft')

// Scope the warning to this page or dialog. Never cache a copy of the resume,
// and never let a confirmation keep a former user's draft on the screen.
export function protectDraft(session: Ref<ReviewSession | undefined>) {
  const typing = ref(false)
  const activity: Safeguard['activity'] = ref()
  const kept = ref(false)
  const revisedBase = ref(false)
  watch(
    session,
    (next, previous) => {
      const previousText = previous && draftText(previous)
      if (!next || draftText(next) !== previousText) kept.value = false
      if (!next || !previous) {
        typing.value = false
        revisedBase.value = false
      } else if (next.sent !== previous.sent) {
        // The edited text still needs protection if a different posting prevents comparison.
        revisedBase.value =
          next.sent.resume === previousText &&
          (revisedBase.value || previous.sent.resume !== next.sent.resume)
      }
    },
    { flush: 'sync' },
  )
  const pending = computed(
    () =>
      typing.value ||
      (!!session.value &&
        !kept.value &&
        (revisedBase.value || Object.keys(session.value.edits).length > 0)),
  )
  function retained(current: ReviewSession) {
    if (current === session.value) kept.value = true
  }
  function mayDiscard(action: 'leave' | 'replace' | 'submit' = 'leave') {
    if (activity.value === 'sending')
      return window.confirm('请求已发出，离开将停止等待，仍可能计入额度。本页材料也会清除。确定离开吗？')
    if (activity.value === 'reading')
      return window.confirm('正在读取简历，离开会中断读取并清除本次材料。确定离开吗？')
    if (activity.value === 'preview' && action !== 'submit')
      return window.confirm(
        action === 'replace'
          ? '更换材料会清除正在编辑的预览和草稿。确定更换吗？'
          : '预览中的编辑只保留在本页，离开后无法找回。确定放弃本次材料和修改吗？',
      )
    if (!pending.value) return true
    return window.confirm(
      action !== 'leave'
        ? '当前草稿还未留存。换用新材料后将覆盖这份草稿。确定继续吗？'
        : '有尚未留存的简历修改，离开会丢失。确定放弃这些修改吗？',
    )
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    event.preventDefault()
    event.returnValue = true
  }
  watch(
    () => pending.value || !!activity.value,
    (active) => {
      if (active) window.addEventListener('beforeunload', beforeUnload)
      else window.removeEventListener('beforeunload', beforeUnload)
    },
    { flush: 'sync', immediate: true },
  )
  onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload))
  if (inject(matchedRouteKey, null)) {
    onBeforeRouteLeave(() => mayDiscard())
    onBeforeRouteUpdate((to, from) => to.query.job === from.query.job || mayDiscard())
  }
  provide(reviewGuard, { typing, activity, retained, mayDiscard })
  return { pending, activity, mayDiscard }
}
