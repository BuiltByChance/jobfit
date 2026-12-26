<script setup lang="ts">
import { computed } from 'vue'
import { Bookmark, MapPin } from 'lucide-vue-next'
import { beijingToday, findStage, stageNames, targetFor } from '../tracking'
import type { Result } from '../types'
import { salary } from '../api'
import CompanyTile from './CompanyTile.vue'
const props = defineProps<{ item: Result; active: boolean }>()
const stage = computed(() => findStage(targetFor(props.item.job)))
const expired = computed(() => props.item.job.deadline && props.item.job.deadline < beijingToday())
</script>
<template>
  <button type="button" class="job-card" :aria-pressed="active" aria-controls="job-detail">
    <CompanyTile :company="item.job.company" />
    <span class="card-info">
      <span class="row between">
        <strong class="card-title" :title="item.job.title">{{ item.job.title }}</strong>
        <span v-if="item.job.board" class="card-category">{{ item.job.category }}</span>
        <span v-else class="money" :class="{ undisclosed: item.job.salaryUnit === 'UNKNOWN' }">{{
          salary(item.job)
        }}</span>
      </span>
      <span class="row company-name">
        {{ item.job.company }}
        <span v-if="item.job.sample" class="demo-tag">示例</span>
        <span v-else-if="!item.job.sourceUrl" class="demo-tag">自建</span>
        <span v-if="expired" class="expiration-tag">已过截止日</span>
        <span v-if="stage" class="track-badge">{{ stageNames[stage] }}</span>
        <Bookmark
          v-if="item.saved"
          class="saved-flag"
          :size="14"
          fill="currentColor"
          aria-label="已收藏"
        />
        <span v-if="item.evidence?.length" class="card-relevance"
          >相关度 {{ item.relevance.toFixed(4) }}</span
        >
      </span>
    </span>
    <span class="card-foot row between">
      <span class="metadata"
        ><MapPin :size="14" /><span :title="item.job.city">{{ item.job.city || '城市未注明' }}</span
        ><i />{{ item.job.jobType }}<i />{{
          item.job.education === '不限' ? '学历不限' : item.job.education || '学历未注明'
        }}</span
      >
      <span v-if="item.match.total === null" class="fit-badge no-score">暂不评分</span>
      <span v-else class="fit-badge">{{ item.match.total }}% 匹配</span>
    </span>
  </button>
</template>
