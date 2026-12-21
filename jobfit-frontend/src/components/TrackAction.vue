<script setup lang="ts">
import { computed } from 'vue'
import { ClipboardPlus, ClipboardCheck } from 'lucide-vue-next'
import { findRecord, openRecord, opening, stageNames, type Target } from '../tracking'
const props = defineProps<{ target: Target }>()
const record = computed(() => findRecord(props.target))
</script>
<template>
  <button
    type="button"
    class="outline track-action"
    :disabled="opening"
    @click="openRecord(target)"
    :title="record ? '更新投递记录' : '记录个人进度，不向招聘方发送信息'"
  >
    <template v-if="record"><ClipboardCheck :size="16" />{{ stageNames[record.stage] }}</template>
    <template v-else><ClipboardPlus :size="16" />记录进度</template>
  </button>
</template>
<style scoped>
.track-action {
  height: 34px;
  font-size: 13px;
  padding: 0 12px;
  border-radius: 8px;
}
</style>
