<script setup lang="ts">
import { ref, watch } from 'vue'
import { MonitorCheck } from 'lucide-vue-next'
import { user } from '../state'
import type { Materials, ReviewSession } from '../review/analysis'
import ReviewAnalysis from '../components/ReviewAnalysis.vue'
import EvidenceReview from '../components/EvidenceReview.vue'
import '../styles/review-desk.css'

const session = ref<ReviewSession>()
const local = ref<Materials>()
const generation = ref(0)

// Keep an anonymous preview through a deliberate login. Nothing from a signed-in
// account (including parsed files or pending requests) can cross into another.
watch(
  () => user.value?.id,
  (next, previous) => {
    if (previous && previous !== next) {
      session.value = undefined
      local.value = undefined
      generation.value++
    }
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
      <span><MonitorCheck :size="16" />本机读取，确认后才发送</span>
    </div>
    <div class="desk-sheet surface">
      <ReviewAnalysis
        :key="generation"
        :existing="session"
        @save="session = $event"
        @local="local = $event"
      />
    </div>
    <EvidenceReview v-if="local" :manual="local" @close="local = undefined" />
  </section>
</template>
