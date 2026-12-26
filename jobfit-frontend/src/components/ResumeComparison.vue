<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api, ApiError, messageOf, salary } from '../api'
import { recoverSession } from '../state'
import type { Job, Resume, ResumeComparison } from '../types'
import Modal from './Modal.vue'

const props = defineProps<{ job: Job; base: Resume; choices: Resume[] }>()
const emit = defineEmits<{ close: [] }>()
const chosen = ref<number>()
const otherId = computed(
  () => props.choices.find((resume) => resume.id === chosen.value)?.id ?? props.choices[0]?.id,
)
const retry = ref(0)
const result = ref<ResumeComparison>()
const error = ref('')
const dimensions = [
  ['skills', '技能'],
  ['education', '学历'],
  ['experience', '经验'],
  ['city', '城市'],
  ['salary', '月薪'],
] as const

watch(
  [() => props.job.id, () => props.base.id, otherId, retry],
  async ([job, base, other], _, onCleanup) => {
    result.value = undefined
    error.value = ''
    if (other === undefined) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    try {
      const data = await api<ResumeComparison>(
        '/matches/' + job + '/compare?base=' + base + '&other=' + other,
        'GET',
        undefined,
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (data.jobId !== job || data.base.id !== base || data.other.id !== other) {
        error.value = '岗位或简历版本已变更，请重新对比。'
        return
      }
      result.value = data
    } catch (e) {
      if (controller.signal.aborted) return
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        emit('close')
        void recoverSession(e)
      } else error.value = messageOf(e)
    }
  },
  { immediate: true },
)

const detail = computed(() => {
  if (!result.value) return
  const { base, other } = result.value
  const a = base.match
  const b = other.match
  const delta = b.total === null || a.total === null ? null : b.total - a.total
  const skipped = []
  if (a.skills === null) skipped.push('未识别到技能标签')
  if (a.city === null) skipped.push('城市未注明')
  if (a.education === null) skipped.push('学历未注明')
  if (a.experience === null) skipped.push('岗位未注明经验月数')
  if (a.salary === null)
    skipped.push(props.job.salaryUnit === 'DAY' ? '日薪不与期望月薪比较' : salary(props.job))
  return {
    versions: [
      { label: '当前版', version: base },
      { label: '对照版', version: other },
    ],
    summary:
      delta === null
        ? '技能信息不足，暂不计算匹配度'
        : delta === 0
          ? '两版匹配度相同'
          : '对照版' + (delta > 0 ? '高 ' : '低 ') + Math.abs(delta) + ' 个百分点',
    gained: b.covered.filter((s) => !a.covered.includes(s)),
    lost: a.covered.filter((s) => !b.covered.includes(s)),
    skipped: skipped.join('，'),
    rows: dimensions.map(([key, label]) => {
      const left = a[key]
      const right = b[key]
      const change = left === null || right === null ? null : right - left
      return { label, left, right, change }
    }),
  }
})
</script>

<template>
  <Modal title="对比简历" wide @close="emit('close')">
    <div class="version-compare">
      <p class="target">
        <b>{{ job.title }}</b> · {{ job.company }}
      </p>
      <label class="pick">
        对照简历
        <select
          aria-label="对照简历"
          data-autofocus
          :value="otherId"
          @change="chosen = Number(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="r in choices" :key="r.id" :value="r.id">
            {{ r.id === 0 ? '示例 · ' : '' }}{{ r.title }}
          </option>
        </select>
      </label>
      <div v-if="error" class="problem" role="alert">
        {{ error }} <button type="button" class="link" @click="retry++">重试</button>
      </div>
      <p v-else-if="!detail || !result" role="status">正在计算两版匹配度…</p>
      <template v-else>
        <div class="versions">
          <div v-for="{ label, version } in detail.versions" :key="version.id" class="version">
            <span>{{ label }}{{ version.id === 0 ? ' · 示例' : '' }}</span>
            <b>{{ version.title }}</b>
            <strong>{{ version.match.total === null ? '暂不评分' : version.match.total + '%' }}</strong>
          </div>
        </div>
        <div class="changes">
          <h3 role="status">{{ detail.summary }}</h3>
          <p v-if="detail.gained.length"><b>新增匹配</b>{{ detail.gained.join('、') }}</p>
          <p v-if="detail.lost.length"><b>不再匹配</b>{{ detail.lost.join('、') }}</p>
          <p v-if="!detail.gained.length && !detail.lost.length">两版匹配到的岗位技能组相同。</p>
        </div>
        <table aria-label="对照版相对当前版的评分变化">
          <thead>
            <tr>
              <th scope="col">计分项</th>
              <th scope="col">当前版</th>
              <th scope="col">对照版</th>
              <th scope="col">分差</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in detail.rows" :key="row.label">
              <th scope="row">{{ row.label }}</th>
              <td>{{ row.left ?? '不计分' }}</td>
              <td>{{ row.right ?? '不计分' }}</td>
              <td :class="{ gain: (row.change ?? 0) > 0, loss: (row.change ?? 0) < 0 }">
                {{ row.change === null ? '—' : row.change > 0 ? '+' + row.change : row.change }}
              </td>
            </tr>
          </tbody>
        </table>
        <p class="explain">
          {{ detail.skipped ? detail.skipped + '。' : '' }}计分项满分
          {{ result.base.match.available }}
          分，匹配度按得分占比取整。对比不会切换当前简历或改变岗位排序。
        </p>
      </template>
    </div>
  </Modal>
</template>

<style scoped>
.version-compare {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  color: var(--body);
}
.target {
  font-size: 14px;
}
.target b,
.version b,
h3 {
  color: var(--ink);
}
.pick {
  display: grid;
  align-items: center;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 12px;
}
.pick select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #cbd5e6;
  border-radius: 8px;
  background: white;
  text-overflow: ellipsis;
}
.versions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.version {
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  padding: 13px 17px;
  background: #f3f6fa;
  border: 1px solid var(--line);
}
.version + .version {
  background: #eff4ff;
  border-color: #cfdfff;
}
.version span,
.explain {
  font-size: 13px;
}
.version b {
  margin: 2px 0 6px;
}
.version strong {
  margin-top: auto;
  color: var(--ink);
  font-size: 28px;
  line-height: 1.25;
}
.version + .version strong {
  color: var(--primary-hover);
}
.changes p {
  margin-top: 4px;
}
.changes b {
  margin-right: 10px;
}
table {
  width: 100%;
  min-width: 0;
  table-layout: fixed;
  font-size: inherit;
  border-collapse: collapse;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: 6px 4px;
  border-bottom: 1px solid var(--hairline);
}
thead th {
  background: var(--faint);
}
tbody th {
  font-weight: 500;
  background: transparent;
  color: var(--body);
}
.gain {
  color: #047356;
}
.loss,
.problem {
  color: #b73a23;
}
.gain,
.loss {
  font-weight: 650;
}
@media (max-width: 520px) {
  .version-compare {
    gap: 11px;
    font-size: 13px;
  }
  .versions {
    gap: 8px;
  }
  .version {
    padding: 10px;
  }
  .version strong {
    font-size: 24px;
  }
  .explain {
    font-size: 12px;
  }
}
</style>
