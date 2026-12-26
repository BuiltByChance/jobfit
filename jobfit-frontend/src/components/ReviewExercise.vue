<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { BookOpenCheck, Check, ChevronLeft, ClipboardPlus, ShieldCheck, Sparkles } from 'lucide-vue-next'
import { api, messageOf } from '../api'
import { user } from '../state'
import type { Finding } from '../review/evidence'
import { needLabel } from '../review/advice'
import {
  clueLabel,
  matchesPreview,
  practicePlan,
  requestFor,
  topics,
  type Access,
  type Preview,
  type Practice,
} from '../review/coach'

const props = defineProps<{
  finding: Finding
  preview: Preview
  existing?: Practice
  included: boolean
}>()
const emit = defineEmits<{
  back: []
  generated: [practice: Practice, preview: Preview]
  pin: []
}>()
const draft = ref<Preview>({ ...props.preview, clues: props.preview.clues.map((c) => ({ ...c })) })
const access = ref<Access>()
const loading = ref(false)
const sending = ref(false)
const error = ref('')
const controller = new AbortController()
const result = computed(() => props.existing?.advice)
const source = computed(() =>
  result.value?.evidence
    .map((id) => {
      const clue = draft.value.clues[Number(id.slice(1)) - 1]
      return (
        id +
        ' · ' +
        (clue.sentence ? '简历第 ' + clue.sentence + ' 句' : '技能标签') +
        ' · ' +
        clueLabel[clue.signal]
      )
    })
    .join('、'),
)
async function checkAccess() {
  if (!user.value || props.existing) return
  loading.value = true
  try {
    access.value = await api<Access>('/review/options', 'GET', undefined, controller.signal)
  } catch (e) {
    access.value = undefined
    if (!controller.signal.aborted) error.value = messageOf(e)
  } finally {
    loading.value = false
  }
}
onMounted(checkAccess)
onBeforeUnmount(() => controller.abort())

async function generate() {
  const current = access.value
  if (
    !user.value ||
    !current?.available ||
    current.remaining <= 0 ||
    loading.value ||
    sending.value ||
    props.existing
  )
    return
  const preview = draft.value
  sending.value = true
  error.value = ''
  try {
    const data = await api<Practice>('/review/question', 'POST', requestFor(preview), controller.signal)
    if (controller.signal.aborted) return
    if (!matchesPreview(data, preview, props.finding, current)) {
      error.value = '回复与当前线索不一致，已保留本地建议。'
    } else {
      emit('generated', data, preview)
      return
    }
  } catch (e) {
    if (controller.signal.aborted) return
    error.value = messageOf(e)
  } finally {
    sending.value = false
  }
  await checkAccess()
}
</script>
<template>
  <section class="coach" aria-label="AI 自测">
    <template v-if="result && existing">
      <div class="coach-heading">
        <span><Sparkles :size="17" /> {{ draft.skill }} · {{ result.focus }}</span>
        <span class="coach-meta">AI 生成的模拟练习</span>
      </div>
      <div class="coach-scene">
        <h4>模拟场景</h4>
        <p>{{ result.scene }}</p>
        <h3>{{ result.question }}</h3>
        <div class="coach-check">
          <BookOpenCheck :size="17" />
          <p>{{ result.check }}</p>
        </div>
      </div>
      <div class="coach-next">
        <h4>如何用于修改简历</h4>
        <p>{{ practicePlan(finding.status) }}</p>
      </div>
      <details class="coach-details">
        <summary>查看线索和参考资料</summary>
        <p>岗位技能 · {{ draft.skill }}（{{ needLabel[draft.kind] }}）</p>
        <p>{{ source || '简历未找到对应线索，本题供练习使用。' }}</p>
        <p>JobFit 指导卡 · {{ result.title }} / {{ result.focus }}</p>
        <p>{{ result.exercise }}</p>
        <p class="coach-meta">百炼 · {{ existing.model }} · {{ existing.version }}</p>
      </details>
    </template>
    <template v-else>
      <div class="coach-heading">
        <span><Sparkles :size="17" />生成一题技能自测</span>
        <span class="coach-meta">{{ sending ? '正在生成' : '发送前预览' }}</span>
      </div>
      <p class="coach-intro">
        用一个模拟场景核对实际操作，看看还需要哪些证据。请先检查将发给千问的内容。
      </p>
      <div class="coach-preview">
        <div class="coach-context">
          <span>岗位技能</span><strong>{{ draft.skill }}</strong
          ><span>{{ needLabel[draft.kind] }}</span>
        </div>
        <div v-for="(clue, i) in draft.clues" :key="clue.signal" class="coach-clue">
          <div>
            <strong>E{{ i + 1 }} · {{ clueLabel[clue.signal] }}</strong>
            <small v-if="clue.sentence">对应简历第 {{ clue.sentence }} 句</small>
          </div>
          <label v-if="clue.signal !== 'tag'"
            >话题
            <select
              :aria-label="'线索 E' + (i + 1) + ' 的话题'"
              v-model="clue.topic"
              :disabled="sending"
            >
              <option v-for="topic in topics" :key="topic">{{ topic }}</option>
            </select>
          </label>
          <span v-else>未细分</span>
        </div>
        <p v-if="!draft.clues.length">未找到对应经历，本次只提供岗位技能和要求类型。</p>
      </div>
      <div class="coach-safety">
        <ShieldCheck :size="17" />
        <p>
          千问只收到上方技能、要求类型、线索编号、类别、话题及配套指导卡。简历和岗位原文、句子位置、姓名及账号信息均不发送给模型。
        </p>
      </div>
      <div class="coach-meta" role="status">
        <span v-if="!user">当前为本地预览。登录已开通 AI 自测的账号后才可以发送。</span>
        <span v-else-if="loading">正在检查可用额度…</span>
        <span v-else-if="access?.available">
          阿里云百炼 · {{ access.model }} · {{ access.version }} <br />{{
            sending
              ? '正在等待回复，请勿重复提交。关闭页面不会撤回已发出的请求。'
              : access.remaining
                ? '今日还可用 ' + access.remaining + ' 次。确认后使用站点的 1 次额度，失败不自动重试。'
                : '今日 AI 自测额度已用完。本地对照仍可用。'
          }}
        </span>
        <span v-else-if="access">当前账号未开通 AI 自测。你仍可在本机逐项对照和整理清单。</span>
      </div>
      <p v-if="error" role="alert" class="coach-error">{{ error }}</p>
    </template>
    <footer class="coach-actions">
      <button class="link" @click="emit('back')" :disabled="sending">
        <ChevronLeft :size="15" />返回对照
      </button>
      <button v-if="existing" class="outline" :aria-pressed="included" @click="emit('pin')">
        <Check v-if="included" :size="16" /><ClipboardPlus v-else :size="16" />{{
          included ? '已加入清单' : '将自测题加入清单'
        }}
      </button>
      <button
        v-else-if="user && access?.available && access.remaining > 0"
        class="primary"
        :disabled="sending || loading"
        @click="generate"
      >
        <Sparkles :size="16" />{{ sending ? '正在生成…' : '确认发送并生成' }}
      </button>
      <button v-else-if="error && !access" class="outline" @click="checkAccess" :disabled="loading">
        重新检查额度
      </button>
    </footer>
  </section>
</template>
<style scoped>
.coach {
  display: grid;
  gap: 15px;
  margin-top: 16px;
  font-size: 14px;
  line-height: 1.65;
  color: var(--body);
}
.coach-heading,
.coach-heading span,
.coach-actions,
.coach-clue,
.coach-clue label,
.coach-context,
.coach-safety,
.coach-check {
  display: flex;
  align-items: center;
  gap: 8px;
}
.coach-heading,
.coach-clue,
.coach-actions {
  justify-content: space-between;
  flex-wrap: wrap;
}
.coach-heading {
  border-top: 1px solid var(--line);
  padding-top: 15px;
}
.coach-heading span:first-child {
  font-size: 16px;
  font-weight: 650;
  color: var(--ink);
}
.coach-heading svg,
.coach-check svg {
  color: #335fe1;
}
.coach-preview,
.coach-scene {
  background: #f6f8ff;
  border: 1px solid #e0e7fb;
  border-radius: 12px;
  padding: 16px 18px;
}
.coach-context {
  flex-wrap: wrap;
}
.coach-context strong,
.coach-clue strong {
  color: var(--ink);
}
.coach-clue,
.coach-preview > p {
  border-top: 1px solid #dfe6f5;
  padding-top: 12px;
  margin-top: 12px;
}
.coach-clue small,
.coach-context span,
.coach-meta,
.coach-details {
  font-size: 13px;
  color: var(--muted);
}
.coach-clue small {
  display: block;
}
.coach-clue select {
  height: 35px;
  padding: 0 10px;
  min-width: 112px;
  background: white;
  border: 1px solid #cdd6ee;
  border-radius: 7px;
}
.coach-safety,
.coach-check {
  align-items: flex-start;
  font-size: 13px;
}
.coach-safety {
  color: #20604f;
}
.coach-safety svg,
.coach-check svg {
  margin-top: 2px;
  flex: none;
}
.coach-scene h3 {
  line-height: 1.6;
  font-size: 17px;
  margin: 12px 0;
  color: var(--ink);
}
.coach-check {
  background: white;
  padding: 10px 12px;
  border-radius: 8px;
  color: #304b78;
}
.coach h4 {
  color: var(--ink);
  font-size: 14px;
}
.coach-details summary {
  cursor: pointer;
  color: #3355ad;
}
.coach-details p {
  margin-top: 4px;
}
.coach-error {
  color: #99351a;
}
.coach-actions {
  border-top: 1px solid var(--line);
  padding-top: 15px;
}
@media (max-width: 550px) {
  .coach-actions button:not(.link) {
    width: 100%;
    justify-content: center;
  }
  .coach-actions .link {
    order: 2;
  }
  .coach-preview,
  .coach-scene {
    padding: 13px;
  }
  .coach {
    gap: 12px;
  }
}
</style>
