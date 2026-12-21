<script setup lang="ts">
import { computed } from 'vue'
defineOptions({ inheritAttrs: false })
const props = defineProps<{ company: string }>()
const palette = [
  ['#e7efff', '#325fe1'],
  ['#daf6ee', '#008769'],
  ['#f0eaff', '#754ccb'],
  ['#fff0e2', '#c75818'],
  ['#daf3ff', '#1673b9'],
  ['#ffe9ee', '#c83961'],
  ['#e1edff', '#224aa9'],
]
const known: Record<string, number> = {
  臻善: 0,
  Capstone: 1,
  钧誉资产: 3,
  京东: 5,
  FOSHO: 2,
  小米集团: 3,
  百度: 0,
  云帆科技: 0,
  极光智联: 1,
  青禾数据: 3,
  方舟网络: 2,
}
const index = computed(
  () =>
    known[props.company] ??
    props.company.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) % palette.length,
)
</script>
<template>
  <span
    v-bind="$attrs"
    aria-hidden="true"
    class="company-tile"
    :style="{ background: palette[index][0], color: palette[index][1] }"
  >
    <svg viewBox="0 0 32 32" fill="currentColor">
      <g v-if="index === 0">
        <path d="M5 5h22L10 22H2L13 11H5z" />
        <path d="M27 27H5L22 10h8L19 21h8z" opacity=".62" />
      </g>
      <g v-else-if="index === 1">
        <path d="m15 2 12 7-6 4-6-3.5-6 3.5v7L3 16.5V9z" />
        <path d="m29 12-6 3.5v4.7l-7 4-7-4.1-6-3.5V23l13 7.5 13-7.4Z" opacity=".7" />
        <path d="m16 12 5 3-5 3-5-3z" />
      </g>
      <g v-else-if="index === 2">
        <circle cx="12" cy="12" r="10" />
        <circle cx="20" cy="20" r="10" opacity=".56" />
        <circle cx="12" cy="12" r="3" fill="white" />
      </g>
      <g v-else-if="index === 3">
        <path d="M3 23 13 6h6L9 23z" />
        <path d="M11 26 21 9l8 14h-7l-2-4-4 7z" opacity=".72" />
      </g>
      <g v-else-if="index === 4">
        <path d="m5 16 8-13h13l-8 13z" />
        <path d="M5 29 13 16h13l-8 13z" opacity=".6" />
      </g>
      <g v-else-if="index === 5">
        <path d="m16 2 13 13-13 14L3 15z" />
        <path d="m16 8 7 7-7 7-7-7z" fill="white" />
      </g>
      <g v-else>
        <rect x="4" y="4" width="11" height="11" rx="4" />
        <rect x="17" y="17" width="11" height="11" rx="4" />
        <circle cx="22" cy="9" r="5" opacity=".6" />
        <circle cx="9" cy="22" r="5" opacity=".6" />
      </g>
    </svg>
  </span>
</template>
