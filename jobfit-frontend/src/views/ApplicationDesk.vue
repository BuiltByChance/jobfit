<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import {
  ArrowRight,
  CalendarDays,
  ClipboardList,
  ExternalLink,
  FileText,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-vue-next'
import { ApiError, api, messageOf } from '../api'
import { user, dialog, notify, options, recoverSession } from '../state'
import Modal from '../components/Modal.vue'
import { originalLink } from '../lab'
import {
  applications,
  refreshRecords,
  stageNames,
  editor,
  beijingToday,
  nextAction,
  removed,
  type Application,
  type Stage,
} from '../tracking'

const keyword = ref('')
const stage = ref<Stage | ''>('')
const dueOnly = ref(false)
const pending = ref(false)
const error = ref('')
const removeMessage = ref('')
const removing = ref<Application>()
const deleting = ref(false)
const today = ref(beijingToday())
let timer: ReturnType<typeof setInterval>
let generation = 0

const entries = computed(() =>
  applications.value.map((record) => ({
    record,
    action: nextAction(record),
    url: record.sourceUrl ? originalLink(record.sourceUrl) : undefined,
  })),
)
const dueCount = computed(
  () => entries.value.filter((e) => e.action && e.action.date <= today.value).length,
)
const activeCount = computed(() => entries.value.filter((e) => e.record.stage !== 'CLOSED').length)
const list = computed(() => {
  const q = keyword.value.trim().normalize('NFKC').toLowerCase()
  return entries.value
    .filter(
      ({ record: r, action }) =>
        (!stage.value || r.stage === stage.value) &&
        (!dueOnly.value || (action && action.date <= today.value)) &&
        (!q ||
          [r.title, r.company, r.city, r.resumeTitle, r.note].some((text) =>
            text.normalize('NFKC').toLowerCase().includes(q),
          )),
    )
    .sort((a, b) => (a.action?.date ?? 'z').localeCompare(b.action?.date ?? 'z'))
})
function clear() {
  stage.value = ''
  dueOnly.value = false
  keyword.value = ''
}
function pickDue() {
  dueOnly.value = !dueOnly.value
  stage.value = ''
  keyword.value = ''
}
async function load() {
  const n = ++generation
  if (!user.value) {
    pending.value = false
    return
  }
  pending.value = true
  error.value = ''
  try {
    await refreshRecords()
  } catch (e) {
    if (n !== generation) return
    error.value = messageOf(e)
    if (e instanceof ApiError && [401, 403].includes(e.status)) await recoverSession(e)
  } finally {
    if (n === generation) pending.value = false
  }
}
function askRemove(record: Application) {
  removeMessage.value = ''
  removing.value = record
}
async function remove() {
  const target = removing.value,
    id = user.value?.id
  if (!target || deleting.value || !id) return
  deleting.value = true
  removeMessage.value = ''
  try {
    await api('/applications/' + target.id + '?revision=' + target.revision, 'DELETE')
    if (user.value?.id !== id) return
    removed(target.id)
    removing.value = undefined
    notify('投递记录已删除')
  } catch (e) {
    if (user.value?.id !== id) return
    if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status)) {
      removing.value = undefined
      if (e.status === 401 || e.status === 403) await recoverSession(e)
      else {
        await load()
        notify(messageOf(e))
      }
    } else removeMessage.value = messageOf(e)
  } finally {
    deleting.value = false
  }
}
watch(
  () => user.value?.id,
  () => {
    clear()
    removing.value = undefined
    removeMessage.value = ''
    load()
  },
  { immediate: true },
)
onMounted(() => {
  timer = setInterval(() => (today.value = beijingToday()), 60000)
})
onUnmounted(() => {
  generation++
  clearInterval(timer)
})
</script>
<template>
  <section v-if="!user" class="surface empty-state">
    <div class="empty-icon"><ClipboardList /></div>
    <h1>投递记录</h1>
    <p>登录后可以记录求职进度、下次跟进日期和面试备注。</p>
    <button class="primary" @click="dialog = 'login'">登录 / 注册</button>
  </section>
  <div v-else class="desk tracking">
    <div class="desk-heading row between wrap">
      <div>
        <h1>投递记录</h1>
        <p class="hint">按最近的截止日或跟进日排序。只在本页提示，投递及联系企业需要你自行完成。</p>
      </div>
      <button class="outline" :disabled="pending" @click="load"><RefreshCw :size="15" />刷新记录</button>
    </div>
    <div v-if="pending" class="empty-state surface" aria-busy="true">
      <div class="loader" />
      正在加载记录…
    </div>
    <div v-else-if="error" class="empty-state surface" role="alert">
      <p>{{ error }}</p>
      <button class="outline" @click="load">重试</button>
    </div>
    <div v-else-if="!entries.length" class="empty-state surface">
      <div class="empty-icon"><ClipboardList /></div>
      <h2>还没有投递记录</h2>
      <p>打开感兴趣的岗位，点击「记录进度」，就能把下一步安排记在这里。</p>
      <RouterLink class="primary" to="/">去发现岗位<ArrowRight :size="16" /></RouterLink>
    </div>
    <template v-else>
      <div class="surface track-tools">
        <div class="row wrap track-stats">
          <b>{{ entries.length }} 条记录</b>
          <span>{{ activeCount }} 条未结束</span>
          <button :aria-pressed="dueOnly" @click="pickDue">
            <CalendarDays :size="16" />今天或更早到期 {{ dueCount }}
          </button>
        </div>
        <div class="track-filters">
          <label
            ><Search :size="17" /><input
              type="search"
              aria-label="搜索投递记录"
              placeholder="岗位、公司、城市、简历版本或备注"
              v-model="keyword"
          /></label>
          <select v-model="stage" aria-label="筛选投递进度">
            <option value="">全部进度</option>
            <option v-for="(name, key) in stageNames" :key="key" :value="key">{{ name }}</option>
          </select>
          <button class="plain" @click="clear">重置</button>
        </div>
      </div>
      <section v-if="!list.length" class="surface empty-state">
        <h2>没有符合条件的记录</h2>
        <button class="outline" @click="clear">显示全部记录</button>
      </section>
      <div class="track-list">
        <article v-for="{ record: r, action, url } in list" :key="r.id" class="surface track-card">
          <div class="row between wrap">
            <div class="row wrap">
              <span :class="['track-stage', r.stage]">{{ stageNames[r.stage] }}</span>
              <span class="hint"
                >{{
                  r.sourceType === 'SAMPLE'
                    ? '虚构示例'
                    : r.sourceType === 'CUSTOM'
                      ? '自建岗位'
                      : r.sourceType === 'INDEX'
                        ? '本机索引'
                        : '公开岗位'
                }}
                · {{ r.jobType }}</span
              >
            </div>
            <div class="row wrap">
              <RouterLink
                v-if="options?.board && r.postingId && r.postingId >= 2 ** 52"
                class="link"
                :to="{ name: 'explore', query: { job: String(r.postingId) } }"
                >查看匹配</RouterLink
              >
              <a v-if="url" class="link" :href="url" target="_blank" rel="noopener noreferrer"
                >查看原文<ExternalLink :size="14"
              /></a>
            </div>
          </div>
          <h2>{{ r.title }}</h2>
          <p class="track-company">{{ r.company }} · {{ r.city || '城市未注明' }}</p>
          <div class="track-data">
            <span v-if="r.resumeTitle" class="row"><FileText :size="15" />{{ r.resumeTitle }}</span>
            <span v-if="r.appliedOn">投递于 {{ r.appliedOn }}</span>
            <span v-if="r.deadline" :class="{ due: r.stage === 'PLANNED' && r.deadline <= today }"
              >截止日 {{ r.deadline }}</span
            >
            <span v-if="r.followUp" class="row" :class="{ due: r.followUp <= today }"
              ><CalendarDays :size="15" />跟进 {{ r.followUp }}</span
            >
          </div>
          <p v-if="r.note" class="track-note">{{ r.note }}</p>
          <div class="row wrap between track-footer">
            <span v-if="action && action.date <= today" class="due">{{
              action.kind === '截止日'
                ? action.date === today
                  ? '今天截止'
                  : '已过标注截止日'
                : action.date === today
                  ? '今天跟进'
                  : '跟进日已过'
            }}</span>
            <span v-else class="hint">{{
              r.stage === 'CLOSED'
                ? '已结束'
                : action
                  ? '下一步 · ' + action.kind + ' ' + action.date
                  : '未设置跟进时间'
            }}</span>
            <div class="row">
              <button class="icon-btn" :aria-label="'删除记录 ' + r.title" @click="askRemove(r)">
                <Trash2 :size="16" />
              </button>
              <button class="outline" @click="editor = { target: r, existing: r }">
                <Pencil :size="15" />更新进度
              </button>
            </div>
          </div>
        </article>
      </div>
    </template>
  </div>
  <Modal v-if="removing" title="删除投递记录？" @close="!deleting && (removing = undefined)">
    <div class="stack">
      <p>确定删除「{{ removing.title }}」的进度和备注？此操作无法撤销，已有的收藏与简历会保留。</p>
      <p v-if="removeMessage" class="error" role="alert">{{ removeMessage }}</p>
      <div class="form-actions">
        <button class="plain" :disabled="deleting" @click="removing = undefined">取消</button>
        <button class="danger" :disabled="deleting" @click="remove">确认删除</button>
      </div>
    </div>
  </Modal>
</template>
<style src="../styles/tracking.css"></style>
