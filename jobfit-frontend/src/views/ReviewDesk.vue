<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ChartNoAxesColumn, Eraser, MonitorCheck } from 'lucide-vue-next'
import { user } from '../state'
import type { Materials, ReviewSession } from '../review/analysis'
import { protectDraft } from '../review/leave'
import ReviewAnalysis from '../components/ReviewAnalysis.vue'
import ReviewQuality from '../components/ReviewQuality.vue'
import EvidenceReview from '../components/EvidenceReview.vue'
import '../styles/review-desk.css'

const session = ref<ReviewSession>()
const showQuality = ref(false)
const sheet = ref<InstanceType<typeof ReviewAnalysis>>()
const { pending } = protectDraft(session)
const local = ref<Materials>()
const generation = ref(0)
function reset() {
  session.value = undefined
  local.value = undefined
  generation.value++
}
async function clearReview() {
  if (sheet.value?.sending || !sheet.value?.hasContent) return
  const message = pending.value
    ? '还有未留存的简历修改。清空后无法找回。'
    : '已保存在账号中的简历不会受影响。'
  if (!window.confirm(message + '确定清空本页的材料、分析结果和草稿吗？')) return
  reset()
  await nextTick()
  document.getElementById('analysis-cv')?.focus()
}

// Keep an anonymous preview through a deliberate login. Nothing from a signed-in
// account (including parsed files or pending requests) can cross into another.
watch(
  () => user.value?.id,
  (next, previous) => {
    if (previous && previous !== next) reset()
  },
  { flush: 'sync' },
)
</script>

<template>
  <section class="review-desk" aria-labelledby="desk-title">
    <div class="desk-title">
      <div>
        <h1 id="desk-title">简历与岗位对照</h1>
        <p>用岗位要求核对项目经历，找出值得补充的细节。</p>
      </div>
      <div class="desk-actions">
        <span><MonitorCheck :size="16" />本机读取，确认后才发送</span>
        <button
          class="link review-quality"
          type="button"
          aria-haspopup="dialog"
          @click="showQuality = true"
        >
          <ChartNoAxesColumn :size="16" />AI 评测
        </button>
        <button
          v-if="sheet?.hasContent"
          class="link clear-review"
          :disabled="sheet.sending"
          @click="clearReview"
        >
          <Eraser :size="15" />清空本次
        </button>
      </div>
    </div>
    <ReviewQuality v-if="showQuality" @close="showQuality = false" />
    <div class="desk-sheet surface">
      <ReviewAnalysis
        :key="generation"
        ref="sheet"
        :existing="session"
        @save="session = $event"
        @local="local = $event"
      />
    </div>
    <EvidenceReview v-if="local" :manual="local" @close="local = undefined" />
  </section>
</template>
