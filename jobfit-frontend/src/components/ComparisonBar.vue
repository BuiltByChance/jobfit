<script setup lang="ts">
import { ref } from 'vue'
import { ArrowRight, Columns2, X } from 'lucide-vue-next'
import { choices, comparisonLimit, toggleChoice } from '../comparison'
import ComparisonSheet from './ComparisonSheet.vue'

const open = ref(false)
</script>
<template>
  <aside class="compare-bar" aria-label="岗位对比列表">
    <div class="container row">
      <strong class="row" aria-live="polite">
        <Columns2 :size="17" />已选 {{ choices.length }} / {{ comparisonLimit }} 个岗位
      </strong>
      <div class="row compare-chips">
        <button
          v-for="entry in choices"
          :key="entry.key"
          type="button"
          :title="entry.job.company + ' · ' + entry.job.title"
          :aria-label="'移出对比 ' + entry.job.title"
          @click="toggleChoice(entry)"
        >
          <span
            >{{ entry.source === 'catalog' ? entry.job.city : entry.job.cities.join('、') }} ·
            {{ entry.job.title }}</span
          >
          <X :size="14" />
        </button>
      </div>
      <button type="button" class="primary" aria-haspopup="dialog" @click="open = true">
        查看对比 <ArrowRight :size="15" />
      </button>
    </div>
  </aside>
  <ComparisonSheet v-if="open" @close="open = false" />
</template>
<style scoped>
.compare-bar {
  position: sticky;
  top: 0;
  z-index: 3;
  background: #f1f5ff;
  border-bottom: 1px solid #dbe4fc;
  color: #264cb4;
}
.container {
  height: 54px;
  gap: 20px;
}
strong {
  font-size: 13px;
  white-space: nowrap;
}
.compare-chips,
.compare-chips span {
  min-width: 0;
}
.compare-chips button {
  display: flex;
  gap: 7px;
  align-items: center;
  max-width: 235px;
  background: white;
  padding: 6px 9px;
  border: 1px solid #d1defb;
  border-radius: 8px;
  font-size: 13px;
}
.compare-chips button:hover {
  border-color: var(--primary);
}
.compare-chips span {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.compare-chips svg {
  flex-shrink: 0;
}
.primary {
  margin-left: auto;
  padding: 0 15px;
  height: 34px;
  font-size: 13px;
}
@media (max-width: 740px) {
  .compare-chips {
    display: none;
  }
}
</style>
