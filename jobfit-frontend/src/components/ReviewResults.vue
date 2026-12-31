<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ChevronDown, ChevronLeft, FilePenLine, Lightbulb, RotateCcw } from 'lucide-vue-next'
import ReviewDraft from './ReviewDraft.vue'
import ReviewComparison from './ReviewComparison.vue'
import ReviewLines from './ReviewLines.vue'
import { restoreChange, saveChange } from '../review/draft'
import { reviewGuard } from '../review/leave'
import { unlistedSkills } from '../review/unlisted'
import { options } from '../state'
import { needsMasking, maskForAnalysis } from '../review/privacy'
import {
  MAX_CV,
  draftText,
  extract,
  findingLabels,
  reviewLimit,
  versionLabel,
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
const otherParts = computed(() => {
  const row = report.value.advice.items.find((item) => item.point === alternative.value)
  if (!row) return []
  const cited = new Set(row.evidence.map((part) => part.number))
  return parts.value.filter((part) => !cited.has(part.number))
})
const unlisted = computed(() =>
  unlistedSkills(props.session.sent, report.value.advice.items, options.value?.skillDictionary),
)
const localLabel = ref('')
const localSkill = computed(() => unlisted.value.find((s) => s.label === localLabel.value))
const allLines = ref(false)
const query = ref('')
const picked = ref<number>()
const localPanel = ref<HTMLElement>()
function toggleLines(point?: string) {
  query.value = ''
  allLines.value = !point && !allLines.value
  alternative.value = point === alternative.value ? undefined : point
}
function chooseLocal(label: string) {
  if (allLines.value) toggleLines()
  localLabel.value = label
}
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

function edit(row: AnalysisItem | undefined, lines: Reference[], manual = false) {
  picked.value = manual ? lines[0].number : undefined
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
    const button = picked.value
      ? root.value?.querySelector<HTMLElement>('[data-picked-line="' + picked.value + '"]')
      : undefined
    const focus = selected.value
      ? card.value.find((c) => c.dataset.target === selected.value?.point)
      : origin.value === 'results' && localSkill.value
        ? localPanel.value
        : undefined
    const destination = button ?? focus
    if (destination) {
      destination.focus({ preventScroll: true })
      destination.scrollIntoView?.({ block: 'nearest' })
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
      <section
        v-if="unlisted.length"
        class="unlisted"
        aria-label="摘要中未单列的技能"
        ref="localPanel"
        tabindex="-1"
      >
        <button
          class="unlisted-toggle"
          :aria-expanded="!!localSkill"
          @click="chooseLocal(localSkill ? '' : unlisted[0].label)"
        >
          <span>
            <strong>AI 未单列的技能（{{ unlisted.length }}）</strong>
            {{
              unlisted
                .slice(0, 3)
                .map((s) => s.label)
                .join('、')
            }}{{ unlisted.length > 3 ? '…' : '' }}
          </span>
          <span>{{ localSkill ? '收起' : '本机核对' }}<ChevronDown :size="16" /></span>
        </button>
        <div v-if="localSkill" class="unlisted-content">
          <p>
            千问每次最多列
            {{ reviewLimit(report.version) }}
            项。这里用本机词表查找已发送副本中的原句，不判断熟练程度，也不再次发送。
          </p>
          <div v-if="unlisted.length > 1" class="unlisted-labels" role="group" aria-label="选择技能">
            <button
              v-for="skill in unlisted"
              :key="skill.label"
              :aria-pressed="skill.label === localLabel"
              @click="chooseLocal(skill.label)"
            >
              {{ skill.label }}
            </button>
          </div>
          <p>
            <b>{{ localSkill.label }}</b> · 岗位摘要第 {{ localSkill.sources.join('、') }} 句
          </p>
          <p v-if="!localSkill.mentions.length">
            词表没在简历中找到这个名称或已收录的别名。你可以查看其他说法。
          </p>
          <ReviewLines
            :session="session"
            :lines="allLines ? parts : localSkill.mentions"
            :label="localSkill.label"
            :query="allLines ? query : undefined"
            @update:query="query = $event"
            @edit="edit(undefined, [$event], allLines)"
          />
          <button
            v-if="localSkill.mentions.length < parts.length"
            class="link"
            :aria-expanded="allLines"
            @click="toggleLines()"
          >
            {{ allLines ? '收起全部原句' : '查看全部简历原句' }}
          </button>
        </div>
      </section>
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
          <ReviewLines :session="session" :lines="row.evidence" @edit="edit(row, [$event])" />
          <div class="result-tip">
            <Lightbulb :size="16" />
            <p>{{ row.tip }}</p>
          </div>
          <div v-if="mayJoin(row) || parts.length > row.evidence.length" class="other-lines">
            <button v-if="mayJoin(row)" class="link result-join" @click="edit(row, row.evidence)">
              合在一起修改
            </button>
            <button
              v-if="parts.length > row.evidence.length"
              class="link"
              :aria-expanded="alternative === row.point"
              @click="toggleLines(row.point)"
            >
              {{
                alternative === row.point
                  ? '收起简历原句'
                  : row.evidence.length
                    ? '另选经历修改'
                    : '从简历里另选一句修改'
              }}
            </button>
            <template v-if="alternative === row.point">
              <p class="analysis-foot">
                {{ row.evidence.length ? '本机查找其他原句' : '本机查找简历原句' }}，多词用空格分隔。
              </p>
              <ReviewLines
                v-model:query="query"
                :session="session"
                :lines="otherParts"
                @edit="edit(row, [$event], true)"
              />
            </template>
          </div>
        </section>
      </div>
      <p class="analysis-foot">
        <span :title="report.model + ' · ' + (report.digest ?? report.version)"
          >{{ versionLabel(report) }}。</span
        >
        千问按发送时的副本分析，最多列 {{ reviewLimit(report.version) }}
        项。没有列出的要求仍需核对。修改草稿不会再次调用模型或改变匹配分数。关闭前请复制或下载草稿。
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
          <p v-else-if="origin === 'results' && localSkill">本机核对 · {{ localSkill.label }}</p>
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
      <p v-if="picked && selected?.evidence.length" class="analysis-notice">
        这是你另选的经历。请按实际分工改写，原分析的引用保持不变。
      </p>
      <div v-else-if="selected" class="result-tip">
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
