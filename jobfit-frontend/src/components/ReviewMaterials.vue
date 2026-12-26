<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { FileInput, ShieldCheck } from 'lucide-vue-next'
import { FileProblem, MAX_TEXT, readResume } from '../imports/readResume'
import { reviewText } from '../review/evidence'

const props = defineProps<{
  currentName: string
  localText: string
  posting: string
  hasChecklist: boolean
}>()
const emit = defineEmits<{ apply: [localText: string, posting: string]; cancel: [] }>()
const resume = ref(props.localText)
const job = ref(props.posting)
const error = ref('')
const picker = ref<HTMLInputElement>()
const reading = ref(false)
let readId = 0
function cancelRead() {
  readId++
  reading.value = false
  error.value = ''
}
function clearResume() {
  cancelRead()
  resume.value = ''
}
async function readFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.item(0)
  input.value = ''
  if (!file) return
  cancelRead()
  const id = readId
  reading.value = true
  try {
    const text = await readResume(file)
    if (id === readId) resume.value = reviewText(text)
  } catch (e) {
    if (id === readId)
      error.value = e instanceof FileProblem ? e.message : '读取失败，请直接粘贴相关经历。'
  } finally {
    if (id === readId) reading.value = false
  }
}
function apply() {
  if (reading.value) return
  emit('apply', reviewText(resume.value.trim()), reviewText(job.value.trim()))
}
onBeforeUnmount(cancelRead)
</script>
<template>
  <form class="review-materials" @submit.prevent="apply">
    <div class="material-header">
      <label for="review-resume">本地简历或项目经历</label>
      <input
        type="file"
        ref="picker"
        accept=".pdf,.docx,.txt"
        hidden
        aria-label="选择临时简历"
        @change="readFile"
      />
      <button v-if="reading" type="button" class="link" @click="cancelRead">取消读取</button>
      <button v-else type="button" class="link" @click="picker?.click()">
        <FileInput :size="15" />读取文件
      </button>
    </div>
    <textarea
      id="review-resume"
      v-model="resume"
      :disabled="reading"
      :maxlength="MAX_TEXT"
      spellcheck="false"
      autocomplete="off"
      placeholder="粘贴要核对的简历内容，或选择 PDF、DOCX、TXT 文件（最大 5 MB）。"
    />
    <div class="material-caption">
      <span>{{
        resume.trim() ? '仅对照这段文字，不混用原简历标签。' : '留空使用' + currentName + '。'
      }}</span>
      <button v-if="resume" type="button" class="link" :disabled="reading" @click="clearResume">
        清空简历文本
      </button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="material-header">
      <label for="review-posting">目标岗位原文</label>
      <button v-if="job" type="button" class="link" @click="job = ''">清空岗位文本</button>
    </div>
    <textarea
      id="review-posting"
      v-model="job"
      maxlength="12000"
      spellcheck="false"
      autocomplete="off"
      placeholder="可粘贴任职要求或岗位职责。例如，要求 Java 或 Go，Redis 经验优先。"
    />
    <p class="material-caption">
      {{ job.trim() ? '仅分析这段岗位原文。' : '留空使用当前岗位的技能标签。' }}
    </p>
    <p class="materials-safety">
      <ShieldCheck
        :size="16"
      />原文件和粘贴内容只在当前页面处理。请检查个人信息，关闭对话框后清除本次材料。
    </p>
    <p v-if="hasChecklist" class="hint">
      更换材料会清空本次修改清单和自测题，原简历和匹配分数保持不变。
    </p>
    <footer class="row wrap">
      <button class="outline" type="button" @click="emit('cancel')">返回</button>
      <button class="primary" type="submit" :disabled="reading">
        {{ reading ? '正在读取…' : '开始对照' }}
      </button>
    </footer>
  </form>
</template>
<style scoped>
.review-materials {
  display: grid;
  gap: 8px;
}
.material-header,
.material-caption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.material-header {
  margin-top: 8px;
  font-weight: 650;
}
.material-header button,
.material-caption,
.materials-safety {
  font-size: 13px;
}
.material-caption {
  color: var(--muted);
}
textarea {
  width: 100%;
  resize: vertical;
  min-height: 108px;
  max-height: 32dvh;
  border: 1px solid #ccd6e7;
  border-radius: 10px;
  padding: 11px 13px;
  font-size: 14px;
  line-height: 1.7;
}
.materials-safety {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  color: #2f645a;
  background: #eff9f6;
  border-radius: 9px;
  padding: 10px 12px;
  margin: 5px 0;
}
.materials-safety svg {
  margin-top: 2px;
}
footer {
  justify-content: flex-end;
  gap: 10px;
  margin-top: 6px;
}
</style>
