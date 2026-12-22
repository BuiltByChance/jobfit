<script setup lang="ts">
import { computed } from 'vue'
import { Columns2, Check } from 'lucide-vue-next'
import { hasChoice, toggleChoice, comparisonLimit, type Choice } from '../comparison'
import { notify } from '../state'

const props = defineProps<{ entry: Choice }>()
const included = computed(() => hasChoice(props.entry))

function toggle() {
  if (toggleChoice(props.entry) === 'full')
    notify('已选满 ' + comparisonLimit + ' 个岗位。请在「查看对比」中先移除一个。')
}
</script>
<template>
  <button
    type="button"
    class="outline compare-action"
    :aria-pressed="included"
    :title="included ? '从对比中移除' : '最多对比 ' + comparisonLimit + ' 个岗位'"
    @click="toggle"
  >
    <Check v-if="included" :size="16" /><Columns2 v-else :size="16" />
    {{ included ? '已加入对比' : '加入对比' }}
  </button>
</template>
<style scoped>
.compare-action {
  height: 34px;
  font-size: 13px;
  padding: 0 12px;
  border-radius: 8px;
}
.compare-action[aria-pressed='true'] {
  background: #eef4ff;
  color: var(--primary-hover);
}
</style>
