import { computed, inject, onBeforeUnmount, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import { matchedRouteKey, onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { draftText, type ReviewSession } from './analysis'

type Safeguard = {
  typing: Ref<boolean>
  retained: (current: ReviewSession) => void
  mayDiscard: (replacing?: boolean) => boolean
}
export const reviewGuard: InjectionKey<Safeguard> = Symbol('review draft')

// Scope the warning to this page or dialog. Never cache a copy of the resume,
// and never let a confirmation keep a former user's draft on the screen.
export function protectDraft(session: Ref<ReviewSession | undefined>) {
  const typing = ref(false)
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
  function mayDiscard(replacing = false) {
    if (!pending.value) return true
    return window.confirm(
      replacing
        ? '当前草稿还未留存。换用新材料后将覆盖这份草稿。确定继续吗？'
        : '有尚未留存的简历修改，离开会丢失。确定放弃这些修改吗？',
    )
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    event.preventDefault()
    event.returnValue = true
  }
  watch(
    pending,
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
  provide(reviewGuard, { typing, retained, mayDiscard })
  return { pending, mayDiscard }
}
