<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import {
  Bookmark,
  ArrowUpRight,
  MapPin,
  BriefcaseBusiness,
  GraduationCap,
  CalendarDays,
  FileUser,
  ChevronDown,
  ArrowLeft,
  Clock3,
  Search,
  ListChecks,
  Sparkles,
  ChevronRight,
} from 'lucide-vue-next'
import type { Result, Resume } from '../types'
import { salary, months } from '../api'
import { originalLink } from '../lab'
import { authRevision, selectResume, resumes, options, dialog, user } from '../state'
import CompanyTile from './CompanyTile.vue'
import ApplicationChecks from './ApplicationChecks.vue'
import MatchBridge from './MatchBridge.vue'
import ResumeComparison from './ResumeComparison.vue'
import CompareAction from './CompareAction.vue'
import { catalogChoice } from '../comparison'
import TrackAction from './TrackAction.vue'
import { targetFor } from '../tracking'
const props = defineProps<{ item: Result; resume: Resume; saving: boolean; separate?: boolean }>()
const emit = defineEmits<{ save: []; back: [] }>()
const job = computed(() => props.item.job)
const source = computed(() => (job.value.sourceUrl ? originalLink(job.value.sourceUrl) : undefined))
const comparing = ref(false)
const reviewing = ref<'local' | 'analysis'>()
const EvidenceReview = defineAsyncComponent(() => import('./EvidenceReview.vue'))
watch([job, () => props.resume, authRevision, user, () => options.value?.board?.batch], () => {
  reviewing.value = undefined
})
const alternatives = computed(() => {
  if (!user.value || !options.value || !resumes.value.length) return []
  return [...resumes.value, options.value.sample].filter((r) => r.id !== props.resume.id)
})
watch([() => job.value.id, () => props.resume.id, authRevision, user], () => {
  comparing.value = false
})
const past = computed(() => {
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  return !!job.value.deadline && job.value.deadline < date
})
</script>
<template>
  <article id="job-detail" class="surface job-detail" tabindex="-1">
    <button class="mobile-back plain" @click="emit('back')"><ArrowLeft :size="17" />返回岗位列表</button>
    <p v-if="separate" class="focus-note">正在查看列表当前页之外的岗位。选择列表中的岗位可切换详情。</p>
    <div class="detail-heading">
      <CompanyTile :company="job.company" />
      <div class="detail-title">
        <h2>{{ job.title }}</h2>
        <div class="row company-line">
          <b>{{ job.company }}</b><span v-if="job.industry">{{ job.industry }}</span
          ><span>{{ job.category }}</span
          ><span v-if="job.sample" class="demo-tag">示例岗位</span
          ><span v-else-if="!job.sourceUrl" class="demo-tag">自建岗位</span>
        </div>
      </div>
      <a
        v-if="job.board && source"
        class="primary job-source"
        :href="source"
        target="_blank"
        rel="noopener noreferrer"
      >
        查看招聘原文<ArrowUpRight :size="16" />
      </a>
      <strong v-else class="money" :class="{ undisclosed: job.salaryUnit === 'UNKNOWN' }">{{
        salary(job)
      }}</strong>
    </div>
    <div class="detail-info row between">
      <div class="facts">
        <span><MapPin />{{ job.city || '城市未注明' }}</span>
        <span><BriefcaseBusiness />{{ job.jobType }}</span>
        <span
          ><GraduationCap />{{
            job.education === '不限' ? '学历不限' : job.education || '学历未注明'
          }}</span
        >
        <span v-if="!job.board"><Clock3 />{{ months(job.experienceMonths) }}</span>
        <span v-else-if="past" class="past"><CalendarDays />已过标注截止日</span>
      </div>
      <div class="row wrap detail-actions">
        <CompareAction :entry="catalogChoice(job)" />
        <TrackAction :target="targetFor(job)" />
        <button
          class="outline save-job"
          :aria-pressed="item.saved"
          :disabled="saving"
          :title="item.saved ? '取消收藏' : '收藏当前岗位'"
          @click="emit('save')"
        >
          <Bookmark :size="16" :fill="item.saved ? 'currentColor' : 'none'" />{{
            item.saved ? '已收藏' : '收藏'
          }}
        </button>
      </div>
    </div>
    <details v-if="item.evidence?.length" :key="job.id" class="score-details">
      <summary>
        <strong>BM25F 相关度 {{ item.relevance.toFixed(4) }}</strong>
        <span>查看 {{ item.evidence.length }} 个词的得分</span>
      </summary>
      <p>相关度反映查询词与岗位内容的关系。下方的匹配度按简历单独计算。</p>
      <ul>
        <li v-for="term in item.evidence" :key="term.token">
          <b>{{ term.token }}</b>
          <span>{{
            Object.entries(term.fields)
              .map(([field, n]) => field + ' × ' + n)
              .join(' · ')
          }}</span>
          <strong>+{{ term.contribution.toFixed(4) }}</strong>
          <small
            >在 {{ term.document_frequency }} 个岗位出现 · IDF {{ term.idf.toFixed(3) }} · 加权归一化词频
            {{ term.adjusted_tf.toFixed(3) }}</small
          >
        </li>
      </ul>
      <p>各词贡献相加得到总分，显示值已四舍五入。只宜比较同一次查询中的岗位。</p>
    </details>
    <div v-else-if="item.hits?.length" class="search-hits row wrap" aria-label="搜索命中">
      <span class="row"><Search :size="14" />搜索命中</span>
      <span v-for="hit in item.hits" :key="hit.term" class="hit">
        {{ hit.field }}<b>{{ hit.text }}</b>
        <small v-if="hit.term.toLowerCase() !== hit.text.toLowerCase()">（{{ hit.term }}）</small>
      </span>
    </div>
    <div class="section-title row between">
      <h3>匹配分析</h3>
      <div class="resume-toggle row">
        <label v-if="resumes.length" class="select-inline">
          <FileUser :size="16" />
          <select
            aria-label="选择匹配简历"
            :value="resume.id"
            @change="selectResume(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="r in resumes" :key="r.id" :value="r.id">{{ r.title }}</option>
            <option value="0">示例 · {{ options?.sample.title }}</option></select
          ><ChevronDown :size="14" />
        </label>
        <span v-else class="row"><FileUser :size="16" />示例 · {{ resume.title }}</span>
        <RouterLink to="/resumes" class="link">{{
          resumes.length ? '管理简历' : '用我的简历'
        }}</RouterLink>
      </div>
    </div>
    <MatchBridge
      :item="item"
      :resume="resume"
      :can-compare="!!alternatives.length && !saving && item.match.total !== null"
      @rules="dialog = 'rules'"
      @compare="comparing = true"
    />
    <div v-if="!job.sample" class="detail-review-actions">
      <button class="review-entry" aria-haspopup="dialog" @click="reviewing = 'local'">
        <ListChecks :size="18" /><strong>差距分析与修改建议</strong><ChevronRight :size="16" />
      </button>
      <button class="review-entry-ai" aria-haspopup="dialog" @click="reviewing = 'analysis'">
        <Sparkles :size="18" /><strong>AI 对照整份简历</strong><ChevronRight :size="16" />
      </button>
    </div>
    <EvidenceReview
      v-if="reviewing"
      :job="job"
      :resume="resume"
      :start-analysis="reviewing === 'analysis'"
      @close="reviewing = undefined"
    />
    <ResumeComparison
      v-if="comparing && alternatives.length"
      :job="job"
      :base="resume"
      :choices="alternatives"
      @close="comparing = false"
    />
    <ApplicationChecks v-if="!job.board" :job="job" />
    <div class="section-title">
      <h3>{{ job.board ? '技能出处' : '岗位描述' }}</h3>
    </div>
    <p class="description">{{ job.description }}</p>
    <div class="source-info">
      <div>
        <div v-if="job.sourceUrl" class="row wrap">
          <span>来源于 {{ job.sourceName }}</span
          ><span v-if="job.checkedOn">{{
            job.board ? '最近观察 ' + job.checkedOn : job.checkedOn + ' 核对'
          }}</span>
        </div>
        <span v-else class="hint">{{
          job.sample
            ? '此岗位为虚构示例，用于体验和测试，无投递入口。'
            : '此岗位由本站管理员录入，信息未经外部来源核对。'
        }}</span>
        <p v-if="job.deadline" class="row" :class="{ past }">
          <CalendarDays :size="14" />{{ past ? '已过标注截止日' : '标注截止日' }} {{ job.deadline }}
        </p>
        <p v-else-if="job.sourceUrl">招聘状态请以原页面为准</p>
      </div>
      <a
        v-if="source && !job.board"
        class="primary"
        :href="source"
        target="_blank"
        rel="noopener noreferrer"
        >查看原岗位<ArrowUpRight :size="17"
      /></a>
    </div>
  </article>
</template>
