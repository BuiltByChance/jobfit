<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  inject,
  nextTick,
  onBeforeUnmount,
  reactive,
  ref,
  watch,
} from 'vue'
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
import type { Filters, Options, Result, Results } from '../types'
import { salaryRanges } from '../types'
import { useRoute, useRouter } from 'vue-router'
import { refreshStages } from '../tracking'
import { api, ApiError, loadJobs, query, messageOf } from '../api'
import {
  authRevision,
  boardVisitKey,
  options,
  user,
  savedCount,
  selected,
  dialog,
  notify,
  recoverSession,
} from '../state'
import HeroArt from '../components/HeroArt.vue'
import { canUseLab, originalLink } from '../lab'
import JobCard from '../components/JobCard.vue'
import JobDetail from '../components/JobDetail.vue'
import Pager from '../components/Pager.vue'

const LocalSearch = defineAsyncComponent(() => import('./SearchLab.vue'))
const route = useRoute()
const router = useRouter()
const saved = route.name === 'saved'
const board = computed(() => options.value?.board)
const update = computed(() => options.value?.boardUpdate)
const newBatch = ref(false)
const beijing = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const updateText = computed(() => {
  const info = update.value
  if (!info) return ''
  if (info.state === 'checking') return '正在检查新岗位'
  if (info.state === 'blocked') return '新批次待复核，暂用原数据'
  if (info.state === 'failed') return '更新未完成，将自动重试'
  if (info.state === 'delayed' || info.state === 'unavailable') return '更新延迟，暂用原数据'
  return info.lastSuccess ? '上次检查 ' + beijing.format(new Date(info.lastSuccess)) : ''
})
const hasFixtures = computed(() => !board.value && !!options.value?.bySource?.sample?.cities.length)
const hasCustom = computed(() => !!options.value?.bySource?.custom?.cities.length)
const onlyBoard = computed(() => !!board.value && !options.value?.publicCount && !hasCustom.value)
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
  source:
    saved && !onlyBoard.value
      ? 'all'
      : board.value?.count
        ? 'board'
        : options.value?.publicCount
          ? 'public'
          : hasFixtures.value
            ? 'sample'
            : hasCustom.value
              ? 'custom'
              : 'public',
  tagged: '',
}
const memory = inject(boardVisitKey, null)
// An explicit job link from an application takes priority over browsing history.
const visit = !saved && initial.source === 'board' && !route.query.job ? memory?.value : undefined
const filters = reactive({ ...(visit?.filters ?? initial) })
function dropMissing(target: Filters, available: Options['bySource']['board']) {
  const removed = []
  if (target.city && !available?.cities.includes(target.city)) {
    removed.push(target.city)
    target.city = ''
  }
  if (target.category && !available?.categories.includes(target.category)) {
    removed.push(target.category)
    target.category = ''
  }
  return removed
}
function syncBoardFilters(available: Options['bySource']['board']) {
  const removed = dropMissing(filters, available)
  if (!removed.length) return false
  notify('新批次没有「' + removed.join('」「') + '」，已清除对应筛选条件')
  return true
}
if (visit) {
  syncBoardFilters(options.value?.bySource.board)
  if (!hasRanker) filters.retrieval = 'keyword'
}
const bm25f = computed(() => filters.retrieval === 'bm25f')
const facets = computed(() =>
  filters.source === 'all' ? options.value : options.value?.bySource?.[filters.source],
)
const input = ref(filters.q)
const page = ref(visit && visit.batch === board.value?.batch ? visit.page : 1),
  size = 6
const result = ref<Results>()
const current = ref<number | undefined>(visit?.job)
const focusedId = ref<number>()
const focused = ref<Result>()
// The first item is selected automatically on desktop. Only pin a job the
// reader actually opened. This must not trigger a lookup on every card click.
let readingId = visit?.job
let returning = !!visit && (page.value > 1 || !!readingId)
let fromLink = false
const unavailable = ref<{ title: string; link?: string }>()
function pinnedId() {
  return focusedId.value ?? readingId
}
const isBoard = computed(() => filters.source === 'board')
function requestedJob() {
  const id = Number(route.query.job)
  return board.value && !saved && Number.isSafeInteger(id) && id >= 2 ** 52 ? id : undefined
}
function releaseFocus() {
  fromLink = false
  readingId = undefined
  focusedId.value = undefined
  focused.value = undefined
  unavailable.value = undefined
  if (requestedJob()) void router.replace({ query: { ...route.query, job: undefined } })
}
const active = computed(() => {
  if (unavailable.value) return undefined
  return (
    focused.value ||
    result.value?.items.find((r) => r.job.id === current.value) ||
    result.value?.items[0]
  )
})
const canSortPay = computed(() => /^(DAY|MONTH)(:|$)/.test(filters.pay))
function differsFrom(other: Filters) {
  return (Object.keys(initial) as (keyof Filters)[]).some((key) => filters[key] !== other[key])
}
const wasFiltered = computed(() => differsFrom(initial))
const mobileDetail = ref(
    !!visit?.showDetail && !!readingId && window.matchMedia('(max-width: 920px)').matches,
  ),
  browse = ref<HTMLElement>(),
  saving = ref(false),
  pending = ref(false),
  retrying = ref(false),
  error = ref('')
const loginNeeded = computed(() => saved && !user.value)
let pendingBookmark: Result | undefined
let controller: AbortController | undefined
let stopped = false
let timer: ReturnType<typeof setTimeout>

// A background check must not move a reader away from an open job description.
let checkInProgress = false
async function checkUpdate() {
  const info = update.value
  if (!info || saved || local.value || document.hidden || newBatch.value || checkInProgress) return
  if (info.nextCheck && Date.parse(info.nextCheck) > Date.now()) return
  checkInProgress = true
  const previous = board.value
  try {
    const fresh = await api<Options>('/jobs/options')
    if (stopped || !options.value || previous !== board.value) return
    if (fresh.board?.batch !== previous?.batch) newBatch.value = true
    else options.value.boardUpdate = fresh.boardUpdate
  } catch {
    // Leave the current results usable. Retry on the next visible interval.
  } finally {
    checkInProgress = false
  }
}
const updateTimer = update.value && !saved ? setInterval(checkUpdate, 60000) : undefined

async function fetchItems() {
  controller?.abort()
  retrying.value = false
  if (local.value) return
  if (loginNeeded.value) {
    focused.value = undefined
    result.value = undefined
    pending.value = false
    return
  }
  const req = new AbortController()
  controller = req
  const requested = pinnedId()
  const previous = active.value?.job
  const resumeId = selected.value?.id || 0
  error.value = ''
  pending.value = true
  try {
    const data = await loadJobs(query(filters, resumeId, saved, page.value, size), req.signal, () => {
      retrying.value = true
    })
    if (req.signal.aborted) return
    if (data.boardBatch && data.boardBatch !== board.value?.batch) {
      const fresh = await api<Options>('/jobs/options', 'GET', undefined, req.signal)
      if (req.signal.aborted) return
      if (fresh.board?.batch !== data.boardBatch) {
        newBatch.value = true
        return
      }
      // Keep the selected resume stable when replacing facets and counts.
      options.value = { ...fresh, sample: options.value?.sample ?? fresh.sample }
      newBatch.value = false
      // A corrected query will fetch the first page. Don't request details twice.
      if (isBoard.value && syncBoardFilters(fresh.bySource.board)) return
      notify('岗位库已更新，已同步岗位和筛选条件')
      if (page.value > 1) {
        page.value = 1
        return
      }
    }
    const maxPage = Math.max(1, Math.ceil(data.total / size))
    if (page.value > maxPage) {
      page.value = maxPage
      return
    }
    let separate: Result | undefined
    let missing = false
    if (requested && !data.items.some((r) => r.job.id === requested)) {
      try {
        separate = await api<Result>(
          '/jobs/' + requested + '/match?resumeId=' + resumeId,
          'GET',
          undefined,
          req.signal,
        )
      } catch (e) {
        if (req.signal.aborted) return
        if (!(e instanceof ApiError) || e.status !== 404) throw e
        missing = true
      }
    }
    if (req.signal.aborted) return
    if (requested === pinnedId()) {
      if (missing) {
        const job = previous?.id === requested ? previous : undefined
        unavailable.value = unavailable.value ?? {
          title: job ? '「' + job.title + '」' : '这条岗位',
          link: job?.sourceUrl ? originalLink(job.sourceUrl) : undefined,
        }
        mobileDetail.value = false
      } else unavailable.value = undefined
      focused.value = separate
      if (requested) current.value = requested
    } else if (pinnedId() && !data.items.some((r) => r.job.id === pinnedId())) {
      // The reader chose another card while the off-page detail was loading.
      void fetchItems()
      return
    }
    result.value = data
    savedCount.value = data.savedCount
    current.value = active.value?.job.id
    if (!data.items.length && !focused.value) mobileDetail.value = false
    if (returning) {
      returning = false
      void nextTick(scrollToList)
    }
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
  dropMissing(filters, values)
})
watch(
  () => filters.q,
  (value, old) => {
    if (value && !old && filters.sort === 'match') filters.sort = 'relevance'
    if (!value && filters.sort === 'relevance') filters.sort = 'match'
  },
)
watch(isBoard, (on) => {
  if (on) filters.pay = ''
  else filters.tagged = ''
})
watch([() => ({ ...filters }), authRevision], ([, revision], [previous, oldRevision]) => {
  if (!canSortPay.value && filters.sort === 'salary') filters.sort = 'match'
  page.value = 1
  // Removing an obsolete city or category is not a user-initiated search.
  // Compare the whole query so a concurrent manual change still releases the pin.
  if (!saved && isBoard.value && revision === oldRevision && pinnedId()) {
    if (dropMissing(previous, facets.value).length && !differsFrom(previous)) return
  }
  current.value = undefined
  mobileDetail.value = false
  releaseFocus()
})
watch(selected, () => {
  const job = active.value?.job
  page.value = 1
  if (job?.board && (!window.matchMedia('(max-width: 920px)').matches || mobileDetail.value)) {
    focusedId.value = job.id
    return
  }
  current.value = undefined
  mobileDetail.value = false
})
watch(
  [() => user.value?.id, board],
  () => {
    if (user.value && board.value) void refreshStages()
  },
  { immediate: true },
)
watch(
  () => route.query.job,
  () => {
    const id = requestedJob()
    if (!id) return
    fromLink = true
    local.value = false
    readingId = undefined
    unavailable.value = undefined
    focused.value = undefined
    focusedId.value = id
    current.value = id
    mobileDetail.value = window.matchMedia('(max-width: 920px)').matches
  },
  { immediate: true },
)
watch(authRevision, () => {
  focused.value = undefined
  result.value = undefined
})
watch(
  () => user.value?.id,
  (id, previous) => {
    if (previous && id !== previous && isBoard.value && !saved) reset()
  },
  { flush: 'sync' },
)
watch(
  () => [
    query(filters, selected.value?.id || 0, saved, page.value, size),
    authRevision.value,
    loginNeeded.value,
    focusedId.value,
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
  if (memory && board.value && isBoard.value && !saved && !local.value && !fromLink) {
    const job = unavailable.value ? undefined : readingId
    // Remember the executed search only. A pending input debounce must not
    // cause new text to be sent when returning from another page.
    memory.value =
      wasFiltered.value || page.value > 1 || job
        ? {
            batch: board.value.batch,
            filters: { ...filters },
            page: page.value,
            job,
            showDetail: mobileDetail.value,
          }
        : undefined
  }
  stopped = true
  controller?.abort()
  clearTimeout(timer)
  clearInterval(updateTimer)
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
  // The debounce may already have submitted this exact search. Do not
  // interrupt an active request or its backoff when the form also submits.
  if (!pending.value && filters.q === input.value.trim() && page.value === 1) void fetchItems()
  page.value = 1
  filters.q = input.value.trim()
}
function reset() {
  if (!saved && memory) memory.value = undefined
  returning = false
  current.value = undefined
  mobileDetail.value = false
  page.value = 1
  releaseFocus()
  clearTimeout(timer)
  input.value = ''
  Object.assign(filters, initial)
  // A changed filter already triggers a post-flush lookup. Only retry
  // explicitly when resetting the same filters left the error untouched.
  if (error.value)
    void nextTick(() => {
      if (!stopped && error.value && !pending.value) void fetchItems()
    })
}
function scrollToList() {
  const top = browse.value?.getBoundingClientRect().top
  if (top !== undefined && (top < 0 || top > 250)) window.scrollBy({ top: top - 8 })
}
function toPage(n: number) {
  if (n === page.value) return
  releaseFocus()
  current.value = undefined
  page.value = n
  scrollToList()
}
async function choose(item: Result) {
  releaseFocus()
  current.value = item.job.id
  if (!saved && item.job.board) readingId = item.job.id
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
  releaseFocus()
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
    if (saved && item.saved && item.job.id === focusedId.value) releaseFocus()
    if (!stopped) await fetchItems()
  } catch (e) {
    if (stopped || user.value?.id !== owner) return
    if (e instanceof ApiError && e.status === 404 && item.job.board && !item.saved) {
      if (active.value?.job.id === item.job.id && !pending.value) {
        readingId = item.job.id
        await fetchItems()
      }
      if (!stopped && user.value?.id === owner) notify('岗位已移出当前岗位库，未能收藏。')
      return
    }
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
        <label v-if="!onlyBoard" class="select-box" :class="{ chosen: filters.source !== 'all' }">
          <select v-model="filters.source" aria-label="岗位来源">
            <option v-if="saved" value="all">全部来源</option>
            <option v-if="board" value="board">真实岗位</option>
            <option v-if="!board || options?.publicCount" value="public">
              {{ board ? '人工核对' : '真实岗位' }}
            </option>
            <option v-if="hasFixtures" value="sample">示例岗位</option>
            <option v-if="!board || hasCustom" value="custom">自建岗位</option></select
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
        <label v-if="isBoard" class="select-box pay" :class="{ chosen: filters.tagged }">
          <select v-model="filters.tagged" aria-label="技能信息">
            <option value="">全部技能情况</option>
            <option value="true">有技能标签</option>
            <option value="false">未识别技能</option></select
          ><ChevronDown />
        </label>
        <label v-else class="select-box pay" :class="{ chosen: filters.pay }">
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
    <div v-else-if="isBoard && board && !saved" class="board-notice">
      <span><Database :size="14" /> Job Radar · {{ board.count.toLocaleString('zh-CN') }} 条</span>
      <span
        >校招 {{ (board.count - board.interns).toLocaleString('zh-CN') }} · 实习
        {{ board.interns.toLocaleString('zh-CN') }}</span
      >
      <button v-if="newBatch" class="plain board-refresh" :disabled="pending" @click="fetchItems">
        有新批次，刷新岗位
      </button>
      <span
        v-else-if="updateText"
        class="board-check"
        :title="
          update?.nextCheck
            ? '下次检查（北京时间）' + beijing.format(new Date(update.nextCheck))
            : undefined
        "
        >{{ updateText }}</span
      >
      <span>最近观察 {{ board.latest }}，在招状态请以招聘原文为准。</span>
    </div>
    <p v-if="unavailable" role="status" class="source-notice wrap">
      <span>{{ unavailable.title }}已不在当前岗位库中。已有投递记录不受影响。</span>
      <a
        v-if="unavailable.link"
        class="link"
        :href="unavailable.link"
        target="_blank"
        rel="noopener noreferrer"
        >查看招聘原文</a
      >
    </p>
    <p v-if="pending && retrying" role="status" class="source-notice">
      当前请求较多，稍后将自动重试这次岗位查询。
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
              <option value="newest">{{ isBoard ? '最近观察' : '最新录入' }}</option>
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
      <div v-else-if="unavailable" class="empty-state surface">
        <div class="empty-icon"><SearchX :size="28" /></div>
        <h2>原岗位已移出</h2>
        <p>
          {{
            result?.items.length ? '从列表选择其他岗位，查看匹配详情。' : '请调整筛选条件或重新搜索。'
          }}
        </p>
        <button v-if="!result?.items.length" class="plain" @click="reset">清空筛选</button>
      </div>
      <JobDetail
        v-else-if="active && selected"
        :item="active"
        :resume="selected"
        :saving="saving || pending"
        :separate="!!focused"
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
                ? '当前尚未导入公开招聘记录。'
                : '试试其他关键词或放宽筛选条件。'
            }}
          </p>
          <button v-if="wasFiltered" class="outline" @click="reset">清空筛选</button>
        </template>
      </div>
    </section>
  </template>
</template>
