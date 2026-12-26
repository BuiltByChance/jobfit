<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, Database, RefreshCw } from 'lucide-vue-next'
import { localDate, type CatalogInfo } from '../lab'
import CatalogChanges from './CatalogChanges.vue'

const props = defineProps<{ batch: CatalogInfo; refreshing: boolean; disabled: boolean }>()
defineEmits<{ refresh: [] }>()
const open = ref(false)
const number = (n: number) => n.toLocaleString('zh-CN')
const changes = computed(() => (props.batch.summary.recovery ? undefined : props.batch.summary))
const reasons = computed(() => Object.entries(changes.value?.reasons ?? {}).sort((a, b) => b[1] - a[1]))
const label = computed(() =>
  props.batch.action === 'rollback' ? '恢复历史批次' : changes.value?.before ? '更新记录' : '首次载入',
)
</script>

<template>
  <section class="batch" aria-label="岗位数据与更新" :aria-busy="refreshing">
    <div class="batch-bar">
      <button
        type="button"
        class="batch-toggle"
        :aria-expanded="open"
        aria-controls="batch-info"
        @click="open = !open"
      >
        <Database :size="15" aria-hidden="true" />
        <b>{{ label }}</b>
        <span class="date">{{ batch.asOf }}</span>
        <ChevronDown :size="15" class="arrow" aria-hidden="true" />
      </button>
      <button type="button" class="link refresh" :disabled="disabled" @click="$emit('refresh')">
        <RefreshCw :size="14" aria-hidden="true" :class="{ spin: refreshing }" />
        {{ refreshing ? '载入中' : '刷新批次' }}
      </button>
    </div>
    <p v-if="batch.refreshFailed" class="notice" role="alert">
      未能载入新批次，仍在使用第 {{ batch.revision }} 版。请检查本机岗位库后重试。
    </p>
    <p v-else-if="batch.stale" class="notice" role="status">
      最近一次观察已超出 {{ batch.days }} 天窗口，建议先更新数据。投递前请核对招聘原文。
    </p>
    <p v-if="batch.expired" class="notice" role="status">
      已隐藏 {{ number(batch.expired) }} 条超过截止日的记录。
    </p>
    <div v-show="open" id="batch-info" class="batch-info">
      <div class="byline">
        <strong>{{ batch.source }}</strong>
        <span>第 {{ batch.revision }} 版 · {{ localDate(batch.at) }} 启用</span>
        <span>按 {{ batch.asOf }} 回看 {{ batch.days }} 天</span>
      </div>
      <dl v-if="changes && changes.before" class="delta">
        <div>
          <dt>新增</dt>
          <dd>{{ number(changes.added) }}</dd>
        </div>
        <div>
          <dt>内容变化</dt>
          <dd>{{ number(changes.updated) }}</dd>
        </div>
        <div>
          <dt>仅时间变化</dt>
          <dd>{{ number(changes.observed) }}</dd>
        </div>
        <div>
          <dt>退出本批</dt>
          <dd>{{ number(changes.removed) }}</dd>
        </div>
      </dl>
      <p v-if="!changes">原批次校验失败，已从历史批次恢复。无法计算前后差异。</p>
      <p v-else-if="changes.before">
        上一版 {{ number(changes.before) }} 条，本版 {{ number(changes.total) }} 条，其中
        {{ number(changes.same) }} 条完全未变。
      </p>
      <p v-if="reasons.length" class="reasons">
        <strong>退出原因</strong>
        <span v-for="[name, n] in reasons" :key="name">{{ name }} {{ number(n) }} 条</span>
      </p>
      <p>
        共 {{ number(batch.unknownDeadline) }} 条未注明截止日。采集缺席不等于招聘结束，请以原文为准。
      </p>
      <CatalogChanges
        v-if="open && batch.canInspect && changes"
        :key="batch.token"
        :batch="batch"
        :change-counts="changes"
      />
      <div class="how">
        <p>双击项目中的 <code>Manage-JobData.cmd</code> 获取并启用新数据，再点「刷新批次」。</p>
        <small>来源批次 {{ batch.generation }} · 本机编号 {{ batch.id }}</small>
      </div>
    </div>
  </section>
</template>

<style scoped>
.batch {
  margin-top: 14px;
  border-top: 1px solid #cddbf6;
  padding-top: 10px;
  font-size: 13px;
  color: var(--body);
}
.batch-bar,
.batch-toggle,
.byline,
.reasons {
  display: flex;
  align-items: center;
}
.batch-bar {
  justify-content: space-between;
  gap: 6px;
}
.batch-toggle {
  background: transparent;
  border: 0;
  padding: 3px 0;
  gap: 7px;
  color: #24488b;
}
.date {
  font-variant-numeric: tabular-nums;
  color: var(--body);
}
.batch-toggle[aria-expanded='true'] .arrow {
  transform: rotate(180deg);
}
.refresh {
  white-space: nowrap;
}
.batch-info {
  margin: 9px 0 0;
  padding: 15px 18px;
  border: 1px solid #d5e1f7;
  border-radius: 12px;
  background: #ffffffd9;
}
.byline,
.reasons {
  flex-wrap: wrap;
  gap: 3px 15px;
}
.byline strong {
  color: var(--ink);
  font-size: 15px;
}
.delta {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 12px 0;
  padding: 10px 0;
  background: #f0f5ff;
  border-radius: 8px;
}
.delta div {
  padding: 1px 15px;
  border-left: 1px solid #dae4fa;
}
.delta div:first-child {
  border: 0;
}
.delta dd {
  font-size: 22px;
  font-weight: 650;
  margin: 0;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.delta div:first-child dd {
  color: #007660;
}
.batch-info p,
.notice {
  margin-top: 6px;
}
.notice {
  color: #855200;
}
.how {
  margin-top: 11px;
  padding-top: 4px;
  border-top: 1px solid var(--line);
}
.how small {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  color: #566b89;
}
@media (max-width: 550px) {
  .batch-info {
    padding: 12px;
  }
  .delta {
    grid-template-columns: 1fr 1fr;
    row-gap: 8px;
  }
  .delta div {
    padding-inline: 10px;
  }
  .delta div:nth-child(odd) {
    border: 0;
  }
  .delta dd {
    font-size: 19px;
  }
}
@media (max-width: 400px) {
  .date {
    display: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .spin {
    animation: catalog-spin 1.1s linear infinite;
  }
}
@keyframes catalog-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
