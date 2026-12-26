<script setup lang="ts">
import { Bookmark, MapPin } from 'lucide-vue-next'
import type { Result } from '../types'
import { salary } from '../api'
import CompanyTile from './CompanyTile.vue'
defineProps<{ item: Result; active: boolean }>()
</script>
<template>
  <button type="button" class="job-card" :aria-pressed="active" aria-controls="job-detail">
    <CompanyTile :company="item.job.company" />
    <span class="card-info">
      <span class="row between">
        <strong class="card-title">{{ item.job.title }}</strong>
        <span class="money" :class="{ undisclosed: item.job.salaryUnit === 'UNKNOWN' }">{{
          salary(item.job)
        }}</span>
      </span>
      <span class="row company-name">
        {{ item.job.company }}
        <span v-if="item.job.sample" class="demo-tag">示例</span>
        <span v-else-if="!item.job.sourceUrl" class="demo-tag">自建</span>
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
        ><MapPin :size="14" /><span>{{ item.job.city }}</span
        ><i />{{ item.job.jobType }}<i />{{
          item.job.education === '不限' ? '学历不限' : item.job.education
        }}</span
      >
      <span class="fit-badge">{{ item.match.total }}% 匹配</span>
    </span>
  </button>
</template>
