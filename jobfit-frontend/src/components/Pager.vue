<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
const props = defineProps<{ page: number; size: number; total: number }>()
const emit = defineEmits<{ change: [page: number] }>()
const count = computed(() => Math.ceil(props.total / props.size))
const pages = computed(() => {
  const first = Math.max(1, Math.min(props.page - 2, count.value - 4))
  return Array.from({ length: Math.min(count.value, 5) }, (_, index) => first + index)
})
</script>
<template>
  <nav v-if="count > 1" class="pager" aria-label="分页">
    <button :disabled="page <= 1" aria-label="上一页" @click="emit('change', page - 1)">
      <ChevronLeft :size="17" />
    </button>
    <button
      v-for="i in pages"
      :key="i"
      :aria-current="page === i ? 'page' : undefined"
      :aria-label="'第 ' + i + ' 页'"
      @click="emit('change', i)"
    >
      {{ i }}
    </button>
    <button :disabled="page >= count" aria-label="下一页" @click="emit('change', page + 1)">
      <ChevronRight :size="17" />
    </button>
  </nav>
</template>
