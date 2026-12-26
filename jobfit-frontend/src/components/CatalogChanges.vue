<script setup lang="ts">
import { computed, ref, onUnmounted } from 'vue'
import { ArrowUpRight, ChevronLeft, ChevronRight, ListFilter } from 'lucide-vue-next'
import { changePage, originalLink, type CatalogInfo, type ChangeKind, type ChangePage } from '../lab'

const props = defineProps<{
  batch: CatalogInfo
  changeCounts: Exclude<CatalogInfo['summary'], { recovery: true }>
}>()
const names = { added: '新增岗位', updated: '变更岗位', removed: '退出岗位' } as const
const kinds = Object.keys(names) as ChangeKind[]
const state = ref<ChangeKind>()
const input = ref('')
const reason = ref('')
const applied = ref('')
const data = ref<ChangePage>()
const loading = ref(false)
const error = ref('')
const dirty = computed(() => input.value.trim() !== applied.value)
const pages = computed(() => (data.value ? Math.ceil(data.value.total / data.value.pageSize) : 0))
const top = ref<HTMLElement>()
let version = 0

function close() {
  version++
  state.value = undefined
  error.value = ''
  data.value = undefined
  loading.value = false
  input.value = applied.value = ''
  reason.value = ''
}
function choose(value: ChangeKind) {
  if (state.value === value) return close()
  reason.value = ''
  state.value = value
  run()
}
async function run(page = 1) {
  if (!state.value) return
  const current = ++version
  const query = input.value.trim()
  loading.value = true
  data.value = undefined
  error.value = ''
  try {
    const result = await changePage({
      snapshot: props.batch.token,
      state: state.value,
      page,
      query,
      reason: reason.value,
    })
    if (current !== version) return
    data.value = result
    applied.value = query
  } catch (e) {
    if (current === version)
      error.value =
        e instanceof Error && e.name === 'Error' ? e.message : '暂时无法读取明细，请检查本机检索。'
  } finally {
    if (current === version) loading.value = false
  }
}
function move(page: number) {
  top.value?.focus({ preventScroll: true })
  if (top.value && top.value.getBoundingClientRect().top < 0)
    top.value.scrollIntoView?.({ block: 'start' })
  run(page)
}
onUnmounted(() => version++)
</script>
<template>
  <div class="changes" :aria-busy="loading">
    <div class="controls" role="group" aria-label="按变化查看岗位">
      <button
        v-for="kind in kinds"
        :key="kind"
        type="button"
        class="kind"
        :aria-pressed="state === kind"
        :disabled="changeCounts[kind] === 0"
        @click="choose(kind)"
      >
        {{ names[kind] }}<ChevronRight :size="14" aria-hidden="true" />
      </button>
    </div>
    <section v-if="state" ref="top" tabindex="-1" class="inspector" :aria-label="names[state] + '明细'">
      <form class="tools" @submit.prevent="run()">
        <label>
          <ListFilter :size="16" aria-hidden="true" />
          <input
            v-model="input"
            type="search"
            aria-label="筛选变更明细"
            placeholder="公司、岗位名或城市"
            maxlength="80"
          />
        </label>
        <select v-if="state === 'removed'" v-model="reason" aria-label="退出原因" @change="run()">
          <option value="">所有退出原因</option>
          <option v-for="(n, key) in changeCounts.reasons" :key="key" :value="key">
            {{ key }}（{{ n }}）
          </option>
        </select>
        <button type="submit" class="primary" :disabled="loading">查找</button>
      </form>
      <div class="status" role="status">
        <span v-if="loading">正在读取岗位…</span>
        <span v-else-if="error" class="error">{{ error }}</span>
        <span v-else-if="dirty">筛选条件已修改，点「查找」更新明细。</span>
        <span v-else-if="data?.total"
          >{{ names[state] }} · {{ data.total.toLocaleString('zh-CN') }} 条
          <template v-if="state === 'removed'"> · 显示上一版记录，状态以原文为准</template>
        </span>
        <span v-else>没有符合条件的记录。</span>
        <button type="button" class="link" @click="close">收起明细</button>
      </div>
      <ul v-if="data?.items.length">
        <li v-for="job in data.items" :key="job.id">
          <div class="item-head">
            <strong>{{ job.title }}</strong>
            <a
              v-if="originalLink(job.url)"
              :href="originalLink(job.url)"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ state === 'removed' ? '历史原文' : '招聘原文'
              }}<ArrowUpRight :size="14" aria-hidden="true" />
            </a>
          </div>
          <p>
            {{ job.company }} · {{ job.cities.join('、') || '城市未注明' }} · {{ job.kind }}
            <span v-if="state !== 'removed' && !job.changes.some((c) => c.startsWith('截止日 '))">
              · {{ job.deadline ? '截止 ' + job.deadline : '截止日未注明' }}
            </span>
            <strong
              v-if="state !== 'removed' && job.deadline && batch.today && job.deadline < batch.today"
              class="ended"
            >
              · 已过截止日</strong
            >
          </p>
          <p v-if="state === 'removed'" class="ended">{{ job.reason }}</p>
          <p v-else-if="job.changes.length" class="edits">{{ job.changes.join(' · ') }}</p>
        </li>
      </ul>
      <div v-if="data && pages > 1" class="change-pages">
        <button
          type="button"
          class="link"
          :disabled="dirty || data.page === 1"
          aria-label="明细上一页"
          @click="move(data.page - 1)"
        >
          <ChevronLeft :size="16" />上一页
        </button>
        <span>第 {{ data.page }} / {{ pages }} 页</span>
        <button
          type="button"
          class="link"
          :disabled="dirty || data.page >= pages"
          aria-label="明细下一页"
          @click="move(data.page + 1)"
        >
          下一页<ChevronRight :size="16" />
        </button>
      </div>
    </section>
  </div>
</template>
<style scoped>
.changes {
  margin-top: 12px;
}
.controls,
.tools,
.tools label,
.status,
.item-head,
.item-head a,
.change-pages,
.kind {
  display: flex;
  align-items: center;
}
.controls,
.tools {
  gap: 8px;
  flex-wrap: wrap;
}
.kind,
.tools label,
.tools select {
  min-height: 34px;
  border: 1px solid #d2dff7;
  border-radius: 8px;
  background: white;
  padding: 5px 10px;
}
.kind {
  gap: 4px;
  color: var(--primary-hover);
  font-weight: 600;
}
.kind[aria-pressed='true'] {
  background: #eaf1ff;
  border-color: #a4bceb;
}
.kind[aria-pressed='true'] svg {
  transform: rotate(90deg);
}
.kind:hover {
  border-color: var(--primary);
}
.inspector {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  scroll-margin-top: 12px;
}
.tools label {
  gap: 6px;
  flex: 1 1 180px;
  min-width: 0;
}
.tools label:focus-within {
  outline: 2px solid #86b3ff;
}
.tools label svg {
  flex-shrink: 0;
}
.tools input {
  width: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  padding: 0;
}
.tools select {
  max-width: 100%;
  flex: 0 1 245px;
}
.tools .primary {
  padding: 6px 15px;
  min-height: 34px;
  font-size: 13px;
}
.status,
.item-head,
.change-pages {
  gap: 8px;
  justify-content: space-between;
}
.status {
  color: #52698a;
  margin-top: 10px;
}
.status button,
.item-head a {
  flex-shrink: 0;
}
.item-head {
  align-items: baseline;
}
.item-head strong {
  color: var(--ink);
  font-size: 14px;
}
.item-head a,
.edits {
  color: #2453b5;
}
.item-head a:hover {
  text-decoration: underline;
}
ul {
  padding: 0;
  list-style: none;
}
li {
  border-bottom: 1px solid var(--hairline);
  padding: 10px 0;
}
li p {
  margin-top: 3px;
}
.ended {
  color: #905011;
}
.change-pages {
  padding-top: 6px;
  font-variant-numeric: tabular-nums;
}
.change-pages button {
  min-height: 34px;
  white-space: nowrap;
}
@media (max-width: 580px) {
  .controls {
    gap: 5px;
  }
  .kind {
    font-size: 12px;
    padding: 5px 7px;
  }
  .kind svg {
    display: none;
  }
  .tools select {
    flex-basis: 100%;
  }
  .tools label {
    flex-basis: 140px;
  }
  .tools .primary {
    flex: 1 0 60px;
  }
  .change-pages {
    gap: 2px;
  }
  .change-pages button {
    gap: 2px;
  }
}
</style>
