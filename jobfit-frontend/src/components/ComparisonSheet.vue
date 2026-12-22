<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ExternalLink, FileUser, X } from 'lucide-vue-next'
import { choices, clearChoices, comparisonFacts, comparisonSkills, toggleChoice } from '../comparison'
import { selected, selectResume, resumes, options } from '../state'
import { beijingToday } from '../tracking'
import ApplicationChecks from './ApplicationChecks.vue'
import Modal from './Modal.vue'
import TrackAction from './TrackAction.vue'

const emit = defineEmits<{ close: [] }>()
const table = ref<HTMLTableElement>()
const differences = ref(false)
const today = beijingToday()
const columns = computed(() =>
  choices.value.map((entry, index) => {
    const facts = comparisonFacts(entry)
    const letter = 'ABC'[index]
    const deadline = entry.job.deadline
    return {
      entry,
      letter,
      facts,
      short: letter + ' · ' + facts.city,
      deadline: deadline || '未注明',
      past: !!deadline && deadline < today,
      skills: comparisonSkills(entry, selected.value?.skills ?? [], options.value?.skillDictionary),
    }
  }),
)

const fields = [
  ['city', '工作城市'],
  ['kind', '招聘类型'],
  ['pay', '薪资'],
  ['education', '学历'],
  ['experience', '工作经验'],
  ['deadline', '截止日'],
] as const
const rows = computed(() =>
  fields.map(([field, label]) => {
    const values = columns.value.map((col) => (field === 'deadline' ? col.deadline : col.facts[field]))
    return { field, label, values, same: new Set(values).size === 1 }
  }),
)
const canFilter = computed(() => columns.value.length > 1 && rows.value.some((r) => r.same))
const visibleRows = computed(() =>
  rows.value.filter((r) => !r.same || !canFilter.value || !differences.value),
)

async function remove(index: number) {
  toggleChoice(choices.value[index])
  await nextTick()
  const buttons = table.value?.querySelectorAll<HTMLButtonElement>('.remove-choice')
  if (buttons?.length) buttons[Math.min(index, buttons.length - 1)].focus()
}
</script>

<template>
  <Modal title="岗位对比" @close="emit('close')">
    <div class="compare-sheet">
      <div class="row wrap compare-tools">
        <label v-if="selected" class="row">
          <FileUser :size="16" />
          <select
            v-if="resumes.length"
            :value="selected.id"
            aria-label="岗位对比简历"
            @change="selectResume(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="r in resumes" :key="r.id" :value="r.id">{{ r.title }}</option>
            <option value="0">示例 · {{ options?.sample.title }}</option>
          </select>
          <span v-else>示例 · {{ selected.title }}</span>
        </label>
        <label v-if="canFilter" class="row">
          <input type="checkbox" v-model="differences" />
          隐藏相同的基本条件
        </label>
        <button class="link" type="button" @click="clearChoices">清空对比</button>
      </div>
      <p v-if="columns.length === 1" class="hint">关闭窗口后，可以从岗位详情再加入一个岗位。</p>
      <div class="compare-scroll" tabindex="0" role="region" aria-label="对比内容">
        <table ref="table" aria-label="岗位条件对比">
          <thead>
            <tr>
              <th scope="col">岗位</th>
              <th v-for="(col, i) in columns" :key="col.entry.key" scope="col">
                <div class="compare-heading">
                  <span class="letter">{{ col.letter }}</span>
                  <div>
                    <b>{{ col.entry.job.title }}</b>
                    <span>{{ col.entry.job.company }} · {{ col.facts.city }}</span>
                    <span v-if="col.entry.sample" class="demo-tag">示例</span>
                  </div>
                  <button
                    class="icon-btn remove-choice"
                    type="button"
                    :aria-label="'移除 ' + col.letter + ' ' + col.entry.job.title"
                    @click="remove(i)"
                  >
                    <X :size="17" />
                  </button>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in visibleRows"
              :key="row.field"
              class="basic"
              :class="{ different: !row.same }"
            >
              <th scope="row">{{ row.label }}</th>
              <td
                v-for="(col, i) in columns"
                :key="col.entry.key"
                :data-label="row.field === 'city' ? col.letter : col.short"
              >
                {{ row.values[i] }}
                <span v-if="row.field === 'deadline' && col.past" class="past">已过标注日期</span>
              </td>
            </tr>
            <tr>
              <th scope="row">简历已列</th>
              <td v-for="col in columns" :key="col.entry.key" :data-label="col.short">
                <div class="skill-tags listed">
                  <span v-for="skill in col.skills.listed" :key="skill">{{ skill }}</span>
                  <small v-if="!col.skills.listed.length">
                    {{ col.skills.unlisted.length ? '暂无重合' : '未识别到技能' }}
                  </small>
                </div>
              </td>
            </tr>
            <tr>
              <th scope="row">简历未列</th>
              <td v-for="col in columns" :key="col.entry.key" :data-label="col.short">
                <div class="skill-tags">
                  <span v-for="skill in col.skills.unlisted" :key="skill">{{ skill }}</span>
                  <small v-if="!col.skills.unlisted.length">{{
                    col.skills.listed.length ? '均已列出' : '未识别到技能'
                  }}</small>
                </div>
                <small>依据 · {{ col.skills.basis }}</small>
              </td>
            </tr>
            <tr>
              <th scope="row">投递条件</th>
              <td v-for="col in columns" :key="col.entry.key" :data-label="col.short">
                <ApplicationChecks :job="col.entry.job">
                  <small>未发现额外提示，请核对原文</small>
                </ApplicationChecks>
              </td>
            </tr>
            <tr>
              <th scope="row">信息来源</th>
              <td v-for="col in columns" :key="col.entry.key" :data-label="col.short">
                {{ col.facts.source }}
                <small v-if="col.facts.checked">
                  {{ col.entry.source === 'index' ? '最后观察' : '核对日期' }} {{ col.facts.checked }}
                </small>
                <details class="posting-copy">
                  <summary>{{ col.entry.source === 'index' ? '任职要求与职责' : '岗位描述' }}</summary>
                  <p v-if="col.entry.source === 'catalog'">{{ col.entry.job.description }}</p>
                  <template v-else>
                    <p>{{ col.entry.job.requirements || '未列出任职要求' }}</p>
                    <p>{{ col.entry.job.duties || '未列出岗位职责' }}</p>
                  </template>
                </details>
              </td>
            </tr>
            <tr>
              <th scope="row">下一步</th>
              <td v-for="col in columns" :key="col.entry.key" :data-label="col.short">
                <div class="row wrap">
                  <TrackAction
                    v-if="col.facts.target"
                    :target="col.facts.target"
                    @click="emit('close')"
                  />
                  <a
                    v-if="col.entry.link"
                    :href="col.entry.link"
                    class="link"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    招聘原文 <ExternalLink :size="14" />
                  </a>
                  <small v-if="!col.facts.target && !col.entry.link">
                    {{ col.entry.sample ? '仅供检索演示' : '无可用原文链接' }}
                  </small>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="hint compare-note">
        按加入时的岗位信息对照当前简历。技能可能是任选项或加分项，请核对原文。刷新页面或切换账号会清空对比。
      </p>
    </div>
  </Modal>
</template>

<style scoped>
.compare-tools {
  gap: 9px 24px;
  font-size: 13px;
  color: var(--body);
  margin-bottom: 12px;
}
.compare-tools label {
  cursor: pointer;
  min-width: 0;
  max-width: 100%;
}
.compare-tools .link {
  margin-left: auto;
  min-height: 30px;
}
select {
  max-width: min(100%, 280px);
  min-width: 0;
  padding: 6px 11px;
  background: white;
  border: 1px solid var(--line);
  border-radius: 8px;
}
input {
  margin: 0;
  width: 16px;
  height: 16px;
  accent-color: var(--primary);
}
.compare-scroll {
  overflow: auto;
  max-height: 62dvh;
  border: 1px solid var(--line);
  border-radius: 12px;
  scrollbar-width: thin;
  scroll-padding-top: 120px;
}
table {
  border-collapse: separate;
  border-spacing: 0;
  min-width: 0;
  table-layout: fixed;
}
th,
td {
  padding: 10px 14px;
  width: auto;
  vertical-align: top;
  border-bottom: 1px solid var(--line);
}
th:first-child {
  width: 108px;
}
th + th,
td {
  border-left: 1px solid var(--line);
}
th {
  color: var(--body);
}
thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #eff4ff;
  padding: 15px 14px;
}
tbody tr:last-child > * {
  border-bottom: 0;
}
.compare-heading {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 7px;
  font-weight: 400;
  line-height: 1.5;
}
.letter {
  background: #d9e5ff;
  color: #2349b0;
  font:
    650 13px/23px 'Segoe UI',
    sans-serif;
  width: 23px;
  text-align: center;
  border-radius: 7px;
}
.compare-heading b {
  display: block;
  color: var(--ink);
  font-size: 15px;
  margin-bottom: 3px;
}
.remove-choice {
  margin-top: -5px;
  color: var(--muted);
}
.demo-tag {
  display: inline-block;
  margin-left: 6px;
}
.different td {
  color: var(--ink);
  font-weight: 550;
}
.past {
  color: #a74c1b;
  font-size: 12px;
  display: inline-block;
  margin-left: 4px;
}
.skill-tags {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  font-size: 13px;
}
.skill-tags span {
  padding: 3px 8px;
  background: #f0f3f8;
  border-radius: 6px;
}
.listed span {
  background: #e3f7ee;
  color: #07694f;
}
small {
  display: block;
  font-size: 12px;
  color: var(--muted);
}
.skill-tags + small {
  margin-top: 6px;
}
.compare-sheet :deep(.application-checks) {
  margin: 0;
}
.compare-sheet :deep(.application-checks summary) {
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 4px;
  padding: 9px 10px;
}
.compare-sheet :deep(.check-labels) {
  grid-column: 1 / -1;
}
.compare-sheet :deep(.check-arrow) {
  grid-area: 1 / 2;
}
.posting-copy summary {
  color: var(--primary-hover);
  cursor: pointer;
  margin-top: 4px;
  font-size: 13px;
  padding: 3px 0;
}
.posting-copy p {
  font-size: 13px;
  white-space: pre-wrap;
  margin-top: 8px;
  line-height: 1.75;
}
td .row {
  gap: 8px 14px;
}
.compare-note {
  margin-top: 12px;
  font-size: 12px;
}
@media (max-width: 850px), (max-height: 575px) {
  thead th {
    position: static;
  }
  .compare-scroll {
    scroll-padding-top: 0;
  }
}
@media (max-width: 850px) {
  .compare-scroll {
    max-height: 55dvh;
  }
  table,
  thead,
  tbody,
  tr,
  td,
  th {
    display: block;
  }
  thead th:first-child {
    display: none;
  }
  th:first-child {
    width: auto;
  }
  th + th,
  td {
    border-left: 0;
  }
  th,
  td,
  thead th {
    padding: 9px 12px;
  }
  td {
    font-size: 13px;
  }
  .basic td,
  td:has(.skill-tags) {
    display: grid;
    grid-template-columns: minmax(70px, 30%) minmax(0, 1fr);
    column-gap: 8px;
    align-items: start;
  }
  td::before {
    display: block;
    content: attr(data-label);
    color: #355dba;
    font-size: 12px;
    font-weight: 550;
    margin-bottom: 4px;
    grid-row: span 2;
  }
  td .past {
    margin: 0;
  }
  tbody tr:last-child > *:not(:last-child) {
    border-bottom: 1px solid var(--line);
  }
}
</style>
