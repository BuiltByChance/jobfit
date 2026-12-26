<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronLeft, FileInput, ShieldCheck, Sparkles } from 'lucide-vue-next'
import { api, messageOf } from '../api'
import { user } from '../state'
import type { Job, Resume } from '../types'
import { FileProblem, readResume } from '../imports/readResume'
import {
  makePreview,
  matchesPreview,
  MAX_CV,
  MAX_JD,
  problem,
  requestFor,
  sanitize,
  type Access,
  type Analysis,
  type Materials,
  type ReviewSession,
} from '../review/analysis'
import { maskForAnalysis } from '../review/privacy'
import ReviewResults from './ReviewResults.vue'
import '../styles/analysis.css'

const props = defineProps<{
  job: Job
  resume: Resume
  localText: string
  posting: string
  existing?: ReviewSession
}>()
const emit = defineEmits<{ save: [ReviewSession]; back: [] }>()
const initial = makePreview(props.job, props.resume, props.localText, props.posting)
const preview = ref<Materials>({ ...(props.existing?.sent ?? initial) })
const access = ref<Access>()
const checking = ref(false)
const reading = ref(false)
const sentBefore = computed(() => !!props.existing)
const editing = ref(!sentBefore.value)
const confirmed = ref(false)
const selected = ref('')
function rememberSelection(event: Event) {
  const area = event.target as HTMLTextAreaElement
  const phrase = area.value.slice(area.selectionStart, area.selectionEnd).trim()
  selected.value = phrase && !phrase.includes('\n') && phrase.length <= 80 ? phrase : ''
}
function redactAll() {
  const phrase = selected.value
  if (!phrase || busy.value) return
  const hide = (text: string) => text.replaceAll(phrase, '［已隐去］')
  preview.value = {
    ...preview.value,
    resume: hide(preview.value.resume),
    posting: hide(preview.value.posting),
  }
  summaryBefore.value = hide(summaryBefore.value)
  originalBefore.value = hide(originalBefore.value)
}
function pasted(e: ClipboardEvent, field: 'resume' | 'posting') {
  const area = e.target as HTMLTextAreaElement
  const text = e.clipboardData?.getData('text/plain')
  if (!text) return
  e.preventDefault()
  const prefix = area.value.slice(0, area.selectionStart)
  const suffix = area.value.slice(area.selectionEnd)
  const value = maskForAnalysis(prefix + text + suffix)
  preview.value[field] = value
  confirmed.value = false
  void nextTick(() => {
    const offset = Math.max(0, value.length - suffix.length)
    area.setSelectionRange(offset, offset)
  })
}
const sending = ref(false)
const error = ref('')
const fileInput = ref<HTMLInputElement>()
const postingBox = ref<HTMLTextAreaElement>()
const start = ref<HTMLElement>()
const sourceName = ref(
  sentBefore.value
    ? '上次确认的副本'
    : props.localText
      ? '临时简历'
      : props.resume.id
        ? '已保存的简历'
        : '示例简历',
)
const controller = new AbortController()
const invalid = computed(() => problem(preview.value))
const available = computed(() => !!user.value && !!access.value?.available && access.value.remaining > 0)
const busy = computed(() => reading.value || sending.value || checking.value)
const canSend = computed(() => !busy.value && available.value && !invalid.value && confirmed.value)
const originalBefore = ref(
  initial.source === 'description'
    ? initial.posting
    : props.existing?.sent.source === 'description'
      ? props.existing.sent.posting
      : '',
)
const summaryBefore = ref(initial.source === 'summary' ? initial.posting : '')

async function focusTop() {
  await nextTick()
  start.value?.closest('dialog')?.scrollTo?.({ top: 0 })
  start.value?.focus({ preventScroll: true })
}
watch(
  preview,
  () => {
    confirmed.value = false
    selected.value = ''
    error.value = ''
  },
  { deep: true, flush: 'sync' },
)
watch(editing, focusTop)
async function options() {
  if (!user.value) return
  checking.value = true
  try {
    access.value = await api<Access>('/review/options', 'GET', undefined, controller.signal)
  } catch {
    access.value = undefined
    if (!controller.signal.aborted && !error.value)
      error.value = '暂时无法核对分析权限，请返回使用本地对照。'
  } finally {
    checking.value = false
  }
}
onMounted(() => {
  if (editing.value) void options()
})
onBeforeUnmount(() => controller.abort())

async function selectFile(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.item(0)
  field.value = ''
  if (!file || busy.value) return
  confirmed.value = false
  reading.value = true
  error.value = ''
  try {
    const text = await readResume(file)
    if (!controller.signal.aborted) {
      preview.value.resume = maskForAnalysis(text)
      sourceName.value = '本机文件'
    }
  } catch (err) {
    error.value = err instanceof FileProblem ? err.message : '文件读取失败，原预览已保留。'
  } finally {
    reading.value = false
  }
}
async function togglePosting() {
  if (preview.value.source === 'summary') {
    summaryBefore.value = preview.value.posting
    preview.value.source = 'description'
    preview.value.posting = originalBefore.value
  } else {
    originalBefore.value = preview.value.posting
    preview.value.source = 'summary'
    preview.value.posting = summaryBefore.value
  }
  await nextTick()
  postingBox.value?.focus()
}

function revisePreview() {
  confirmed.value = false
  editing.value = true
  void options()
}

async function analyze() {
  const account = access.value
  if (!canSend.value || !account) return
  const sent = { ...preview.value }
  const body = requestFor(sent, confirmed.value)
  confirmed.value = false
  sending.value = true
  error.value = ''
  try {
    const data = await api<Analysis>('/review/analysis', 'POST', body, controller.signal)
    if (controller.signal.aborted) return
    if (!matchesPreview(data, sent, account)) {
      error.value = '引用与确认的原文不符，未显示本次结果。仍可使用本地对照。'
    } else {
      emit('save', { sent, report: data, edits: {} })
      editing.value = false
      return
    }
  } catch (e) {
    if (controller.signal.aborted) return
    error.value = messageOf(e)
  } finally {
    sending.value = false
  }
  await options()
}
</script>

<template>
  <section class="cv-analysis" aria-label="整份简历与岗位对照" ref="start" tabindex="-1">
    <ReviewResults
      v-if="existing && !editing"
      :session="existing"
      @save="emit('save', $event)"
      @back="emit('back')"
      @again="revisePreview"
    />
    <template v-else>
      <div class="analysis-head">
        <div>
          <h3>检查发送内容</h3>
          <p>文件留在本机。请检查并编辑两份文本，再决定是否发送。</p>
        </div>
        <button class="link" @click="existing ? (editing = false) : emit('back')" :disabled="sending">
          <ChevronLeft :size="15" />{{ existing ? '返回上次结果' : '返回对照' }}
        </button>
      </div>
      <div class="analysis-preview">
        <div class="analysis-field">
          <div>
            <label for="analysis-cv">简历全文</label>
            <input
              hidden
              type="file"
              ref="fileInput"
              aria-label="读取整份简历"
              accept=".txt,.docx,.pdf"
              @change="selectFile"
            />
            <button class="link" @click="fileInput?.click()" :disabled="busy">
              <FileInput :size="15" />{{ reading ? '正在读取…' : '读取文件' }}
            </button>
          </div>
          <textarea
            id="analysis-cv"
            @select="rememberSelection"
            @click="rememberSelection"
            @paste="pasted($event, 'resume')"
            v-model="preview.resume"
            :disabled="reading || sending"
            autocomplete="off"
            spellcheck="false"
            placeholder="粘贴简历，或在本机读取 PDF、DOCX、TXT 文件。"
          />
          <div>
            <span>{{ sourceName }}</span><span :class="{ invalid: preview.resume.length > MAX_CV }"
              >{{ preview.resume.length }} / {{ MAX_CV }}</span
            >
          </div>
        </div>
        <div class="analysis-field">
          <div>
            <label for="analysis-job">{{
              preview.source === 'summary' ? '岗位摘要' : '岗位原文'
            }}</label>
            <button
              v-if="initial.source === 'summary'"
              class="link"
              @click="togglePosting"
              :disabled="busy"
            >
              {{ preview.source === 'summary' ? '改用岗位原文' : '使用岗位摘要' }}
            </button>
          </div>
          <textarea
            id="analysis-job"
            @select="rememberSelection"
            @click="rememberSelection"
            @paste="pasted($event, 'posting')"
            ref="postingBox"
            v-model="preview.posting"
            :disabled="sending"
            autocomplete="off"
            spellcheck="false"
            placeholder="粘贴这份岗位的职责和任职要求。"
          />
          <div>
            <span>{{
              preview.source === 'summary' ? '仅表示提及，无法判断是否必需' : '请检查职责与要求是否完整'
            }}</span><span :class="{ invalid: preview.posting.length > MAX_JD }"
              >{{ preview.posting.length }} / {{ MAX_JD }}</span
            >
          </div>
        </div>
      </div>
      <div class="analysis-privacy">
        <ShieldCheck :size="18" />
        <p>
          已尝试隐藏常见联系方式。请再检查姓名、学校和单位。选中一处文字，可同时遮盖两份材料中的同名内容。
          <button class="link" :disabled="busy" @click="preview = sanitize(preview)">重新遮盖</button>
          <button
            v-if="selected"
            class="link hide-selection"
            :disabled="busy"
            @mousedown.prevent
            @click="redactAll"
          >
            遮盖所有选中文字
          </button>
        </p>
      </div>
      <p v-if="invalid" role="alert" class="invalid">{{ invalid }}</p>
      <p v-if="error" role="alert" class="invalid">{{ error }}</p>
      <p v-if="existing" class="analysis-notice">
        重新分析成功后会替换上次结果和本地草稿。请先复制要保留的内容。
      </p>
      <div v-if="available" class="analysis-send">
        <label class="analysis-confirm">
          <input type="checkbox" v-model="confirmed" :disabled="busy || !!invalid" />
          <span
            >我已核对，同意本次将两份预览文字和岗位来源类型通过 JobFit
            发给阿里云百炼（北京）的千问模型。</span
          >
        </label>
        <div>
          <small>今日还可分析 {{ access?.remaining }} 次</small>
          <button class="primary" @click="analyze" :disabled="!canSend">
            <Sparkles :size="16" />{{ sending ? '正在对照整份简历…' : '确认发送并分析' }}
          </button>
        </div>
        <p v-if="sending" role="status">关闭窗口可停止等待，已发出的请求仍可能计入额度。</p>
      </div>
      <p v-else class="analysis-notice" role="status">
        {{
          !user
            ? '当前为本机预览。登录已开通 AI 的账号后才能发送，返回可继续本地对照。'
            : checking
              ? '正在核对分析权限…'
              : access?.available
                ? '今日分析额度已用完，仍可返回使用本地对照。'
                : '当前账号未开通 AI 分析，预览内容不会发送，仍可使用本地对照。'
        }}
      </p>
    </template>
  </section>
</template>
