<script setup lang="ts">
import { computed, ref, watch, onUnmounted, nextTick } from 'vue'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Layers, MapPin } from 'lucide-vue-next'
import { loadOpenings, type LabHit, type Query } from '../lab'

const props = defineProps<{
  params: Query
  lead: LabHit
  activeId: string
  pageSize: number
  disabled: boolean
}>()
const emit = defineEmits<{ select: [hit: LabHit] }>()
const total = computed(() => props.lead.group_size || 1)
const pages = computed(() => Math.ceil(total.value / props.pageSize))
const toggleButton = ref<HTMLButtonElement>()
const open = ref(false)
const loading = ref(false)
const error = ref('')
const hits = ref<LabHit[]>([])
const page = ref(1)
let revision = 0

function clear() {
  ++revision
  hits.value = []
  page.value = 1
  open.value = false
  loading.value = false
  error.value = ''
}
watch([() => props.lead, () => props.params, () => props.disabled], clear)
onUnmounted(() => revision++)

async function load(target: number) {
  if (props.disabled || loading.value || target < 1 || target > pages.value) return
  const ticket = ++revision
  const changingPage = target !== page.value
  error.value = ''
  loading.value = true
  try {
    const data = await loadOpenings(props.params, props.lead, target, props.pageSize)
    if (revision !== ticket) return
    hits.value = data
    page.value = target
    if (open.value) {
      await nextTick()
      if (changingPage) toggleButton.value?.focus({ preventScroll: true })
      toggleButton.value?.scrollIntoView?.({ block: 'nearest' })
    }
  } catch (e) {
    if (revision === ticket) {
      page.value = target
      hits.value = []
      error.value =
        e instanceof Error && e.name === 'Error'
          ? e.message
          : '暂时无法读取同组岗位，请检查本机检索服务。'
    }
  } finally {
    if (revision === ticket) loading.value = false
  }
}
function toggle() {
  open.value = !open.value
  if (open.value && !hits.value.length) load(page.value)
}
function choose(hit: LabHit) {
  if (loading.value || props.disabled) return
  open.value = false
  if (hit.job.id === props.lead.job.id && page.value !== 1) clear()
  emit('select', hit)
  toggleButton.value?.focus({ preventScroll: true })
}
</script>

<template>
  <div class="openings">
    <div class="row wrap between">
      <button
        ref="toggleButton"
        type="button"
        class="link choose-group"
        :disabled="disabled"
        :aria-expanded="open"
        @click="toggle"
      >
        <Layers :size="16" />{{ open ? '收起' : '查看' }}同组 {{ total }} 条岗位
        <ChevronDown :size="15" />
      </button>
      <button
        v-if="activeId !== lead.job.id"
        type="button"
        class="link reset-group"
        :disabled="disabled || loading"
        @click="choose(lead)"
      >
        回到首条
      </button>
    </div>
    <p v-if="disabled" class="hint">请更新搜索结果后再切换岗位。</p>
    <div v-if="open" role="region" aria-label="同组岗位" :aria-busy="loading" class="openings-list">
      <p class="hint">同一家公司使用了相同的岗位描述。选择一条查看详情，留意城市、招聘类型和截止日。</p>
      <p v-if="loading" role="status" class="hint">正在读取同组岗位…</p>
      <div v-else-if="error" class="row wrap between">
        <span class="error" role="alert">{{ error }}</span>
        <button type="button" class="link" @click="load(page)">重试</button>
      </div>
      <template v-else>
        <button
          v-for="(hit, i) of hits"
          :key="hit.job.id"
          type="button"
          class="opening"
          :aria-pressed="hit.job.id === activeId"
          @click="choose(hit)"
        >
          <span class="opening-number">{{ (page - 1) * pageSize + i + 1 }}</span>
          <span class="opening-body">
            <strong
              ><MapPin :size="14" />{{ hit.job.cities.join(' / ') || '城市未注明' }} ·
              {{ hit.job.kind }}</strong
            >
            <span>{{ hit.job.title }}</span>
            <small
              >{{ hit.job.degree ? '最低' + hit.job.degree : '学历未注明' }} ·
              {{ hit.job.deadline ? '截止 ' + hit.job.deadline : '截止日未注明' }}</small
            >
          </span>
          <Check v-if="hit.job.id === activeId" :size="17" />
        </button>
        <div v-if="pages > 1" class="row between group-pages">
          <button
            type="button"
            class="outline"
            aria-label="同组上一页"
            :disabled="page <= 1"
            @click="load(page - 1)"
          >
            <ChevronLeft :size="16" />
          </button>
          <span aria-live="polite">第 {{ page }} / {{ pages }} 页</span>
          <button
            type="button"
            class="outline"
            aria-label="同组下一页"
            :disabled="page >= pages"
            @click="load(page + 1)"
          >
            <ChevronRight :size="16" />
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.openings {
  margin-top: 12px;
  font-size: 13px;
  color: var(--body);
  border-left: 3px solid #b8cef7;
  padding: 5px 0 5px 12px;
}
.openings .link {
  font-size: 13px;
  min-height: 28px;
}
.choose-group {
  scroll-margin-top: 16px;
}
.choose-group[aria-expanded='true'] svg:last-child {
  transform: rotate(180deg);
}
.openings-list {
  margin: 6px 0 2px;
  display: grid;
  gap: 7px;
}
.opening {
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 9px;
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) 17px;
  gap: 8px;
  align-items: center;
}
.opening[aria-pressed='true'] {
  background: var(--faint);
  border-color: #9db7fb;
}
.opening:hover {
  border-color: var(--primary);
}
.opening-number,
.opening-body small {
  font-size: 12px;
  color: #536480;
  font-variant-numeric: tabular-nums;
}
.opening-body {
  display: grid;
  gap: 2px;
}
.opening-body strong {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--ink);
}
.opening[aria-pressed='true'] :is(strong, svg) {
  color: #224dc2;
}
.group-pages button {
  height: 34px;
  padding: 0 12px;
}
@media (max-width: 500px) {
  .openings {
    padding-left: 8px;
  }
  .opening {
    gap: 5px;
    padding: 9px 7px;
  }
  .openings .link {
    min-height: 34px;
  }
}
</style>
