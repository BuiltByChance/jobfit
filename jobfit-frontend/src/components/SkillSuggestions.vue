<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ListChecks, ChevronDown, Check } from 'lucide-vue-next'
import { options } from '../state'
import { suggestSkills } from '../skills'

const props = withDefaults(defineProps<{ text: string; source?: string }>(), { source: '项目经历' })
const skills = defineModel<string[]>({ required: true })
const picked = ref<string[]>([])
const lastAdded = ref<string[]>([])
const suggestions = computed(() =>
  suggestSkills(props.text, skills.value, options.value?.skillDictionary),
)
const choices = computed(() =>
  suggestions.value.filter((item) => picked.value.includes(item.label)).map((item) => item.label),
)
const slots = computed(() => Math.max(0, 30 - skills.value.length))
const added = computed(() => lastAdded.value.filter((label) => skills.value.includes(label)))
watch(
  () => props.text,
  () => {
    picked.value = []
    lastAdded.value = []
  },
)
watch(
  () => skills.value,
  () => {
    picked.value = [...choices.value]
  },
)
function apply() {
  const accepted = choices.value
  if (!accepted.length || accepted.length > slots.value) return
  skills.value = [...skills.value, ...accepted]
  lastAdded.value = accepted
  picked.value = []
}
</script>
<template>
  <div v-if="suggestions.length || added.length" class="skill-hints">
    <details v-if="suggestions.length">
      <summary>
        <ListChecks :size="18" />
        <span>从{{ source }}中识别到 {{ suggestions.length }} 项待确认技能</span>
        <ChevronDown :size="16" />
      </summary>
      <p class="hint">根据本地词表提取，可能漏掉或误读上下文。请只勾选你实际使用过的技能。</p>
      <div class="suggestion-list">
        <label v-for="item in suggestions" :key="item.label">
          <input
            type="checkbox"
            v-model="picked"
            :value="item.label"
            :aria-label="'确认技能 ' + item.label"
            :disabled="!picked.includes(item.label) && choices.length >= slots"
          />
          <span>
            <b>{{ item.label }}</b>
            <small>{{ item.evidence }}</small>
          </span>
        </label>
      </div>
      <div class="row wrap between">
        <span class="hint">{{
          slots ? '还可以添加 ' + slots + ' 项' : '已达 30 项上限，请先移除不需要的标签'
        }}</span>
        <button
          class="outline"
          type="button"
          :disabled="!choices.length || choices.length > slots"
          @click="apply"
        >
          <Check :size="15" />加入已选技能（{{ choices.length }}）
        </button>
      </div>
    </details>
    <p v-if="added.length" role="status">已加入标签 {{ added.join('、') }}，保存简历后参与匹配。</p>
  </div>
  <slot v-else name="empty" />
</template>
<style scoped>
.skill-hints {
  padding: 12px 15px;
  border: 1px solid #d2e1ff;
  border-radius: 11px;
  background: #f4f8ff;
  font-size: 13px;
}
summary {
  display: flex;
  align-items: center;
  gap: 8px;
  list-style: none;
  cursor: pointer;
  color: #244fc9;
  font-size: 14px;
  font-weight: 600;
}
summary::-webkit-details-marker {
  display: none;
}
summary span {
  flex: 1;
}
details[open] summary svg:last-child {
  transform: rotate(180deg);
}
details > .hint {
  margin-top: 7px;
}
.suggestion-list {
  margin: 10px 0;
  display: grid;
  gap: 6px;
  max-height: 234px;
  overflow: auto;
}
.suggestion-list label {
  display: flex;
  flex-direction: row;
  gap: 9px;
  align-items: flex-start;
  padding: 9px;
  background: white;
  border: 1px solid var(--line);
  border-radius: 8px;
  cursor: pointer;
}
.suggestion-list label:has(input:checked) {
  border-color: #729af6;
  background: #fbfcff;
}
.suggestion-list input[type='checkbox'] {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  margin: 2px 0;
  accent-color: var(--primary);
}
.suggestion-list small {
  display: block;
  font-size: 13px;
  color: var(--body);
  font-weight: 400;
}
.skill-hints .outline {
  height: 34px;
  font-size: 13px;
  padding-inline: 12px;
}
.skill-hints [role='status'] {
  color: #096852;
}
details + [role='status'] {
  margin-top: 9px;
}
</style>
