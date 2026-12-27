<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown, GitCompareArrows } from 'lucide-vue-next'
import { findingLabels } from '../review/analysis'
import type { Comparison } from '../review/recheck'
import '../styles/review-comparison.css'

const props = defineProps<{ comparison: Comparison }>()
const differences = { status: '判断变化', quotes: '引用变化', same: '判断和引用相同' } as const
const priority = { status: 0, quotes: 1, same: 2 }
const pairs = computed(() =>
  [...props.comparison.pairs].sort((a, b) => priority[a.difference] - priority[b.difference]),
)
const statusCount = computed(
  () => props.comparison.pairs.filter((pair) => pair.difference === 'status').length,
)
const quoteCount = computed(
  () => props.comparison.pairs.filter((pair) => pair.difference === 'quotes').length,
)
const groups = computed(() => [
  { name: '仅上次列出', items: props.comparison.priorOnly },
  { name: '仅本次列出', items: props.comparison.currentOnly },
])
</script>

<template>
  <details class="review-comparison">
    <summary>
      <GitCompareArrows :size="18" />
      <strong>两次对照</strong>
      <span v-if="comparison.pairs.length"
        >可对比 {{ comparison.pairs.length }} 项 · 判断变化 {{ statusCount }} 项 · 仅引用变化
        {{ quoteCount }} 项</span
      >
      <span v-else>没有可直接对比的相同要求</span>
      <ChevronDown :size="17" />
    </summary>
    <div class="comparison-body">
      <p class="analysis-foot">
        只对比同一岗位原句中的相同要点。每次最多列出 5
        项，某项未列出不代表已经满足。两次分析都不改变匹配分数。
      </p>
      <article v-for="item in pairs" :key="item.number + '-' + item.point">
        <h4>
          {{ item.point }}
          <small>岗位第 {{ item.number }} 句 · {{ differences[item.difference] }}</small>
        </h4>
        <div class="comparison-pair" :class="{ unchanged: item.difference === 'same' }">
          <div
            v-for="(finding, i) in item.difference === 'same' ? [item.after] : [item.before, item.after]"
            :key="i"
          >
            <div>
              {{ item.difference === 'same' ? '两次均为' : i === 0 ? '上次' : '本次' }}
              <span :class="['result-label', finding.status]">{{ findingLabels[finding.status] }}</span>
            </div>
            <small v-if="finding.supplemental">技能词表补充定位</small>
            <p v-for="(quote, j) in finding.quotes" :key="j">{{ quote }}</p>
            <p v-if="!finding.quotes.length" class="analysis-foot">未引用简历原句</p>
          </div>
        </div>
      </article>
      <template v-for="group in groups" :key="group.name">
        <p v-if="group.items.length" class="comparison-alone">
          <strong>{{ group.name }}</strong>
          <span v-for="item in group.items" :key="item.number + '-' + item.point"
            >{{ item.point }}（岗位第 {{ item.number }} 句）</span
          >
        </p>
      </template>
      <p v-if="comparison.ambiguous" class="analysis-foot">
        有 {{ comparison.ambiguous }} 个要点重复出现，无法一一对应，已跳过。
      </p>
    </div>
  </details>
</template>
