<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { FileText, FileInput, Plus, Trash2 } from 'lucide-vue-next'
import { FileProblem, readResume } from '../imports/readResume'
import SkillSuggestions from './SkillSuggestions.vue'
import { guidedDemo } from '../state'
import practiceText from '../../../demo/tour/练习简历.txt?raw'

const skills = defineModel<string[]>('skills', { required: true })
const project = defineModel<string>('project', { required: true })
const input = ref<HTMLInputElement>()
const reading = ref(false)
const preview = ref('')
const error = ref('')
const selected = ref<number[]>([])
const confirmation = ref('')
let version = 0

const lines = computed(() =>
  preview.value
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 300),
)
const excerpt = computed(() => lines.value.filter((_, i) => selected.value.includes(i)).join('\n'))
const draft = computed(() => [project.value.trimEnd(), excerpt.value].filter(Boolean).join('\n'))
const tooLong = computed(() => draft.value.length > 3000)

function discard() {
  version++
  reading.value = false
  preview.value = ''
  selected.value = []
  error.value = ''
  confirmation.value = ''
}
function choose(e: Event) {
  const control = e.target as HTMLInputElement
  const file = control.files?.item(0)
  control.value = ''
  if (file) void load(file)
}
function loadPractice() {
  if (guidedDemo.value && !reading.value && !preview.value) {
    void load(new File([practiceText], '练习简历.txt', { type: 'text/plain' }))
  }
}
async function load(file: File) {
  discard()
  const current = version
  reading.value = true
  try {
    const raw = await readResume(file)
    if (current === version) preview.value = raw
  } catch (e) {
    if (current === version)
      error.value = e instanceof FileProblem ? e.message : '读取失败，请检查文件或直接粘贴项目经历。'
  } finally {
    if (current === version) reading.value = false
  }
}
function add() {
  if (!excerpt.value || tooLong.value) return
  project.value = draft.value
  confirmation.value = '已追加 ' + selected.value.length + ' 段到项目经历，保存前可以继续编辑。'
  selected.value = []
}
onBeforeUnmount(discard)
</script>

<template>
  <div class="local-file">
    <div class="row between wrap">
      <input
        ref="input"
        type="file"
        hidden
        accept=".txt,.docx,.pdf"
        aria-label="选择本地简历"
        @change="choose"
      />
      <button type="button" class="outline" :disabled="reading" @click="input?.click()">
        <FileInput :size="16" />{{
          reading ? '正在本机读取…' : preview ? '重新选择文件' : '读取已有简历'
        }}
      </button>
      <button v-if="preview || reading" type="button" class="plain" @click="discard">
        <Trash2 :size="14" />{{ reading ? '取消读取' : '清除预览' }}
      </button>
      <button v-else-if="guidedDemo" type="button" class="outline" @click="loadPractice">
        载入练习简历
      </button>
      <span v-if="!preview && !reading" class="hint">PDF、DOCX、TXT · 最大 5 MB · 原文件不上传</span>
    </div>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <div v-if="preview" class="review">
      <p class="hint">
        已在本机读取
        {{ preview.length }}
        字符。只会保存你加入表单的内容。常见手机号、证件号与邮箱已尝试遮盖，请自行检查其他隐私信息。
      </p>
      <SkillSuggestions v-model="skills" :text="preview" source="文件">
        <template #empty><p class="hint">没有发现新的技能建议，可以手动补充标签。</p></template>
      </SkillSuggestions>
      <details>
        <summary><FileText :size="15" />选择要追加的项目段落</summary>
        <p class="hint">按文件中的文字顺序列出，最多预览前 300 段。只勾选需要的项目经历。</p>
        <div class="lines">
          <label v-for="(text, i) in lines" :key="i">
            <input v-model="selected" type="checkbox" :value="i" @change="confirmation = ''" />
            <span>{{ text }}</span>
          </label>
        </div>
        <div class="row between wrap">
          <span :class="tooLong ? 'error' : 'hint'"
            >{{ tooLong ? '超过上限，请减少所选段落' : '追加后' }} {{ draft.length }} / 3000 字符</span
          >
          <button type="button" class="outline" :disabled="tooLong || !excerpt" @click="add">
            <Plus :size="14" />追加所选段落（{{ selected.length }}）
          </button>
        </div>
      </details>
      <p v-if="confirmation" role="status">{{ confirmation }}</p>
    </div>
  </div>
</template>
<style scoped>
.local-file {
  padding: 12px 14px;
  border: 1px dashed #c6d5f1;
  background: #f9fbff;
  border-radius: 11px;
}
.local-file .outline {
  height: 34px;
  font-size: 13px;
  padding: 0 12px;
}
.local-file .error {
  margin-top: 6px;
}
.local-file .plain {
  font-size: 13px;
}
.review {
  display: grid;
  gap: 10px;
  margin-top: 8px;
  min-width: 0;
}
.review > details {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
.review summary {
  color: #244fc9;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.review summary::-webkit-details-marker {
  display: none;
}
.review summary:after {
  content: '＋';
  margin-left: auto;
}
.review details[open] summary:after {
  content: '−';
}
.review .lines {
  max-height: 220px;
  overflow-y: auto;
  margin: 10px 0;
  padding: 4px;
  border-radius: 9px;
  background: white;
  border: 1px solid var(--line);
}
.lines label {
  cursor: pointer;
  flex-direction: row;
  align-items: flex-start;
  padding: 7px;
  line-height: 1.65;
  font-size: 13px;
  color: var(--body);
  font-weight: 400;
}
.lines label:has(:checked) {
  background: #edf4ff;
}
.lines label input[type='checkbox'] {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  accent-color: var(--primary);
  margin: 2px 0;
}
.review [role='status'] {
  font-size: 13px;
  color: #096852;
}
</style>
