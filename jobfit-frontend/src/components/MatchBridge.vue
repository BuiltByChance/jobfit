<script setup lang="ts">
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import type { Result, Resume } from '../types'
import MatchPanel from './MatchPanel'
const props = defineProps<{ item: Result; resume: Resume; canCompare?: boolean }>()
const emit = defineEmits<{ rules: []; compare: [] }>()
const host = ref<HTMLElement>()
let root: Root | undefined
function render() {
  const panel = createElement(MatchPanel, {
    key: props.item.job.id + '-' + props.resume.id,
    item: props.item,
    resume: props.resume,
    onRules: () => emit('rules'),
    onCompare: props.canCompare ? () => emit('compare') : undefined,
  })
  // Commit the score with Vue's title and source link, before the next paint.
  flushSync(() => root?.render(panel))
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
