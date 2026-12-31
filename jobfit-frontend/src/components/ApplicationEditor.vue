<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue'
import {
  checkProgressDates,
  applicationPayload,
  beijingToday,
  editor,
  stageNames,
  received,
  refreshRecords,
  type Application,
  type Editor,
  type Progress,
} from '../tracking'
import { ApiError, api, messageOf } from '../api'
import { notify, options, recoverSession, resumes, user } from '../state'
import { Check, CalendarCheck2, ExternalLink } from 'lucide-vue-next'
import { originalLink } from '../lab'
import Modal from './Modal.vue'

const props = defineProps<{ context: Editor }>()
const { target, existing } = props.context
const source = target.sourceUrl ? originalLink(target.sourceUrl) : undefined
const progress = reactive<Progress>({
  stage: existing?.stage ?? 'PLANNED',
  appliedOn: existing?.appliedOn ?? null,
  followUp: existing?.followUp ?? null,
  resumeTitle: existing?.resumeTitle ?? '',
  note: existing?.note ?? '',
})
const busy = ref(false)
const message = ref('')
const blocked = ref<'missing' | 'conflict'>()
const snapshot = ref(false)
const form = ref<HTMLFormElement>()
const notice = ref<HTMLElement>()
const today = beijingToday()
const draft = computed<Progress>(() => ({
  stage: progress.stage,
  resumeTitle: progress.resumeTitle.trim(),
  note: progress.note.trim(),
  appliedOn: progress.stage === 'PLANNED' ? null : progress.appliedOn || null,
  followUp: progress.stage === 'CLOSED' ? null : progress.followUp || null,
}))
function close() {
  if (busy.value) return
  if (snapshot.value && !window.confirm('这条投递进度尚未保存。确定放弃本次填写的内容吗？')) return
  editor.value = undefined
}
async function save(asSummary: boolean) {
  // A second submit (including Enter) must never silently change the data being sent.
  if (busy.value || blocked.value || asSummary !== snapshot.value) return
  if (asSummary && !form.value?.reportValidity()) return
  message.value = checkProgressDates(draft.value, today)
  if (message.value) return
  const id = user.value?.id
  if (!id) return
  busy.value = true
  try {
    const entry = await api<Application>(
      existing ? '/applications/' + existing.id : '/applications',
      existing ? 'PUT' : 'POST',
      applicationPayload(asSummary ? { ...target, postingId: null } : target, draft.value, existing),
    )
    if (!id || id !== user.value?.id) return
    received(entry)
    editor.value = undefined
    notify(existing ? '投递进度已更新' : '已加入「投递记录」')
  } catch (e) {
    if (!id || id !== user.value?.id) return
    if (e instanceof ApiError && [401, 403].includes(e.status)) {
      editor.value = undefined
      await recoverSession(e)
      return
    }
    if (
      e instanceof ApiError &&
      e.status === 404 &&
      !existing &&
      !asSummary &&
      target.sourceType === 'PUBLIC' &&
      target.postingId !== null &&
      target.postingId >= 2 ** 52 &&
      source
    ) {
      snapshot.value = true
      void nextTick(() => notice.value?.focus())
      return
    }
    message.value = messageOf(e)
    if (e instanceof ApiError && [404, 409].includes(e.status)) {
      blocked.value = e.status === 409 ? 'conflict' : 'missing'
      try {
        await refreshRecords()
      } catch {
        message.value += ' 请返回投递记录刷新。'
      }
    }
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <Modal wide :title="existing ? '更新投递记录' : '添加投递记录'" @close="close">
    <form ref="form" class="stack track-form" @submit.prevent="save(false)">
      <div class="track-summary">
        <strong>{{ target.title }}</strong>
        <p>
          {{ target.company }} · {{ target.city || '城市未注明' }} · {{ target.jobType }}
          <span v-if="target.sourceType === 'SAMPLE'"> · 虚构示例</span>
        </p>
        <p v-if="target.deadline" class="row">
          <CalendarCheck2 :size="14" />标注截止 {{ target.deadline }}
        </p>
        <a v-if="source" :href="source" class="link" target="_blank" rel="noopener noreferrer">
          查看招聘原文<ExternalLink :size="14" />
        </a>
      </div>
      <p class="hint">
        仅供自己记录，不会替你投递或联系招聘方。<span v-if="!existing && target.sourceType === 'INDEX'"
          >确认保存后，岗位名称、公司、城市、类型、截止日和原文链接将写入当前账号。</span
        >
      </p>
      <div class="form-grid">
        <label
          >当前进度
          <select v-model="progress.stage" data-autofocus>
            <option v-for="(name, stage) in stageNames" :key="stage" :value="stage">{{ name }}</option>
          </select>
        </label>
        <label
          >简历版本名称（选填）
          <input
            list="version-options"
            maxlength="60"
            v-model="progress.resumeTitle"
            placeholder="只记录版本名称"
          />
        </label>
        <datalist id="version-options">
          <option v-for="r in resumes" :key="r.id" :value="r.title" />
          <option v-if="options?.sample" :value="'示例 · ' + options.sample.title" />
        </datalist>
        <label
          >投递日期（选填）
          <input
            type="date"
            aria-label="投递日期"
            :value="draft.appliedOn ?? ''"
            :max="today"
            min="1000-01-01"
            @input="progress.appliedOn = ($event.target as HTMLInputElement).value"
            :disabled="progress.stage === 'PLANNED'"
          />
        </label>
        <label
          >下次跟进（选填）
          <input
            type="date"
            aria-label="下次跟进"
            :value="draft.followUp ?? ''"
            :min="draft.appliedOn || '1000-01-01'"
            max="9999-12-31"
            @input="progress.followUp = ($event.target as HTMLInputElement).value"
            :disabled="progress.stage === 'CLOSED'"
          />
        </label>
      </div>
      <p v-if="progress.stage === 'PLANNED' && progress.appliedOn" class="hint">
        保存为待投递后将清除原投递日期。
      </p>
      <p v-if="progress.stage === 'CLOSED' && progress.followUp" class="hint">
        结束后将清除下次跟进日期。
      </p>
      <label
        >跟进备注（选填）
        <textarea
          v-model="progress.note"
          rows="3"
          placeholder="如：周五前准备项目演示，复习接口测试。"
          maxlength="1000"
        />
      </label>
      <div
        v-if="snapshot && !blocked"
        ref="notice"
        id="snapshot-notice"
        class="snapshot-notice"
        tabindex="-1"
        role="alert"
      >
        <strong>岗位已移出当前岗位库，进度尚未保存。</strong>
        <p>可以保留上方的岗位摘要、原文链接和你填写的进度。招聘状态请以原文为准。</p>
      </div>
      <p v-if="message" class="error" role="alert">{{ message }}</p>
      <p v-if="blocked === 'conflict'" class="hint">
        为保留另一页面的修改，本次内容未写入。可先复制备注，关闭后查看最新记录。
      </p>
      <p v-else-if="blocked" class="hint">本次内容未写入。请先复制需要保留的备注。</p>
      <div class="form-actions">
        <button type="button" class="plain" :disabled="busy" @click="close">
          {{ blocked ? '关闭' : '取消' }}
        </button>
        <button
          v-if="snapshot && !blocked"
          class="primary"
          type="button"
          aria-describedby="snapshot-notice"
          :disabled="busy"
          @click="save(true)"
        >
          {{ busy ? '保存中…' : '确认保存摘要' }}
        </button>
        <button v-else-if="!blocked" class="primary" :disabled="busy">
          <Check :size="16" />{{ busy ? '保存中…' : '保存记录' }}
        </button>
      </div>
    </form>
  </Modal>
</template>
<style scoped>
.snapshot-notice {
  border-left: 3px solid #c57d18;
  padding: 10px 12px;
  background: #fff8ec;
  color: #77460e;
  font-size: 14px;
  line-height: 1.65;
}
.track-summary {
  background: #f3f7ff;
  border: 1px solid #e0e9fd;
  border-radius: 11px;
  padding: 12px 16px;
}
.track-summary strong {
  font-size: 16px;
}
.track-summary p {
  margin-top: 5px;
  font-size: 13px;
  color: var(--body);
}
.track-form input:disabled {
  color: var(--muted);
  background: #f5f7fb;
}
</style>
