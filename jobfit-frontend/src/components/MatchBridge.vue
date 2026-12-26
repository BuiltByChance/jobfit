<script setup lang="ts">
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import type { Result, Resume } from '../types'
import MatchPanel from './MatchPanel'
const props = defineProps<{ item: Result; resume: Resume; canCompare?: boolean }>()
const emit = defineEmits<{ rules: []; compare: [] }>()
const host = ref<HTMLElement>()
let root: Root | undefined
function render() {
  root?.render(
    createElement(MatchPanel, {
      key: props.item.job.id + '-' + props.resume.id,
      item: props.item,
      resume: props.resume,
      onRules: () => emit('rules'),
      onCompare: props.canCompare ? () => emit('compare') : undefined,
    }),
  )
}
onMounted(() => {
  root = createRoot(host.value!)
  render()
})
watch(() => [props.item, props.resume, props.canCompare], render)
onBeforeUnmount(() => {
  root?.unmount()
})
</script>
<template><div ref="host" class="react-match"></div></template>
