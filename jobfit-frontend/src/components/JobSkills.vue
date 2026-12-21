<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FileCheck2, Check, Quote } from 'lucide-vue-next'
import { options, selected, selectResume, resumes } from '../state'
import { jobMentions } from '../skills'
import type { LabHit } from '../lab'

const props = defineProps<{ job: LabHit['job'] }>()
const mentions = computed(() =>
  jobMentions(props.job, selected.value?.skills ?? [], options.value?.skillDictionary),
)
const groups = computed(() => [
  { name: '简历已列', listed: true, words: mentions.value.filter((m) => m.listed) },
  { name: '简历未列', listed: false, words: mentions.value.filter((m) => !m.listed) },
])
const active = ref('')
const evidence = computed(() => mentions.value.find((m) => m.label === active.value))
watch([() => props.job.id, () => selected.value?.id], () => (active.value = ''))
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
      <template v-for="group in groups" :key="group.name">
        <div v-if="group.words.length" :class="['job-skill-row', { listed: group.listed }]">
          <span>{{ group.name }}</span>
          <div class="row wrap">
            <button
              v-for="m in group.words"
              :key="m.label"
              type="button"
              :aria-pressed="active === m.label"
              @click="active = active === m.label ? '' : m.label"
            >
              <Check v-if="group.listed" :size="13" />{{ m.label }}
            </button>
          </div>
        </div>
      </template>
      <div aria-live="polite">
        <div v-if="evidence" class="job-quote">
          <strong class="row"><Quote :size="13" />{{ evidence.field }} · {{ evidence.label }}</strong>
          <span
            >{{ evidence.before }}<mark>{{ evidence.word }}</mark
            >{{ evidence.after }}</span
          >
        </div>
      </div>
      <p class="hint">点技能看原文。岗位提到的技术可能是任选项或加分项，请结合上下文判断。</p>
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
}
</style>
