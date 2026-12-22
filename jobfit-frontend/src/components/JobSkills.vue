<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FileCheck2, Check, Quote, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { options, selected, selectResume, resumes } from '../state'
import { compareJobSkills } from '../skills'
import type { LabHit } from '../lab'

const props = defineProps<{ job: LabHit['job'] }>()
const comparison = computed(() =>
  compareJobSkills(props.job, selected.value?.skills ?? [], options.value?.skillDictionary),
)
const mentions = computed(() => comparison.value.mentions)
const groups = computed(() => [
  { name: '简历已列', listed: true, words: mentions.value.filter((m) => m.listed) },
  { name: '简历未列', listed: false, words: mentions.value.filter((m) => !m.listed) },
])
const active = ref('')
const index = ref(0)
const quotes = computed(() => mentions.value.find((m) => m.label === active.value)?.quotes ?? [])
const evidence = computed(() => quotes.value[index.value])
function toggle(label: string) {
  index.value = 0
  active.value = active.value === label ? '' : label
}
watch([() => props.job.id, () => selected.value?.id, comparison], () => {
  active.value = ''
  index.value = 0
})
</script>
<template>
  <div
    v-if="selected && options?.skillDictionary?.length"
    class="job-skills"
    role="group"
    aria-label="岗位技能对照"
  >
    <div class="row between wrap">
      <h3 class="row"><FileCheck2 :size="17" />技能对照</h3>
      <select
        v-if="resumes.length"
        :value="selected.id"
        aria-label="对照简历"
        @change="selectResume(Number(($event.target as HTMLSelectElement).value))"
      >
        <option v-for="r in resumes" :key="r.id" :value="r.id">{{ r.title }}</option>
        <option value="0">示例 · {{ options.sample.title }}</option>
      </select>
      <span v-else class="hint">示例 · {{ selected.title }}</span>
    </div>
    <template v-if="mentions.length">
      <div v-if="comparison.resumeCount" class="skill-counts" aria-live="polite">
        <span
          >简历中的 {{ comparison.resumeCount }} 项技能，岗位提到
          <b>{{ comparison.sharedCount }} 项</b></span
        >
        <span
          >岗位中的 {{ mentions.length }} 项技能，简历列出 <b>{{ comparison.sharedCount }} 项</b></span
        >
      </div>
      <p v-else class="hint">简历暂无词表能识别的技能标签，先查看岗位提到了哪些技术。</p>
      <template v-for="group in groups" :key="group.name">
        <div v-if="group.words.length" :class="['job-skill-row', { listed: group.listed }]">
          <span>{{ group.name }}</span>
          <div class="row wrap">
            <button
              v-for="m in group.words"
              :key="m.label"
              type="button"
              :aria-pressed="active === m.label"
              @click="toggle(m.label)"
            >
              <Check v-if="group.listed" :size="13" />{{ m.label }}
            </button>
          </div>
        </div>
      </template>
      <div aria-live="polite">
        <div v-if="evidence" class="job-quote">
          <div class="row between wrap">
            <strong class="row"><Quote :size="13" />{{ evidence.field }} · {{ active }}</strong>
            <div v-if="quotes.length > 1" class="quote-pages row">
              <button type="button" aria-label="上一处原文" :disabled="index === 0" @click="index--">
                <ChevronLeft :size="16" />
              </button>
              <span>{{ index + 1 }} / {{ quotes.length }}</span>
              <button
                type="button"
                aria-label="下一处原文"
                :disabled="index === quotes.length - 1"
                @click="index++"
              >
                <ChevronRight :size="16" />
              </button>
            </div>
          </div>
          <span
            >{{ evidence.before }}<mark>{{ evidence.word }}</mark
            >{{ evidence.after }}</span
          >
        </div>
      </div>
      <details
        v-if="comparison.resumeOnly.length || comparison.unknown.length"
        :key="selected.id"
        class="other-skills"
      >
        <summary>其他简历标签（{{ comparison.resumeOnly.length + comparison.unknown.length }}）</summary>
        <p v-if="comparison.resumeOnly.length">
          岗位正文未识别到　{{ comparison.resumeOnly.join('、') }}
        </p>
        <p v-if="comparison.unknown.length">词表外，未计入对照　{{ comparison.unknown.join('、') }}</p>
      </details>
      <p class="hint">
        只统计词表可识别的技能，别名合并。点技能查原文，留意任选项和加分项。数量不代表应聘资格。
      </p>
    </template>
    <p v-else class="hint">岗位正文中未识别到词表里的技能，请查看下方要求或招聘原文。</p>
  </div>
</template>
<style scoped>
.job-skills {
  margin-top: 20px;
  padding: 15px 17px;
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow-wrap: anywhere;
}
.job-skills h3 svg {
  color: var(--primary);
}
.job-skills select {
  max-width: min(100%, 250px);
  padding: 6px 10px;
  font-size: 13px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: white;
}
.skill-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 20px;
  margin-top: 13px;
  padding: 10px 12px;
  font-size: 13px;
  color: var(--body);
  background: #f5f8fd;
  border-radius: 8px;
}
.skill-counts b {
  color: #284caa;
  white-space: nowrap;
}
.job-skill-row {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 10px;
  margin-top: 12px;
  font-size: 13px;
  color: var(--body);
}
.job-skill-row > span {
  padding-top: 4px;
}
.job-skill-row .row {
  gap: 6px;
}
.job-skill-row button {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  padding: 4px 9px;
  border-radius: 6px;
  background: #f2f4f8;
  font-size: 13px;
  color: #465470;
}
.job-skill-row.listed button {
  background: #e8f8f1;
  color: #087355;
}
.job-skill-row button:hover {
  box-shadow: inset 0 0 0 1px currentColor;
}
.job-skill-row button[aria-pressed='true'] {
  background: #305de0;
  color: white;
}
.job-quote {
  border-left: 3px solid #83a1f7;
  background: #f4f7ff;
  margin-top: 14px;
  padding: 10px 13px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--body);
  border-radius: 0 7px 7px 0;
}
.job-quote strong {
  color: #325aba;
  font-size: 12px;
  margin-bottom: 4px;
}
.job-quote mark {
  background: #ffe7a2;
  color: #623d00;
  padding: 1px 2px;
  border-radius: 3px;
}
.quote-pages {
  gap: 6px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.quote-pages button {
  display: grid;
  place-items: center;
  padding: 7px;
  background: white;
  color: #214bb3;
  border-radius: 6px;
}
.quote-pages button:disabled {
  color: #7e8da4;
}
.other-skills {
  color: var(--body);
  margin-top: 12px;
  font-size: 13px;
}
.other-skills summary {
  width: fit-content;
  cursor: pointer;
  color: #36599c;
}
.job-skills p {
  margin-top: 11px;
  font-size: 12.5px;
}
@media (max-width: 500px) {
  .job-skill-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 5px;
  }
  .job-skills {
    padding: 13px;
  }
  .job-skills select {
    width: 100%;
    max-width: 100%;
  }
  .quote-pages button {
    padding: 12px;
  }
}
</style>
