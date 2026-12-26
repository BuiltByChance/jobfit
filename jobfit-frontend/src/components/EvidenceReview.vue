<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowUpRight,
  ArrowRight,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  FileText,
  Layers3,
  Lightbulb,
  PencilLine,
  ShieldCheck,
  Sparkles,
} from 'lucide-vue-next'
import { options } from '../state'
import type { Resume, Job } from '../types'
import { compareEvidence, fromJob, fromDescription, statusLabel } from '../review/evidence'
import { advice, checklist, describeNeed, needLabel } from '../review/advice'
import Modal from './Modal.vue'
import ReviewMaterials from './ReviewMaterials.vue'
import ReviewExercise from './ReviewExercise.vue'
import { exerciseNotes, previewFor, type Practice, type Preview } from '../review/coach'
import { originalLink } from '../lab'
import '../styles/review.css'

const props = defineProps<{ job: Job; resume: Resume }>()
const emit = defineEmits<{ close: [] }>()
const view = ref<'findings' | 'materials' | 'list' | 'exercise'>('findings')
const localText = ref('')
const pasting = ref('')
const active = ref(0)
const retained = ref<number[]>([])
const exercises = ref<Record<number, { data: Practice; preview: Preview; pinned: boolean }>>({})
const exercise = computed(() => exercises.value[active.value])
const copyStatus = ref('')
const source = computed(() => (props.job.sourceUrl ? originalLink(props.job.sourceUrl) : undefined))
const savedName = computed(() => (props.resume.id === 0 ? '示例 · ' : '') + props.resume.title)
const terms = computed(() => options.value?.skillDictionary ?? [])
const needs = computed(() =>
  pasting.value ? fromDescription(pasting.value, terms.value) : fromJob(props.job),
)
const findings = computed(() =>
  compareEvidence(
    needs.value,
    localText.value ? { skills: [], projectText: localText.value } : props.resume,
    terms.value,
  ),
)
const count = computed(() => findings.value.length)
const current = computed(() => findings.value[active.value])
const preview = computed(
  () => exercise.value?.preview ?? (current.value && previewFor(current.value, terms.value)),
)
const tip = computed(() => current.value && advice(current.value))
const selected = computed(() => findings.value.filter((_, idx) => retained.value.includes(idx)))
const notes = computed(() => {
  const saved = Object.values(exercises.value).filter((item) => item.pinned)
  const more = saved.map((item) => exerciseNotes(item.preview.skill, item.data)).join('\n\n')
  return checklist(selected.value) + (more ? '\n\nAI 自测题（模拟练习，不代表本人经历）\n' + more : '')
})
const applied = computed(() => findings.value.filter((f) => f.status === 'practice').length)
const copyField = ref<HTMLTextAreaElement>()
const header = ref<HTMLElement>()
const entry = ref<HTMLButtonElement[]>([])
const reviewTitle = computed(() =>
  view.value === 'materials'
    ? '选择对照材料'
    : view.value === 'exercise'
      ? 'AI 技能自测'
      : view.value === 'list'
        ? '我的修改清单'
        : '差距分析与修改建议',
)
const listed = computed(() => retained.value.includes(active.value))
const supportsClipboard = () => typeof navigator.clipboard?.writeText === 'function'
function reset() {
  retained.value = []
  exercises.value = {}
  active.value = 0
  copyStatus.value = ''
}
function apply(cv: string, target: string) {
  if (cv !== localText.value || target !== pasting.value) reset()
  localText.value = cv
  pasting.value = target
  view.value = 'findings'
}
function toggle() {
  const id = active.value
  if (listed.value && exercise.value) exercise.value.pinned = false
  retained.value = listed.value ? retained.value.filter((n) => n !== id) : [...retained.value, id]
  copyStatus.value = ''
}
function saveExercise(data: Practice, preview: Preview) {
  exercises.value[active.value] = { data, preview, pinned: false }
}
function pin() {
  const item = exercise.value
  if (!item) return
  if (!listed.value) toggle()
  item.pinned = !item.pinned
}
function revealCurrent() {
  const button = entry.value.find((b) => b.dataset.index === String(active.value))
  const nav = button?.parentElement
  if (!button || !nav) return
  // Keep scrolling inside the skill navigation, including after a phone rotates.
  const bounds = nav.getBoundingClientRect()
  const item = button.getBoundingClientRect()
  if (item.left < bounds.left || item.right > bounds.right)
    nav.scrollLeft += item.left - bounds.left - (nav.clientWidth - item.width) / 2
  if (item.top < bounds.top || item.bottom > bounds.bottom)
    nav.scrollTop += item.top - bounds.top - (nav.clientHeight - item.height) / 2
}
onMounted(() => window.addEventListener('resize', revealCurrent))
onBeforeUnmount(() => window.removeEventListener('resize', revealCurrent))
function goTo(idx: number) {
  active.value = idx
  void nextTick(revealCurrent)
}
async function copy() {
  const text = notes.value
  try {
    if (!supportsClipboard()) throw new Error()
    await navigator.clipboard.writeText(text)
    copyStatus.value = '已复制修改清单'
  } catch {
    copyField.value?.select()
    copyStatus.value = '已选中清单，请手动复制'
  }
}
watch(view, async () => {
  copyStatus.value = ''
  await nextTick()
  header.value?.closest('dialog')?.scrollTo?.({ top: 0 })
  header.value?.focus({ preventScroll: true })
  if (view.value === 'findings') revealCurrent()
})
</script>

<template>
  <Modal :title="reviewTitle" wide @close="emit('close')">
    <div class="review">
      <div class="review-target" ref="header" tabindex="-1">
        <div>
          <strong>{{ job.title }}</strong>
          <span>{{ job.company }}</span>
        </div>
        <button v-if="view === 'findings'" class="outline" @click="view = 'materials'">
          <PencilLine :size="15" />更换材料
        </button>
      </div>

      <ReviewExercise
        v-if="view === 'exercise' && preview && current"
        :finding="current"
        :preview="preview"
        :existing="exercise?.data"
        :included="!!exercise?.pinned"
        @back="view = 'findings'"
        @generated="saveExercise"
        @pin="pin"
      />
      <ReviewMaterials
        v-else-if="view === 'materials'"
        :current-name="savedName"
        :local-text="localText"
        :posting="pasting"
        :has-checklist="!!selected.length || !!Object.keys(exercises).length"
        @cancel="view = 'findings'"
        @apply="apply"
      />
      <div v-else-if="view === 'list'" class="review-list">
        <p>已选 {{ selected.length }} 项。清单可包含修改建议和选中的自测题，关闭窗口前请复制留存。</p>
        <textarea aria-label="修改清单内容" ref="copyField" readonly :value="notes" />
        <div class="row wrap between">
          <button class="link" @click="view = 'findings'"><ChevronLeft :size="15" />返回对照</button>
          <button class="primary" @click="copy"><Copy :size="16" />复制清单</button>
        </div>
        <p role="status">{{ copyStatus }}</p>
      </div>

      <template v-else>
        <div class="review-inputs">
          <span><FileText :size="15" />{{ localText ? '临时简历' : savedName }}</span>
          <ArrowRight :size="15" aria-hidden="true" />
          <span><Layers3 :size="15" />{{ pasting ? '粘贴的岗位原文' : '岗位技能标签' }}</span>
        </div>
        <template v-if="current">
          <div class="review-summary">
            <span
              >共 <b>{{ count }}</b> 项，<b>{{ applied }}</b> 项有实践描述</span
            >
            <button class="link" @click="view = 'list'" :disabled="!selected.length">
              <ClipboardList :size="15" />修改清单（{{ selected.length }}）
            </button>
          </div>
          <div class="review-layout">
            <div class="review-nav" role="group" aria-label="按技能核对">
              <button
                v-for="(f, i) in findings"
                ref="entry"
                :data-index="i"
                :key="i"
                :aria-pressed="i === active"
                @click="goTo(i)"
              >
                <b
                  >{{ describeNeed(f.need)
                  }}<CheckCheck v-if="retained.includes(i)" :size="15" aria-label="已加入清单"
                /></b>
                <span :class="f.status">{{ statusLabel[f.status] }}</span>
              </button>
            </div>
            <section class="review-item" aria-label="逐项对照">
              <div class="review-skill">
                <h3>{{ describeNeed(current.need) }}</h3>
                <span class="review-badge" :class="current.status">{{
                  statusLabel[current.status]
                }}</span>
              </div>
              <div class="review-evidence">
                <h4>岗位依据</h4>
                <p v-if="current.need.excerpt" class="review-quote">
                  <small>第 {{ current.need.sentence }} 句 · {{ needLabel[current.need.kind] }}</small
                  >{{ current.need.excerpt }}
                </p>
                <p v-else>
                  {{ current.need.sources.join('、') }}提到{{
                    ' ' + describeNeed(current.need)
                  }}。仅有标签，无法判断是否必需。
                </p>
                <p v-if="current.need.skills.length > 1" class="review-choice">
                  同组按任选一项对照，当前查看 {{ current.skill }}。
                </p>
                <a v-if="source" class="link" :href="source" rel="noopener noreferrer" target="_blank">
                  核对招聘原文<ArrowUpRight :size="13"
                /></a>
              </div>
              <div class="review-evidence">
                <h4>简历依据</h4>
                <p v-if="current.tag">已填技能标签 · {{ current.tag }}</p>
                <p v-for="e in current.evidence" :key="e.sentence + '-' + e.signal" class="review-quote">
                  <small
                    >{{ localText ? '本地简历' : '项目经历' }} · 第 {{ e.sentence }} 句 ·
                    {{ statusLabel[e.signal] }}</small
                  >{{ e.quote }}
                </p>
                <p v-if="!current.evidence.length">
                  {{
                    current.tag
                      ? '项目经历里还没有找到对应描述。'
                      : '当前简历中没有找到对应描述，实际掌握情况由你确认。'
                  }}
                </p>
              </div>
              <div class="review-tip">
                <h4><Lightbulb :size="17" />{{ tip.title }}</h4>
                <p>{{ tip.body }}</p>
                <button v-if="preview" class="link coach-entry" @click="view = 'exercise'">
                  <Sparkles :size="15" />{{ exercise ? '查看自测题' : 'AI 技能自测'
                  }}<ChevronRight :size="14" />
                </button>
              </div>
              <div class="review-actions">
                <button class="outline" :aria-pressed="listed" @click="toggle">
                  <Check v-if="listed" :size="16" /><ClipboardList v-else :size="16" />{{
                    listed ? '已加入清单' : '加入修改清单'
                  }}
                </button>
                <div class="row review-move">
                  <button
                    class="icon-btn"
                    aria-label="上一项"
                    :disabled="active === 0"
                    @click="goTo(active - 1)"
                  >
                    <ChevronLeft :size="18" />
                  </button>
                  <span>{{ active + 1 }} / {{ count }}</span>
                  <button
                    class="icon-btn"
                    aria-label="下一项"
                    :disabled="active + 1 === count"
                    @click="goTo(active + 1)"
                  >
                    <ChevronRight :size="18" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        </template>
        <div v-else class="review-empty">
          <FileText :size="30" />
          <h3>{{ pasting ? '原文中未识别到技能' : '这个岗位暂时没有技能标签' }}</h3>
          <p>可以粘贴更完整的岗位职责或任职要求，再核对简历中的相关经历。</p>
          <button class="primary" @click="view = 'materials'">粘贴岗位原文</button>
        </div>
        <p class="review-note">
          <ShieldCheck
            :size="15"
          />按技能词表和上下文在本机对照，请核对原句。临时材料不保存，建议不会改写简历或影响匹配分数。
        </p>
      </template>
    </div>
  </Modal>
</template>
