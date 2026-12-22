import { shallowRef, watch } from 'vue'
import { months, salary } from './api'
import { localDate, originalLink, type LabHit } from './lab'
import { compareJobSkills, skillKey } from './skills'
import { user } from './state'
import { targetFor, targetForIndex } from './tracking'
import type { Job, SkillTerm } from './types'

export const comparisonLimit = 3

export type Choice = {
  key: string
  link?: string
  sample: boolean
} & ({ source: 'catalog'; job: Job } | { source: 'index'; job: LabHit['job'] })

// Keep just the job. Scores belong to a specific query or resume and go stale
// when a user changes either one while assembling the shortlist.
export function catalogChoice(job: Job): Choice {
  return {
    source: 'catalog',
    key: 'catalog:' + job.id,
    job,
    sample: job.sample,
    link: !job.sample && job.sourceUrl ? originalLink(job.sourceUrl) : undefined,
  }
}

export function indexChoice(job: LabHit['job'], sample: boolean): Choice {
  return {
    source: 'index',
    key: (sample ? 'example:' : 'index:') + job.id,
    job,
    sample,
    link: sample ? undefined : originalLink(job.url),
  }
}

export const choices = shallowRef<readonly Choice[]>([])

function choiceIndex(entry: Choice) {
  return choices.value.findIndex(
    (other) => other.key === entry.key || (!!entry.link && entry.link === other.link),
  )
}

export function hasChoice(entry: Choice) {
  return choiceIndex(entry) >= 0
}

export function clearChoices() {
  choices.value = []
}

export function toggleChoice(entry: Choice) {
  const current = choices.value
  const index = choiceIndex(entry)
  if (index >= 0) {
    choices.value = current.filter((_, i) => i !== index)
    return 'removed'
  }
  if (current.length >= comparisonLimit) return 'full'
  const snapshot: Choice =
    entry.source === 'catalog'
      ? { ...entry, job: { ...entry.job, skills: [...entry.job.skills] } }
      : { ...entry, job: { ...entry.job, cities: [...entry.job.cities] } }
  choices.value = [...current, snapshot]
  return 'added'
}

// No browser storage, no transfer of a shortlist to a different session.
watch(() => user.value?.id, clearChoices, { flush: 'sync' })

export function comparisonFacts(entry: Choice) {
  if (entry.source === 'catalog') {
    const job = entry.job
    return {
      city: job.city,
      kind: job.jobType,
      education: job.education || '学历未注明',
      experience: months(job.experienceMonths),
      pay: salary(job),
      source: entry.sample ? '示例岗位' : job.sourceName || (job.sourceUrl ? '公开岗位' : '自建岗位'),
      checked: job.checkedOn || '',
      target: targetFor(job),
    }
  }
  const job = entry.job
  return {
    city: job.cities.join('、') || '城市未注明',
    kind: job.kind,
    education: job.degree || '学历未注明',
    experience: '请核对原文',
    pay: '索引未收录薪资',
    source: entry.sample ? '本机检索 · 示例' : '本机检索',
    checked: localDate(job.seen),
    target: entry.link ? targetForIndex(job) : undefined,
  }
}

export function comparisonSkills(entry: Choice, skills: string[], terms?: SkillTerm[]) {
  if (entry.source === 'index') {
    const { mentions } = compareJobSkills(entry.job, skills, terms)
    return {
      listed: mentions.filter((m) => m.listed).map((m) => m.label),
      unlisted: mentions.filter((m) => !m.listed).map((m) => m.label),
      basis: '正文提及',
    }
  }
  // Keep the same alternatives as MatchEngine. A / B is a single skill group.
  const known = new Set(skills.map((s) => skillKey(s, terms)))
  const listed: string[] = []
  const unlisted: string[] = []
  for (const group of entry.job.skills) {
    const covered = group.split(' / ').some((s) => known.has(skillKey(s, terms)))
    if (covered) listed.push(group)
    else unlisted.push(group)
  }
  return { listed, unlisted, basis: '岗位标签' }
}
