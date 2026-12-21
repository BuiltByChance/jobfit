<script setup lang="ts">
import { ref } from 'vue'
import { X } from 'lucide-vue-next'
import { options } from '../state'
import { skillKey } from '../skills'
const skills = defineModel<string[]>({ required: true })
const entry = ref('')
const error = ref('')
const field = ref<HTMLInputElement>()
const separators = /[,，、;；\r\n]+/
function commit() {
  const next = [...skills.value]
  const keys = new Set(next.map(key))
  error.value = ''
  for (const text of entry.value.split(separators)) {
    const value = text.trim()
    if (!value || keys.has(key(value))) continue
    if (value.length > 30) {
      error.value = '每个技能名称请控制在 30 个字符以内'
      return false
    }
    if (next.length >= 30) {
      error.value = '最多可以添加 30 个技能'
      return false
    }
    keys.add(key(value))
    next.push(value)
  }
  skills.value = next
  entry.value = ''
  return true
}
function key(s: string) {
  return skillKey(s, options.value?.skillDictionary)
}
function remove(index: number) {
  skills.value = skills.value.filter((_, i) => i !== index)
  error.value = ''
}
function keydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter' || separators.test(e.key)) {
    e.preventDefault()
    commit()
  }
  if (e.key === 'Backspace' && !entry.value && skills.value.length) remove(skills.value.length - 1)
}
function paste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text')
  if (text && separators.test(text)) {
    e.preventDefault()
    entry.value += text
    commit()
  }
}
defineExpose({ commit })
</script>
<template>
  <div class="skill-field">
    <div class="row between">
      <b>技能标签</b><span class="counter">{{ skills.length }} / 30</span>
    </div>
    <div class="tag-editor" @click.self="field?.focus()">
      <span v-for="(tag, index) in skills" :key="tag" class="input-tag"
        >{{ tag
        }}<button type="button" :aria-label="'移除 ' + tag" @click="remove(index)">
          <X :size="13" /></button
      ></span>
      <input
        ref="field"
        v-model="entry"
        aria-label="技能标签"
        placeholder="输入技能后按回车"
        @keydown="keydown"
        @blur="commit"
        @paste="paste"
        @input="error = ''"
      />
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-else class="hint">支持用逗号分隔多项，例如 Java、Spring Boot、MySQL。</p>
  </div>
</template>
