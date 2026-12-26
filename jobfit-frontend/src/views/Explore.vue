<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  ArrowDownUp,
  Bookmark,
  Check,
  ChevronDown,
  Database,
  RotateCcw,
  Search,
  SearchX,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next'
import type { Filters, Result, Results } from '../types'
import { salaryRanges } from '../types'
import { useRoute } from 'vue-router'
import { api, ApiError, query, messageOf } from '../api'
import {
  authRevision,
  options,
  user,
  savedCount,
  selected,
  dialog,
  notify,
  recoverSession,
} from '../state'
import HeroArt from '../components/HeroArt.vue'
import { canUseLab } from '../lab'
import JobCard from '../components/JobCard.vue'
import JobDetail from '../components/JobDetail.vue'
import Pager from '../components/Pager.vue'

const LocalSearch = defineAsyncComponent(() => import('./SearchLab.vue'))
const saved = useRoute().name === 'saved'
const hasIndex = !saved && canUseLab()
const local = ref(false)
const hasRanker = !saved && options.value?.bm25f === true
const initial: Filters = {
  retrieval: hasRanker ? 'bm25f' : 'keyword',
  q: '',
  city: '',
  category: '',
  type: '',
  pay: '',
  sort: 'match',
  source: saved ? 'all' : options.value?.publicCount ? 'public' : 'sample',
}
const filters = reactive({ ...initial })
const bm25f = computed(() => filters.retrieval === 'bm25f')
const facets = computed(() =>
  filters.source === 'all' ? options.value : options.value?.bySource?.[filters.source],
)
const input = ref('')
const page = ref(1),
  size = 6
const result = ref<Results>()
const current = ref<number>()
const active = computed(
  () => result.value?.items.find((r) => r.job.id === current.value) || result.value?.items[0],
)
const canSortPay = computed(() => /^(DAY|MONTH)(:|$)/.test(filters.pay))
const wasFiltered = computed(() =>
  Object.keys(initial).some((key) => filters[key as keyof Filters] !== initial[key as keyof Filters]),
)
const mobileDetail = ref(false),
  browse = ref<HTMLElement>(),
  saving = ref(false),
  pending = ref(false),
  error = ref('')
const loginNeeded = computed(() => saved && !user.value)
let pendingBookmark: Result | undefined
let controller: AbortController | undefined
let stopped = false
let timer: ReturnType<typeof setTimeout>

async function fetchItems() {
  controller?.abort()
  if (local.value) return
  if (loginNeeded.value) {
    result.value = undefined
    pending.value = false
    return
  }
  const req = new AbortController()
  controller = req
  error.value = ''
  pending.value = true
  try {
    const data = await api<Results>(
      query(filters, selected.value?.id || 0, saved, page.value, size),
      'GET',
      undefined,
      req.signal,
    )
    if (req.signal.aborted) return
    const maxPage = Math.max(1, Math.ceil(data.total / size))
    if (page.value > maxPage) {
      page.value = maxPage
      return
    }
    result.value = data
    savedCount.value = data.savedCount
    current.value = active.value?.job.id
    if (!data.items.length) mobileDetail.value = false
  } catch (e) {
    if (req.signal.aborted) return
    result.value = undefined
    mobileDetail.value = false
    if (e instanceof ApiError && e.status === 401) await recoverSession(e)
    error.value = messageOf(e)
  } finally {
    if (!req.signal.aborted) pending.value = false
  }
}

watch(facets, (values) => {
  if (!values?.cities.includes(filters.city)) filters.city = ''
  if (!values?.categories.includes(filters.category)) filters.category = ''
})
watch(
  () => filters.q,
  (value, old) => {
    if (value && !old && filters.sort === 'match') filters.sort = 'relevance'
    if (!value && filters.sort === 'relevance') filters.sort = 'match'
  },
)
watch([filters, selected, authRevision], () => {
  if (!canSortPay.value && filters.sort === 'salary') filters.sort = 'match'
  page.value = 1
  current.value = undefined
  mobileDetail.value = false
})
watch(
  () => [
    query(filters, selected.value?.id || 0, saved, page.value, size),
    authRevision.value,
    loginNeeded.value,
  ],
  fetchItems,
  { immediate: true, flush: 'post' },
)
watch(input, (value) => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    filters.q = value.trim()
  }, 350)
})
watch(dialog, (value) => {
  if (value !== null || !pendingBookmark) return
  const requested = pendingBookmark
  pendingBookmark = undefined
  if (user.value) void save(requested)
})
onBeforeUnmount(() => {
  stopped = true
  controller?.abort()
  clearTimeout(timer)
})

function changeMode(mode: 'keyword' | 'bm25f') {
  clearTimeout(timer)
  if (filters.q && filters.retrieval !== mode) result.value = undefined
  filters.retrieval = mode
  filters.q = input.value.trim()
  if (filters.q) filters.sort = 'relevance'
}
function showLocal() {
  clearTimeout(timer)
  controller?.abort()
  pending.value = false
  local.value = true
}
function showCatalog() {
  local.value = false
  if (filters.q !== input.value.trim()) search()
  else fetchItems()
}
function search() {
  clearTimeout(timer)
  if (filters.q === input.value.trim() && page.value === 1) fetchItems()
  page.value = 1
  filters.q = input.value.trim()
}
function reset() {
  clearTimeout(timer)
  input.value = ''
  Object.assign(filters, initial)
  if (error.value) fetchItems()
}
function scrollToList() {
  const top = browse.value?.getBoundingClientRect().top
  if (top !== undefined && (top < 0 || top > 250)) window.scrollBy({ top: top - 8 })
}
function toPage(n: number) {
  if (n === page.value) return
  current.value = undefined
  page.value = n
  scrollToList()
}
async function choose(item: Result) {
  current.value = item.job.id
  if (window.matchMedia('(max-width: 920px)').matches) {
    mobileDetail.value = true
    await nextTick()
    document.getElementById('job-detail')?.focus({ preventScroll: true })
    scrollToList()
  } else {
    const top = document.getElementById('job-detail')?.getBoundingClientRect().top
    if (top !== undefined && top < 0) scrollToList()
  }
}
async function back() {
  mobileDetail.value = false
  await nextTick()
  browse.value?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
}
async function save(item: Result) {
  if (!user.value) {
    pendingBookmark = item
    dialog.value = 'login'
    return
  }
  if (saving.value) return
  const owner = user.value.id
  saving.value = true
  try {
    await api('/favorites/' + item.job.id, item.saved ? 'DELETE' : 'PUT')
    if (user.value?.id !== owner) return
    notify(item.saved ? '已取消收藏' : '已添加到我的收藏')
    if (!stopped) await fetchItems()
  } catch (e) {
    await recoverSession(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section v-if="loginNeeded" class="surface empty-state">
    <div class="empty-icon"><Bookmark /></div>
    <h1>我的收藏</h1>
    <p>登录后可以收藏岗位，随时用不同简历查看匹配度。</p>
    <button class="primary" @click="dialog = 'login'">登录 / 注册</button>
  </section>
  <LocalSearch
    v-else-if="hasIndex && local"
    embedded
    :initial-query="input.trim()"
    :initial-city="filters.city"
    :initial-kind="filters.type"
    @close="showCatalog"
  />
  <template v-else>
    <section class="search-box" :class="{ compact: saved }" aria-label="岗位筛选">
      <div class="hero" :class="{ 'with-retrieval': hasRanker }">
        <HeroArt v-if="!saved" />
        <div class="hero-title">
          <h1>{{ saved ? '我的收藏' : '发现适合你的岗位' }}</h1>
          <button v-if="hasIndex" type="button" class="link lab-entry" @click="showLocal">
            <Database :size="15" />本机检索
          </button>
        </div>
        <form role="search" @submit.prevent="search">
          <Search :size="21" />
          <input
            v-model="input"
            type="search"
            autocomplete="off"
            maxlength="80"
            aria-label="搜索岗位、公司或技能"
            placeholder="搜索岗位、公司或技能"
          />
          <button
            v-if="input"
            class="icon-btn"
            type="button"
            aria-label="清空关键词"
            @click="input = ''"
          >
            <X :size="17" />
          </button>
          <button class="primary">搜索</button>
        </form>
        <div v-if="hasRanker" class="retrieval">
          <div class="retrieval-modes" role="group" aria-label="检索方式">
            <button :aria-pressed="bm25f" @click="changeMode('bm25f')">BM25F</button>
            <button :aria-pressed="!bm25f" @click="changeMode('keyword')">关键词全匹配</button>
          </div>
          <span>{{
            bm25f ? '命中任一词即可，按职位、技能等字段加权' : '岗位须同时包含全部关键词'
          }}</span>
        </div>
      </div>
      <div class="filters">
        <span class="filter-caption row"><SlidersHorizontal :size="16" />筛选</span>
        <label class="select-box" :class="{ chosen: filters.source !== 'all' }">
          <select v-model="filters.source" aria-label="岗位来源">
            <option v-if="saved" value="all">全部来源</option>
            <option value="public">真实岗位</option>
            <option value="sample">示例岗位</option>
            <option value="custom">自建岗位</option></select
          ><ChevronDown />
        </label>
        <label class="select-box" :class="{ chosen: filters.city }">
          <select v-model="filters.city" aria-label="城市">
            <option value="">全部城市</option>
            <option v-for="value in facets?.cities" :key="value">{{ value }}</option></select
          ><ChevronDown />
        </label>
        <label class="select-box" :class="{ chosen: filters.category }">
          <select v-model="filters.category" aria-label="岗位方向">
            <option value="">全部方向</option>
            <option v-for="value in facets?.categories" :key="value">{{ value }}</option></select
          ><ChevronDown />
        </label>
        <label class="select-box" :class="{ chosen: filters.type }">
          <select v-model="filters.type" aria-label="招聘类型">
            <option value="">招聘类型</option>
            <option>实习</option>
            <option>校招</option></select
          ><ChevronDown />
        </label>
        <label class="select-box pay" :class="{ chosen: filters.pay }">
          <select v-model="filters.pay" aria-label="薪资范围">
            <option value="">薪资范围</option>
            <option v-for="(name, key) in salaryRanges" :key="key" :value="key">
              {{ name }}
            </option></select
          ><ChevronDown />
        </label>
        <button class="plain reset" @click="reset"><RotateCcw :size="15" />重置</button>
      </div>
    </section>
    <p v-if="filters.source === 'sample'" class="source-notice">
      <Check :size="15" />当前展示虚构示例岗位，仅供体验和测试。
    </p>
    <section
      ref="browse"
      class="browse"
      :class="{ showing: mobileDetail }"
      :aria-busy="pending"
      aria-label="岗位列表和详情"
    >
      <div class="result-list">
        <div class="list-top row between">
          <div class="row">
            <h2>{{ filters.q ? '搜索结果' : saved ? '收藏岗位' : '推荐岗位' }}</h2>
            <span aria-live="polite" class="result-count">{{
              error ? '' : (result?.total ?? '…')
            }}</span><span v-if="pending" class="loader tiny" />
          </div>
          <label class="select-inline sort">
            <ArrowDownUp :size="15" />
            <select v-model="filters.sort" aria-label="岗位排序">
              <option v-if="filters.q" value="relevance">相关度优先</option>
              <option value="match">匹配度优先</option>
              <option value="newest">最新录入</option>
              <option v-if="canSortPay" value="salary">薪资上限优先</option></select
            ><ChevronDown :size="14" />
          </label>
        </div>
        <div v-if="result?.ranking && !pending && result.ranking.corpus" class="ranking-scope">
          <b>BM25F</b> · 在 {{ result.ranking.candidates }} 个候选岗位中检索
          <span v-if="result.ranking.unknown.length"
            >词库未收录「{{ result.ranking.unknown.join('、') }}」</span
          >
        </div>
        <div v-if="result?.items.length && !error" class="list-cards">
          <JobCard
            v-for="entry in result.items"
            :key="entry.job.id"
            :item="entry"
            :active="active === entry"
            @click="choose(entry)"
          />
          <Pager :page="page" :total="result.total" :size="size" @change="toPage" />
        </div>
      </div>
      <div v-if="error" class="empty-state surface" role="alert">
        <p>{{ error }}</p>
        <div class="row wrap">
          <button class="outline" @click="fetchItems">重新加载</button>
          <button v-if="bm25f && filters.q" class="primary" @click="changeMode('keyword')">
            切换到关键词搜索
          </button>
        </div>
      </div>
      <div v-else-if="!result && pending" class="empty-state">
        <div class="loader" />
        正在匹配岗位…
      </div>
      <JobDetail
        v-else-if="active && selected"
        :item="active"
        :resume="selected"
        :saving="saving || pending"
        @save="save(active)"
        @back="back"
      />
      <div v-else class="empty-state surface">
        <div class="empty-icon"><SearchX :size="28" /></div>
        <template v-if="saved && !savedCount">
          <h2>还没有收藏岗位</h2>
          <p>看到感兴趣的岗位，点一下收藏即可在这里查看。</p>
          <RouterLink to="/" class="primary">去发现岗位</RouterLink>
        </template>
        <template v-else>
          <h2>没有符合条件的岗位</h2>
          <p>
            {{
              filters.source === 'public' && !options?.publicCount
                ? '当前尚未导入公开招聘记录，可以切换到示例岗位。'
                : '试试其他关键词或放宽筛选条件。'
            }}
          </p>
          <button v-if="wasFiltered" class="outline" @click="reset">清空筛选</button>
        </template>
      </div>
    </section>
  </template>
</template>
