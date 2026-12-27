<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ChevronLeft, FilePenLine, Lightbulb, PencilLine, RotateCcw } from 'lucide-vue-next'
import ReviewDraft from './ReviewDraft.vue'
import ReviewComparison from './ReviewComparison.vue'
import { restoreChange, saveChange } from '../review/draft'
import { reviewGuard } from '../review/leave'
import { needsMasking, maskForAnalysis } from '../review/privacy'
import {
  MAX_CV,
  draftText,
  extract,
  findingLabels,
  sections,
  type AnalysisItem,
  type Reference,
  type ReviewSession,
} from '../review/analysis'

const props = defineProps<{ session: ReviewSession; standalone?: boolean }>()
const emit = defineEmits<{ back: []; again: []; save: [ReviewSession] }>()
const alternative = ref<string>()
const mode = ref<'results' | 'edit' | 'draft'>('results')
const selected = ref<AnalysisItem>()
const refs = ref<Reference[]>([])
const first = computed(() => refs.value[0])
const merging = computed(() => refs.value.length > 1)
const replacement = ref('')
const changed = computed(() => Object.keys(props.session.edits).length)
const report = computed(() => props.session.report)
const parts = computed(() => sections(props.session.sent.resume))
const origin = ref<'results' | 'draft'>('results')
const sensitive = computed(() => needsMasking(replacement.value))
const tooLong = computed(
  () =>
    replacement.value.length > MAX_CV ||
    draftText(saveChange(props.session, refs.value, replacement.value)).length > MAX_CV,
)
const editBox = ref<HTMLTextAreaElement>()
const card = ref<HTMLElement[]>([])
const root = ref<HTMLDivElement>()

const source = (part: Reference) => extract(props.session.sent.resume, part)
const latest = (part: Reference) => props.session.edits[part.number] ?? source(part)
const guard = inject(reviewGuard, null)
const typed = computed(
  () => mode.value === 'edit' && replacement.value !== refs.value.map(latest).join(''),
)
watch(
  typed,
  (value) => {
    if (guard) guard.typing.value = value
  },
  { flush: 'sync' },
)
onBeforeUnmount(() => {
  if (guard) guard.typing.value = false
})
function cancelEdit() {
  if (typed.value && !window.confirm('这次输入还没保存到草稿。确定放弃本次编辑吗？')) return
  mode.value = origin.value
}
const dirty = (part: Reference) => props.session.edits[part.number] !== undefined
const mayJoin = (row: AnalysisItem) =>
  row.action === 'join' && row.evidence.length >= 2 && row.evidence.every((part) => !dirty(part))

function edit(row: AnalysisItem | undefined, lines: Reference[]) {
  origin.value = mode.value === 'draft' ? 'draft' : 'results'
  selected.value = row
  const group = props.session.merged?.find((ids) => ids.includes(lines[0].number))
  refs.value = group ? group.map((n) => parts.value[n - 1]) : lines
  replacement.value = refs.value.map(latest).join('')
  mode.value = 'edit'
}
function save() {
  if (!first.value || !replacement.value.trim() || sensitive.value || tooLong.value) return
  emit('save', saveChange(props.session, refs.value, replacement.value))
  mode.value = origin.value
}
function undo() {
  emit('save', restoreChange(props.session, refs.value[0].number))
  mode.value = origin.value
}
watch(mode, async (current, previous) => {
  await nextTick()
  if (current === 'results' && previous === 'edit') {
    const focus = card.value.find((c) => c.dataset.target === selected.value?.point)
    if (focus) {
      focus.focus({ preventScroll: true })
      focus.scrollIntoView?.({ block: 'nearest' })
      return
    }
  }
  root.value?.closest('dialog')?.scrollTo?.({ top: 0 })
  if (props.standalone) root.value?.scrollIntoView?.({ block: 'start' })
  if (current === 'edit') editBox.value?.focus({ preventScroll: true })
  else root.value?.focus({ preventScroll: true })
})
</script>

<template>
  <div class="analysis-results" ref="root" tabindex="-1">
    <template v-if="mode === 'results'">
      <div class="analysis-head">
        <div>
          <h3>优先核对这 {{ report.advice.items.length }} 项</h3>
          <p>
            {{
              session.sent.source === 'summary'
                ? '依据岗位摘要，不能判断哪些技能必需。'
                : '依据你确认的岗位原文。'
            }}点选简历原句即可修改。
          </p>
        </div>
        <button class="outline" @click="mode = 'draft'">
          <FilePenLine :size="16" />查看草稿{{ changed ? '（已修改）' : '' }}
        </button>
      </div>
      <ReviewComparison v-if="session.comparison" :comparison="session.comparison" />
      <p v-if="report.advice.omitted" class="analysis-notice">
        另有 {{ report.advice.omitted }} 项未能核对或重复，已略去。
      </p>
      <div class="result-cards">
        <section
          v-for="row in report.advice.items"
          :key="row.point"
          :data-target="row.point"
          class="result-card"
          ref="card"
          tabindex="-1"
        >
          <div class="result-top">
            <h4>{{ row.point }}</h4>
            <span :class="['result-label', row.status]">{{ findingLabels[row.status] }}</span>
          </div>
          <p v-if="row.point !== extract(session.sent.posting, row.target)" class="result-source">
            岗位第 {{ row.target.number }} 句 · {{ extract(session.sent.posting, row.target) }}
          </p>
          <p class="result-source" v-if="row.localEvidence">以下原句由技能词表补充定位。</p>
          <div class="result-lines" v-if="row.evidence.length">
            <button
              v-for="part in row.evidence"
              :key="part.number"
              @click="edit(row, [part])"
              :aria-label="'修改简历第 ' + part.number + ' 句'"
            >
              <span>第 {{ part.number }} 句</span>
              <span
                >{{ source(part)
                }}<small v-if="dirty(part)">{{
                  latest(part) ? '草稿中已修改' : '草稿中已合并'
                }}</small></span
              >
              <PencilLine :size="15" />
            </button>
          </div>
          <div class="result-tip">
            <Lightbulb :size="16" />
            <p>{{ row.tip }}</p>
          </div>
          <button v-if="mayJoin(row)" class="link result-join" @click="edit(row, row.evidence)">
            合在一起修改
          </button>
          <div v-if="!row.evidence.length" class="other-lines">
            <button
              class="link"
              :aria-expanded="alternative === row.point"
              @click="alternative = alternative === row.point ? undefined : row.point"
            >
              {{ alternative === row.point ? '收起简历原句' : '从简历里另选一句修改' }}
            </button>
            <div v-if="alternative === row.point" class="result-lines">
              <button v-for="part in parts" :key="part.number" @click="edit(row, [part])">
                <span>第 {{ part.number }} 句</span><span>{{ source(part) }}</span
                ><PencilLine :size="15" />
              </button>
            </div>
          </div>
        </section>
      </div>
      <p class="analysis-foot">
        千问按发送时的副本分析。修改草稿不会再次调用模型或改变匹配分数。关闭前请复制或下载草稿。
      </p>
      <div class="analysis-buttons">
        <button v-if="!standalone" class="link" @click="emit('back')">
          <ChevronLeft :size="15" />返回对照
        </button>
        <button class="link" @click="emit('again')">
          {{ changed ? '用修改稿再核对' : '调整发送材料' }}
        </button>
      </div>
    </template>

    <template v-else-if="mode === 'edit' && first">
      <div class="analysis-head">
        <div>
          <h3>{{ merging ? '合并修改经历' : '修改这段经历' }}</h3>
          <p v-if="selected">{{ selected.point }}</p>
        </div>
        <button class="link" @click="cancelEdit">
          <ChevronLeft :size="15" />{{ origin === 'draft' ? '返回草稿' : '返回分析结果' }}
        </button>
      </div>
      <div class="edit-original">
        <p v-for="part in refs" :key="part.number">
          <small>原句 {{ part.number }}</small
          >{{ source(part) }}
        </p>
      </div>
      <div v-if="selected" class="result-tip">
        <Lightbulb :size="16" />
        <p>{{ selected.tip }}</p>
      </div>
      <div class="analysis-field">
        <label for="edit-evidence">我的改写</label>
        <textarea
          id="edit-evidence"
          v-model="replacement"
          ref="editBox"
          spellcheck="false"
          autocomplete="off"
        />
      </div>
      <p v-if="merging" class="analysis-notice">
        请先核对是否属于同一个项目。保存后，所选原句将合并到草稿第
        {{ first.number }} 句的位置，其他内容保留。
      </p>
      <p v-if="sensitive" class="invalid" role="alert">
        请先去掉联系方式等敏感内容。<button
          class="link"
          @click="replacement = maskForAnalysis(replacement)"
        >
          遮盖敏感信息
        </button>
      </p>
      <p v-if="tooLong" class="invalid" role="alert">
        修改后的简历超过 {{ MAX_CV }} 字，请精简后再保存。
      </p>
      <p class="analysis-foot">这里只改本地草稿，不自动发送，也不会覆盖已保存的简历。</p>
      <div class="analysis-buttons">
        <button v-if="dirty(first)" class="link" @click="undo">
          <RotateCcw :size="15" />{{ merging ? '撤销合并' : '恢复这一句' }}
        </button>
        <button v-else class="link" @click="cancelEdit">取消</button>
        <button
          class="primary"
          @click="save"
          :disabled="
            sensitive ||
            tooLong ||
            !replacement.trim() ||
            (!merging && replacement.trim() === latest(first))
          "
        >
          <Check :size="16" />{{ merging ? '确认合并到草稿' : '保存到草稿' }}
        </button>
      </div>
    </template>
    <ReviewDraft
      v-else
      :session="session"
      @back="mode = 'results'"
      @save="emit('save', $event)"
      @edit="edit(undefined, [parts[$event - 1]])"
      @again="emit('again')"
    />
  </div>
</template>
