<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { PencilLine, Search, X } from 'lucide-vue-next'
import { extract, type Reference, type ReviewSession } from '../review/analysis'

const props = defineProps<{
  session: ReviewSession
  lines: Reference[]
  query?: string
  label?: string
}>()
const emit = defineEmits<{ edit: [line: Reference]; 'update:query': [value: string] }>()
const field = ref<HTMLInputElement>()
const id = useId()
const list = ref<HTMLDivElement>()
const filter = computed({
  get: () => props.query ?? '',
  set: (value: string) => emit('update:query', value),
})
const fold = (text: string) => text.normalize('NFKC').toLowerCase()
// Only search the confirmed copy. Never use a filtered index as a draft edit key.
const index = computed(() =>
  props.lines.map((line) => {
    const text = extract(props.session.sent.resume, line)
    return { line, text, folded: fold(text) }
  }),
)
const matches = computed(() => {
  const query = fold(props.query ?? '').trim()
  if (!query) return index.value
  if (/^#\d+$/u.test(query)) {
    const id = Number(query.slice(1))
    return index.value.filter(({ line }) => line.number === id)
  }
  const words = query.split(/\s+/u)
  return index.value.filter(({ folded }) => words.every((word) => folded.includes(word)))
})
watch(
  () => props.query,
  () => {
    if (list.value) list.value.scrollTop = 0
  },
)
function clear() {
  emit('update:query', '')
  field.value?.focus()
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape' && props.query) {
    event.preventDefault()
    event.stopPropagation()
    clear()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    list.value?.querySelector('button')?.focus()
  }
}
</script>

<template>
  <div v-if="query !== undefined" class="line-search">
    <div>
      <Search :size="15" />
      <input
        ref="field"
        type="text"
        role="searchbox"
        aria-label="查找简历原句"
        placeholder="关键词或编号，如 #13"
        v-model="filter"
        maxlength="120"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        @keydown="keydown"
      />
      <button v-if="query" type="button" aria-label="清空查找内容" @click="clear">
        <X :size="16" />
      </button>
    </div>
    <span role="status">{{ matches.length ? matches.length + ' 句' : '未找到' }}</span>
  </div>
  <div v-if="matches.length" ref="list" class="result-lines">
    <button
      v-for="{ line, text } in matches"
      :key="line.number"
      type="button"
      :data-picked-line="query !== undefined ? line.number : undefined"
      :aria-describedby="id + '-' + line.number"
      :aria-label="(label ? label + ' · ' : '') + '修改简历第 ' + line.number + ' 句'"
      @click="emit('edit', line)"
    >
      <span>第 {{ line.number }} 句</span>
      <span :id="id + '-' + line.number"
        >{{ text
        }}<small v-if="session.edits[line.number] !== undefined">{{
          session.edits[line.number] ? '草稿中已修改' : '草稿中已合并'
        }}</small></span
      >
      <PencilLine :size="15" />
    </button>
  </div>
  <p v-else-if="query" class="analysis-foot">试试其他原词，或清空搜索查看可选原句。</p>
</template>
