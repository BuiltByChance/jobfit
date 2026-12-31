<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowUpRight,
  BriefcaseBusiness,
  ChevronLeft,
  FileInput,
  FileText,
  ListChecks,
  ShieldCheck,
  Sparkles,
} from 'lucide-vue-next'
import { api, messageOf } from '../api'
import { originalLink } from '../lab'
import { dialog, resumes, user } from '../state'
import type { Job, Resume } from '../types'
import { FileProblem, readResume } from '../imports/readResume'
import {
  draftText,
  lacksJobContent,
  makePreview,
  matchesPreview,
  MAX_CV,
  MAX_JD,
  problem,
  requestFor,
  reviewVersion,
  sameRelease,
  sanitize,
  storedResume,
  versionLabel,
  type Access,
  type Analysis,
  type Materials,
  type ReviewSession,
} from '../review/analysis'
import { maskForAnalysis } from '../review/privacy'
import { compareFindings, isRevision } from '../review/recheck'
import { reviewGuard } from '../review/leave'
import ReviewResults from './ReviewResults.vue'
import '../styles/analysis.css'

const props = defineProps<{
  job?: Job
  resume?: Resume
  localText?: string
  posting?: string
  existing?: ReviewSession
}>()
const emit = defineEmits<{ save: [ReviewSession]; back: []; local: [Materials] }>()
const standalone = !props.job
const guard = inject(reviewGuard, null)
const initial: Materials =
  props.job && props.resume
    ? makePreview(props.job, props.resume, props.localText ?? '', props.posting ?? '')
    : { resume: '', posting: '', source: 'description' }
const emptySummary = initial.source === 'summary' && lacksJobContent(initial)
const sourceUrl = computed(() => props.job?.sourceUrl && originalLink(props.job.sourceUrl))
const preview = ref<Materials>(
  props.existing
    ? { ...props.existing.sent }
    : emptySummary
      ? { resume: initial.resume, posting: '', source: 'description' }
      : { ...initial },
)
const access = ref<Access>()
const checking = ref(false)
const reading = ref(false)
const sentBefore = computed(() => !!props.existing)
const draft = computed(() => (props.existing ? draftText(props.existing) : ''))
const hasChanges = computed(() => !!props.existing && draft.value !== props.existing.sent.resume)
const samePosting = computed(
  () =>
    props.existing &&
    preview.value.posting === props.existing.sent.posting &&
    preview.value.source === props.existing.sent.source,
)
const canCompare = computed(
  () =>
    !!props.existing &&
    isRevision(props.existing, preview.value) &&
    (!access.value?.available || sameRelease(access.value, props.existing.report)),
)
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
  if (field === 'resume') sourceName.value = '本机输入'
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
      : props.resume?.id
        ? '已保存的简历'
        : '本机输入',
)
function chooseResume(event: Event) {
  const select = event.target as HTMLSelectElement
  const saved = resumes.value.find((r) => r.id && r.id === Number(select.value))
  select.value = ''
  if (busy.value || !saved || preview.value.resume.trim()) return
  confirmed.value = false
  preview.value.resume = maskForAnalysis(storedResume(saved))
  sourceName.value = '已保存的简历'
}
const controller = new AbortController()
const invalid = computed(() => problem(preview.value))
const hasPair = computed(() => !!(preview.value.resume.trim() && preview.value.posting.trim()))
const readyForLocal = computed(
  () =>
    hasPair.value &&
    !reading.value &&
    !sending.value &&
    preview.value.resume.length <= MAX_CV &&
    preview.value.posting.length <= MAX_JD,
)
const available = computed(() => !!user.value && !!access.value?.available && access.value.remaining > 0)
const busy = computed(() => reading.value || sending.value || checking.value)
const canSend = computed(() => !busy.value && available.value && !invalid.value && confirmed.value)
const hasContent = computed(
  () => !!(props.existing || preview.value.resume || preview.value.posting || reading.value),
)
defineExpose({ hasContent, sending })
const originalBefore = ref(
  initial.source === 'description'
    ? initial.posting
    : props.existing?.sent.source === 'description'
      ? props.existing.sent.posting
      : '',
)
const summaryBefore = ref(initial.source === 'summary' ? initial.posting : '')

// Switching fields alone isn't an edit. Include the hidden field so a pasted
// description stays protected even after switching back to the summary.
function fields() {
  const { resume, posting, source } = preview.value
  return {
    resume,
    description: source === 'description' ? posting : originalBefore.value,
    summary: source === 'summary' ? posting : summaryBefore.value,
  }
}
const baseline = ref(fields())
const usedLocally = ref(false)
const changed = computed(() => {
  const now = fields()
  return (
    baseline.value.resume !== now.resume ||
    baseline.value.description !== now.description ||
    baseline.value.summary !== now.summary
  )
})
const applyOnReturn = computed(() => readyForLocal.value && (changed.value || usedLocally.value))
if (guard) {
  watch(
    [reading, sending, changed],
    () => {
      guard.activity.value = sending.value
        ? 'sending'
        : reading.value
          ? 'reading'
          : changed.value
            ? 'preview'
            : undefined
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => (guard.activity.value = undefined))
}

function compareLocally() {
  if (!readyForLocal.value) return
  confirmed.value = false
  usedLocally.value = true
  emit('local', sanitize(preview.value))
}
function back() {
  if (sending.value || reading.value) return
  confirmed.value = false
  selected.value = ''
  if (props.existing) {
    // Cancel this revision. A future recheck must start with the saved draft
    // and confirmed posting, never the cancelled adjustment to another role.
    originalBefore.value = baseline.value.description
    summaryBefore.value = baseline.value.summary
    useCopy(hasChanges.value)
    editing.value = false
  } else if (applyOnReturn.value) compareLocally()
  else emit('back')
}

async function focusTop() {
  await nextTick()
  start.value?.closest('dialog')?.scrollTo?.({ top: 0 })
  if (standalone) start.value?.scrollIntoView?.({ block: 'start' })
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
      error.value = '暂时无法核对分析权限，仍可使用本地对照。'
  } finally {
    checking.value = false
  }
}
onMounted(() => {
  if (editing.value) void options()
})
watch(
  () => user.value?.id,
  (id, previous) => {
    confirmed.value = false
    access.value = undefined
    if (standalone && id && !previous) void options()
  },
)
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

function useCopy(useDraft: boolean) {
  if (!props.existing) return
  confirmed.value = false
  const copy = props.existing.sent
  preview.value = sanitize({ ...copy, resume: useDraft ? draft.value : copy.resume })
  baseline.value = fields()
  sourceName.value = useDraft ? '我的修改稿' : '上次确认的副本'
}
function revisePreview() {
  useCopy(hasChanges.value)
  editing.value = true
  void options()
}

async function analyze() {
  const account = access.value
  if (!canSend.value || !account) return
  if (props.existing && draft.value !== preview.value.resume && guard && !guard.mayDiscard('submit')) {
    confirmed.value = false
    return
  }
  const sent = { ...preview.value }
  const body = requestFor(sent, confirmed.value)
  confirmed.value = false
  sending.value = true
  error.value = ''
  try {
    const data = await api<Analysis>(
      '/review/analysis',
      'POST',
      body,
      controller.signal,
      reviewVersion(account),
    )
    if (controller.signal.aborted) return
    if (!matchesPreview(data, sent, account)) {
      error.value = '引用与确认的原文不符，未显示本次结果。仍可使用本地对照。'
    } else {
      const comparison = props.existing ? compareFindings(props.existing, sent, data) : undefined
      baseline.value = fields()
      emit('save', { sent, report: data, edits: {}, comparison })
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
      :standalone="standalone"
      :session="existing"
      @save="emit('save', $event)"
      @back="emit('back')"
      @again="revisePreview"
    />
    <template v-else>
      <div v-if="!standalone || existing" class="analysis-head">
        <div>
          <h3>检查发送内容</h3>
          <p>文件留在本机。请检查并编辑两份文本，再决定是否发送。</p>
        </div>
        <button class="link" @click="back" :disabled="sending || reading">
          <ChevronLeft :size="15" />{{
            existing ? '返回上次结果' : applyOnReturn ? '按预览本地对照' : '返回对照'
          }}
        </button>
      </div>
      <div v-if="existing && hasChanges" class="revision-preview">
        <p v-if="checking">正在核对本次分析权限。</p>
        <p v-else-if="canCompare">已带入修改稿和上次的岗位。分析后可在本机对比两次结果。</p>
        <p v-else>材料或分析版本有变化，本次将单独分析。需要对比时请使用修改稿和原岗位。</p>
        <button
          v-if="samePosting && preview.resume === draft"
          class="link"
          @click="useCopy(false)"
          :disabled="busy"
        >
          改用上次原稿
        </button>
        <button
          v-else-if="samePosting && preview.resume === existing.sent.resume"
          class="link"
          @click="useCopy(true)"
          :disabled="busy"
        >
          改用修改稿
        </button>
      </div>
      <div v-if="sourceUrl || emptySummary" class="posting-guide">
        <span v-if="emptySummary">摘要里没有技能标签。请粘贴岗位职责或任职要求，再做对照。</span>
        <span v-else-if="preview.source === 'summary'"
          >摘要只列技能名。要核对具体任务和优先条件，请改用岗位原文。</span
        >
        <span v-else>只需粘贴岗位职责和任职要求。请去掉招聘方的联系方式。</span>
        <a v-if="sourceUrl" :href="sourceUrl" class="link" target="_blank" rel="noopener noreferrer">
          查看招聘原文<ArrowUpRight :size="14" />
        </a>
      </div>
      <div class="analysis-preview">
        <div class="analysis-field">
          <div>
            <label for="analysis-cv"><FileText v-if="standalone" :size="18" />简历全文</label>
            <select
              v-if="resumes.length && !preview.resume.trim()"
              class="saved-source"
              :disabled="busy"
              aria-label="从我的简历选择"
              @change="chooseResume"
            >
              <option value="">从我的简历选择</option>
              <option v-for="cv in resumes" :key="cv.id" :value="cv.id">{{ cv.title }}</option>
            </select>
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
            @input="sourceName = '本机输入'"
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
            <label for="analysis-job"
              ><BriefcaseBusiness v-if="standalone" :size="18" />{{
                preview.source === 'summary' ? '岗位摘要' : '岗位原文'
              }}</label
            >
            <button
              v-if="initial.source === 'summary' && !emptySummary"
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
            placeholder="粘贴目标岗位的职责和任职要求。可以来自公司官网或招聘平台。"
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
      <p v-if="invalid && hasPair" role="alert" class="invalid">{{ invalid }}</p>
      <p v-if="error" role="alert" class="invalid">{{ error }}</p>
      <p v-if="existing" class="analysis-notice">
        对照成功后将以这次预览为新的草稿。返回上次结果会放弃本轮预览的调整，保留上次草稿。
      </p>
      <div v-if="standalone" class="local-check">
        <button type="button" class="outline" :disabled="!readyForLocal" @click="compareLocally">
          <ListChecks :size="16" />本地对照
        </button>
        <span>按技能逐项核对，不调用模型，不消耗次数。</span>
      </div>
      <div v-if="available" class="analysis-send">
        <label class="analysis-confirm">
          <input type="checkbox" v-model="confirmed" :disabled="busy || !!invalid" />
          <span
            >我已核对，同意本次将两份预览文字和岗位来源类型通过 JobFit
            发给阿里云百炼（北京）的千问模型。</span
          >
        </label>
        <div>
          <small v-if="access" :title="access.model + ' · ' + (access.digest ?? access.version)"
            >{{ versionLabel(access) }} · 今日还可分析 {{ access.remaining }} 次</small
          >
          <button class="primary" @click="analyze" :disabled="!canSend">
            <Sparkles :size="16" />{{ sending ? '正在对照整份简历…' : '确认发送并分析' }}
          </button>
        </div>
        <p v-if="sending" role="status">关闭窗口可停止等待，已发出的请求仍可能计入额度。</p>
      </div>
      <p v-else class="analysis-notice" role="status">
        {{
          !user
            ? standalone
              ? '登录已开通 AI 的账号后可发送给千问。'
              : '当前为本机预览。登录已开通 AI 的账号后才能发送，返回可继续本地对照。'
            : checking
              ? '正在核对分析权限…'
              : access?.available
                ? '今日分析额度已用完，仍可返回使用本地对照。'
                : '当前账号未开通 AI 分析，预览内容不会发送，仍可使用本地对照。'
        }}
        <button v-if="standalone && !user" class="link" @click="dialog = 'login'">登录 / 注册</button>
      </p>
    </template>
  </section>
</template>
