<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { ArrowUpRight, ChartNoAxesColumn, ChevronDown } from 'lucide-vue-next'
import { compareJob, modelNames, type Model, type Query, type Standing } from '../lab'

const props = defineProps<{ params: Query; jobId: string; disabled: boolean }>()
defineEmits<{ locate: [model: Model, rank: number] }>()
const open = ref(false)
const loading = ref(false)
const error = ref('')
const rows = ref<Standing[]>([])
let revision = 0

function clear() {
  revision++
  open.value = false
  rows.value = []
  error.value = ''
  loading.value = false
}
watch([() => props.jobId, () => props.params], clear)
onUnmounted(() => revision++)

async function load() {
  const id = ++revision
  loading.value = true
  error.value = ''
  try {
    const result = await compareJob(props.params, props.jobId)
    if (revision === id) rows.value = result
  } catch (e) {
    if (revision === id)
      error.value =
        e instanceof Error && e.name === 'Error' ? e.message : '暂时无法对照，请检查本机检索服务。'
  } finally {
    if (revision === id) loading.value = false
  }
}
function toggle() {
  open.value = !open.value
  if (open.value && !rows.value.length && !loading.value) load()
}
</script>

<template>
  <div class="compare">
    <button
      type="button"
      class="toggle link"
      :aria-expanded="open"
      :disabled="!open && disabled"
      @click="toggle"
    >
      <ChartNoAxesColumn :size="16" />对照这个岗位的名次<ChevronDown :size="14" />
    </button>
    <div v-if="open" class="rank-box" role="region" aria-label="同一岗位的三种排序" :aria-busy="loading">
      <p v-if="loading" class="hint" role="status">正在核对全部筛选结果…</p>
      <div v-else-if="error" class="row wrap between">
        <p role="alert" class="error">{{ error }}</p>
        <button type="button" class="link" :disabled="disabled" @click="load">重试</button>
      </div>
      <template v-else>
        <p class="hint">按上一次搜索的关键词和筛选条件计算。每行列出对得分贡献最大的两个词。</p>
        <div v-for="r in rows" :key="r.model" class="rank" :class="{ active: params.model === r.model }">
          <div class="model">
            <strong>{{ modelNames[r.model] }}</strong>
            <span>得分 {{ r.score.toFixed(4) }}</span>
          </div>
          <div class="position">
            <strong v-if="r.rank !== null">第 {{ r.rank.toLocaleString('zh-CN') }} 名</strong>
            <strong v-else>已合并</strong>
            <span v-if="r.rank === null">同组第 {{ r.group_rank.toLocaleString('zh-CN') }} 名</span>
          </div>
          <div class="words">
            <span v-for="e in r.evidence.slice(0, 2)" :key="e.token"
              >{{ e.token }} <b>+{{ e.contribution.toFixed(3) }}</b></span
            >
          </div>
          <span v-if="r.model === params.model" class="here">当前</span>
          <button
            v-else-if="r.rank !== null"
            type="button"
            class="link"
            :aria-label="'在' + modelNames[r.model] + '中定位到第' + r.rank + '名'"
            :disabled="disabled"
            @click="$emit('locate', r.model, r.rank)"
          >
            定位<ArrowUpRight :size="14" />
          </button>
        </div>
        <p v-if="rows.some((r) => r.rank === null)" class="hint">
          同一公司有多条相同正文。已合并的岗位没有独立名次，得分仍对应当前岗位。
        </p>
        <p v-if="disabled" class="hint">条件已变化，请更新搜索结果后再定位。</p>
        <p v-else class="hint">
          余弦比较向量方向，BM25 合并字段计分，BM25F
          分字段计分。可跨算法比较名次，分数只在同一算法内比较。
        </p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.compare {
  margin-top: 12px;
  container-type: inline-size;
}
.toggle,
.rank .link,
.here {
  font-size: 13px;
}
.toggle[aria-expanded='true'] svg:last-child {
  transform: rotate(180deg);
}
.rank-box {
  display: grid;
  gap: 9px;
  margin-top: 9px;
  padding: 14px;
  border-radius: 12px;
  background: #f5f8fe;
  border: 1px solid #e1e9f7;
}
.rank {
  display: grid;
  grid-template-columns: minmax(90px, 1.3fr) minmax(80px, 1fr) minmax(95px, 2fr) 47px;
  gap: 12px;
  background: white;
  padding: 11px 12px;
  border: 1px solid var(--hairline);
  border-radius: 8px;
  font-variant-numeric: tabular-nums;
  font-size: 13px;
  align-items: center;
}
.rank span {
  display: block;
  font-size: 12px;
  color: var(--body);
}
.model span,
.words b {
  font-weight: 400;
  color: var(--muted);
}
.rank .here {
  justify-self: center;
  color: #244fc9;
  font-weight: 600;
}
.rank.active {
  border-color: #bdcff9;
}
.position strong {
  color: #183f9b;
  font-size: 15px;
}
.words span {
  overflow-wrap: anywhere;
}
.words b {
  white-space: nowrap;
}
@container (max-width: 460px) {
  .rank {
    grid-template-columns: minmax(72px, 1.25fr) minmax(62px, 1fr) 43px;
    gap: 7px;
    padding: 10px;
  }
  .rank-box {
    padding: 10px;
  }
  .rank .words {
    grid-column: 1/-1;
    grid-row: 2;
    display: flex;
    flex-wrap: wrap;
    column-gap: 12px;
  }
  .rank .position strong,
  .model strong {
    font-size: 13px;
  }
  .rank button {
    padding: 5px 0;
    gap: 2px;
  }
}
</style>
