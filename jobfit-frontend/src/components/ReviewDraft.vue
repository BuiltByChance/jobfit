<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref } from 'vue'
import { ChevronLeft, Copy, Download, PencilLine, RotateCcw } from 'lucide-vue-next'
import { draftText, type ReviewSession } from '../review/analysis'
import { changes, restoreChange } from '../review/draft'
import { needsMasking } from '../review/privacy'
import { reviewGuard } from '../review/leave'
import '../styles/review-draft.css'

const props = defineProps<{ session: ReviewSession }>()
const emit = defineEmits<{ back: []; save: [ReviewSession]; edit: [number]; again: [] }>()
const draft = computed(() => draftText(props.session))
const guard = inject(reviewGuard, null)
const changed = computed(() => changes(props.session))
const sensitive = computed(() => needsMasking(draft.value))
const message = ref('')
const preview = ref<HTMLTextAreaElement>()
const downloading = ref(false)
let closed = false
onBeforeUnmount(() => {
  closed = true
})

function undo(number: number) {
  emit('save', restoreChange(props.session, number))
  message.value = '已恢复所选原句。'
}
async function copy() {
  if (sensitive.value) return
  const text = draft.value
  try {
    await navigator.clipboard.writeText(text)
    if (closed || text !== draft.value) return
    guard?.retained(props.session)
    message.value = '已复制脱敏草稿'
  } catch {
    preview.value?.select()
    message.value = '已选中草稿，请手动复制'
  }
}
async function download(type: 'docx' | 'txt') {
  if (sensitive.value || downloading.value) return
  downloading.value = true
  const text = draft.value
  try {
    const blob =
      type === 'txt'
        ? new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' })
        : new Blob([Uint8Array.from((await import('../review/word')).draftDocx(text))], {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          })
    if (closed || text !== draft.value) return
    const url = URL.createObjectURL(blob)
    try {
      const link = document.createElement('a')
      link.href = url
      link.download = 'JobFit-简历草稿.' + type
      link.click()
      guard?.retained(props.session)
      message.value = '已请求下载 ' + link.download + '。请在浏览器中确认保存。'
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    }
  } catch {
    message.value = '生成文件失败。可以先复制草稿，或改用另一种格式。'
  } finally {
    downloading.value = false
  }
}
</script>

<template>
  <div class="analysis-head">
    <div>
      <h3>我的脱敏草稿</h3>
      <p>文件只包含下面的文字，采用简洁排版。关闭前请留存，投递前再补回必要的个人信息。</p>
    </div>
    <button class="link" @click="emit('back')"><ChevronLeft :size="15" />返回分析结果</button>
  </div>
  <section v-if="changed.length" class="draft-history" aria-label="修改对比">
    <h4>
      修改对比 <span>{{ changed.length }} 处</span>
    </h4>
    <article v-for="change in changed" :key="change.ref.number">
      <div class="draft-row">
        <strong>第 {{ change.ids.join('、') }} 句{{ change.ids.length > 1 ? '合并' : '' }}</strong>
        <button class="link" @click="emit('edit', change.ref.number)">
          <PencilLine :size="14" />编辑
        </button>
        <button class="link" @click="undo(change.ref.number)"><RotateCcw :size="14" />还原</button>
      </div>
      <div class="draft-pair">
        <div>
          <small>修改前</small>
          <p>
            {{ change.prefix }}<del v-if="change.removed">{{ change.removed }}</del
            >{{ change.suffix }}
          </p>
        </div>
        <div>
          <small>修改后</small>
          <p>
            {{ change.prefix }}<ins v-if="change.added">{{ change.added }}</ins
            >{{ change.suffix }}
          </p>
        </div>
      </div>
    </article>
  </section>
  <div class="draft-body">
    <h4>草稿全文</h4>
    <textarea
      class="analysis-draft"
      readonly
      aria-label="脱敏简历草稿"
      :value="draft"
      ref="preview"
      spellcheck="false"
    />
  </div>
  <p v-if="sensitive" class="invalid" role="alert">
    草稿中可能包含个人信息，请先编辑对应句子或还原改动。
  </p>
  <div class="draft-toolbar">
    <button class="outline" :disabled="sensitive" @click="copy"><Copy :size="15" />复制草稿</button>
    <button class="outline" :disabled="sensitive || downloading" @click="download('txt')">
      <Download :size="15" />下载 TXT
    </button>
    <button class="primary" :disabled="sensitive || downloading" @click="download('docx')">
      <Download :size="15" />下载 Word
    </button>
  </div>
  <p v-if="message" role="status" class="analysis-foot">{{ message }}</p>
  <div v-if="changed.length" class="draft-again">
    <span>可用这份修改稿核对同一个岗位。下一步先预览，确认后才会再次调用千问。</span>
    <button class="outline" :disabled="sensitive || downloading" @click="emit('again')">
      用修改稿再核对
    </button>
  </div>
</template>
