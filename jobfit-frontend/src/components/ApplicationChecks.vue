<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, ListChecks } from 'lucide-vue-next'
import { applicationChecks } from '../applicationChecks'
import type { Job } from '../types'
import type { LabHit } from '../lab'

const props = defineProps<{ job: Job | LabHit['job'] }>()
const panel = ref<HTMLDetailsElement>()
const expanded = ref(new Set<number>())
const checks = computed(() => applicationChecks(props.job))
const quotes = computed(() =>
  checks.value.quotes.map(({ field, parts }, index) => {
    const long = parts.reduce((sum, p) => sum + p.text.length, 0) > 240
    if (!long || expanded.value.has(index)) return { field, parts, long }
    // Keep some context on both sides of every mark. Never split a surrogate pair.
    const clipped = parts.map((p, i) => {
      if (p.matched) return p
      const chars = Array.from(p.text)
      const left = i === 0 ? 0 : 55
      const right = i === parts.length - 1 ? 0 : 55
      if (chars.length <= left + right) return p
      const before = chars.slice(0, left).join('')
      const after = right ? chars.slice(-right).join('') : ''
      return { text: before + '…' + after, matched: false }
    })
    return { field, parts: clipped, long: clipped.some((part, i) => part !== parts[i]) }
  }),
)
function toggle(index: number) {
  if (expanded.value.has(index)) expanded.value.delete(index)
  else expanded.value.add(index)
}
watch(checks, () => {
  expanded.value.clear()
  if (panel.value) panel.value.open = false
})
</script>

<template>
  <details v-if="quotes.length" ref="panel" class="application-checks">
    <summary>
      <strong><ListChecks :size="17" />投递前核对</strong>
      <span class="check-labels">{{ checks.labels.join('、') }}</span>
      <ChevronDown class="check-arrow" :size="16" />
    </summary>
    <div class="check-content">
      <p>按关键词摘录，可能有遗漏。请结合原文区分必需条件和优先条件。</p>
      <ul>
        <li v-for="(quote, i) in quotes" :key="i">
          <span class="check-source">{{ quote.field }}</span>
          <span class="check-text"
            ><template v-for="(part, n) in quote.parts" :key="n"
              ><mark v-if="part.matched">{{ part.text }}</mark
              ><template v-else>{{ part.text }}</template></template
            ></span
          >
          <button v-if="quote.long" type="button" :aria-expanded="expanded.has(i)" @click="toggle(i)">
            {{ expanded.has(i) ? '收起整句' : '查看整句' }}
          </button>
        </li>
      </ul>
    </div>
  </details>
  <slot v-else />
</template>

<style scoped>
.application-checks {
  margin: 14px 0;
  color: var(--body);
  border: 1px solid #efdeba;
  border-radius: 10px;
  font-size: 13px;
  background: #fffcf5;
  overflow-wrap: anywhere;
}
summary {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
  padding: 11px 13px;
  list-style: none;
  cursor: pointer;
}
summary::-webkit-details-marker {
  display: none;
}
summary strong {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #86500d;
  font-size: 14px;
}
.check-arrow {
  color: #86500d;
}
details[open] .check-arrow {
  transform: rotate(180deg);
}
.check-content {
  padding: 3px 13px 12px;
}
.check-content p,
.check-source {
  font-size: 12px;
  color: #685b45;
}
.check-source {
  margin-right: 8px;
}
.check-text {
  white-space: pre-wrap;
}
ul {
  list-style: none;
  padding: 0;
  margin: 0;
}
li {
  border-top: 1px solid #f0e6d2;
  margin-top: 9px;
  padding-top: 8px;
  line-height: 1.8;
}
mark {
  background: #ffe7af;
  color: #673905;
  border-radius: 3px;
}
button {
  color: var(--primary-hover);
  display: block;
  min-height: 32px;
}
summary:focus-visible,
button:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
summary:focus-visible {
  outline-offset: -3px;
  border-radius: 9px;
}
@media (max-width: 540px) {
  summary {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px;
  }
  .check-labels {
    grid-column: 1 / -1;
  }
  .check-arrow {
    grid-area: 1 / 2;
  }
}
</style>
