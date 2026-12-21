<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'
defineProps<{ title: string; wide?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLDialogElement>()
onMounted(() => {
  panel.value?.showModal()
  panel.value?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
})
onBeforeUnmount(() => panel.value?.close())
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="panel"
      :aria-label="title"
      :class="{ wide }"
      @cancel.prevent="emit('close')"
      @click.self="emit('close')"
    >
      <div class="modal-body">
        <header class="modal-head">
          <h2>{{ title }}</h2>
          <button type="button" class="icon-btn" aria-label="关闭" @click="emit('close')">
            <X :size="21" />
          </button>
        </header>
        <slot />
      </div>
    </dialog>
  </Teleport>
</template>
