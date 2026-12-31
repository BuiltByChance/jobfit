import type { Job, Resume } from '../types'
import type { Comparison } from './recheck'
import { maskForAnalysis, needsMasking } from './privacy'

type Release = { model: string; version: string; digest?: string }
export type Access = Release & { available: boolean; remaining: number }
export type Materials = { resume: string; posting: string; source: 'summary' | 'description' }
export type Reference = { number: number; start: number; end: number }
export const findingLabels = {
  direct: '有实践描述',
  related: '有相关线索',
  boundary: '需核对表述',
  missing: '暂未找到依据',
} as const
export type FindingStatus = keyof typeof findingLabels
const actions = ['join', 'keep', 'method', 'result', 'verify', 'scope', 'task', 'skip'] as const
export type AnalysisItem = {
  localEvidence?: boolean
  status: FindingStatus
  target: Reference
  point: string
  evidence: Reference[]
  action: (typeof actions)[number]
  tip: string
}
export type Analysis = Release & {
  remaining: number
  advice: { items: AnalysisItem[]; omitted: number }
}
export type ReviewSession = {
  sent: Materials
  report: Analysis
  edits: Record<number, string>
  merged?: number[][]
  comparison?: Comparison
}
export const MAX_CV = 16000
export const MAX_JD = 12000

export function storedResume(cv: Resume) {
  // The scoring example never belongs in a request made on behalf of a real applicant.
  if (!cv.id) return ''
  return [
    cv.targetRole && '求职方向　' + cv.targetRole,
    cv.education && '学历　' + cv.education,
    cv.experienceMonths > 0 && '相关经历　' + cv.experienceMonths + ' 个月',
    cv.skills.length && '技能　' + cv.skills.join('、'),
    cv.projectText,
  ]
    .filter(Boolean)
    .join('\n')
}

function summary(job: Job) {
  // A board entry has provenance, not the original job description. Do not include external
  // links, employer identity, dates, pay or contact details from the listing.
  const evidence = job.description
    .split('\n')
    .filter((s) => /^(任职要求|岗位职责|职位名称)提到　/u.test(s))
  // Do not make the title itself look like a requirement. It may even contain multiple sentences.
  if (!evidence.length && !job.skills.length) return ''
  return [
    '职位　' + job.title,
    job.jobType && '类型　' + job.jobType,
    job.education && '学历　' + job.education,
    ...evidence,
    !evidence.length && job.skills.length && '技能标签　' + job.skills.join('、'),
  ]
    .filter(Boolean)
    .join('\n')
}

export function makePreview(job: Job, cv: Resume, localText: string, posting: string): Materials {
  const isSummary = !posting && (!!job.board || !job.description.trim())
  return {
    resume: maskForAnalysis(localText || storedResume(cv)),
    posting: maskForAnalysis(posting || (isSummary ? summary(job) : job.description)),
    source: isSummary ? 'summary' : 'description',
  }
}

export function sanitize(materials: Materials): Materials {
  return {
    resume: maskForAnalysis(materials.resume),
    posting: maskForAnalysis(materials.posting),
    source: materials.source,
  }
}

// Preserve punctuation, spaces, blank lines and UTF-16 offsets to reconstruct a local draft.
// Keep in sync with ReviewInput.split. Refuse mismatches instead of linking the wrong sentence.
export function sections(text: string): Reference[] {
  const result: Reference[] = []
  for (const m of text.matchAll(/[^\n。；！？!?;]+[。；！？!?;]*/gu)) {
    const start = m.index + m[0].length - m[0].trimStart().length
    const end = m.index + m[0].trimEnd().length
    if (start < end) result.push({ number: result.length + 1, start, end })
  }
  return result
}
export const extract = (text: string, ref: Reference) => text.slice(ref.start, ref.end)

// Ignore our redaction markers only for the presence check. Never change the preview or
// require a dictionary match for user-provided responsibilities, including non-IT work.
const withoutMasks = (text: string) => text.replace(/［已隐去］|\[(?:邮箱|证件号|手机号)已隐藏\]/gu, '')
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text)

export function lacksJobContent({ posting, source }: Materials) {
  const text = withoutMasks(posting)
  if (!hasWords(text)) return true
  const lines = text
    .split(/[\n。；;！!？?]/u)
    .map((s) => s.trim())
    .filter(hasWords)
  const board =
    source === 'summary' || (lines.length >= 2 && lines.some((line) => /^职位\s/u.test(line)))
  return (
    board &&
    lines.every(
      (line) =>
        /^(?:职位|类型|学历)(?:\s+.*)?$/u.test(line) ||
        /^(?:(?:任职要求|岗位职责|职位名称)提到|技能标签)[、，,\s]*$/u.test(line),
    )
  )
}

export function problem(copy: Materials) {
  if (!copy.resume.trim() || !copy.posting.trim()) return '请先填写简历和岗位两份材料。'
  if (copy.resume.length > MAX_CV || copy.posting.length > MAX_JD)
    return '预览超过字数限制，请自行精简。系统不会截断或发送超长内容。'
  if (needsMasking(copy.resume) || needsMasking(copy.posting))
    return '请重新遮盖或手动删除联系方式、身份信息和异常字符。'
  if (!hasWords(withoutMasks(copy.resume))) return '请在简历中保留可供核对的经历或技能。'
  if (lacksJobContent(copy)) return '缺少可核对的岗位内容，请补充岗位职责或任职要求。'
  const cv = sections(copy.resume).length
  const job = sections(copy.posting).length
  if (!cv || !job || cv > 320 || job > 240) return '请检查材料。简历最多 320 句，岗位最多 240 句。'
  return ''
}
export function requestFor(copy: Materials, confirmed: boolean) {
  if (!confirmed || problem(copy)) throw new Error('请先检查脱敏预览并确认本次发送')
  return { resume: copy.resume, posting: copy.posting, source: copy.source, confirmed: true }
}

function correct(ref: Reference, parts: Reference[]) {
  const part = parts[ref?.number - 1]
  return !!part && part.number === ref.number && ref.start === part.start && ref.end === part.end
}

export function reviewLimit(version: string) {
  return ['analysis6', 'analysis7', 'analysis10'].includes(version) ? 8 : 5
}

export function reviewVersion(release: Release) {
  return release.digest ? [release.model, release.version, release.digest].join('/') : undefined
}

export function versionLabel(release: Release) {
  const number = /^analysis([0-9]+)$/.exec(release.version)?.[1]
  return number ? `提示词第 ${number} 版` : release.version
}

export function sameRelease(left: Release, right: Release) {
  return left.model === right.model && left.version === right.version && left.digest === right.digest
}

export function matchesPreview(result: Analysis, sent: Materials, access: Access) {
  const report = result?.advice
  if (
    !report ||
    !Array.isArray(report.items) ||
    !report.items.length ||
    !Number.isInteger(report.omitted) ||
    report.omitted < 0 ||
    report.omitted + report.items.length > reviewLimit(access.version) ||
    !sameRelease(result, access)
  )
    return false
  const cv = sections(sent.resume)
  const job = sections(sent.posting)
  return report.items.every((item) => {
    if (
      !item ||
      !Object.hasOwn(findingLabels, item.status) ||
      !actions.includes(item.action) ||
      !correct(item.target, job) ||
      typeof item.point !== 'string' ||
      !item.point.trim() ||
      !extract(sent.posting, item.target).includes(item.point) ||
      typeof item.tip !== 'string' ||
      !item.tip.trim() ||
      !Array.isArray(item.evidence) ||
      item.evidence.length > 4 ||
      (item.status === 'missing') !== !item.evidence.length
    )
      return false
    return item.evidence.every(
      (ref, i) => correct(ref, cv) && (!i || ref.number > item.evidence[i - 1].number),
    )
  })
}

export function draftText(session: ReviewSession) {
  const original = session.sent.resume
  const refs = sections(original)
  const lines: string[] = []
  let i = 0,
    offset = 0
  for (const line of original.split('\n')) {
    const end = offset + line.length
    let rendered = '',
      removed = false
    while (i < refs.length && refs[i].start < end) {
      const part = refs[i++]
      const value = session.edits[part.number]
      if (value === '') removed = true
      rendered += original.slice(offset, part.start) + (value ?? extract(original, part))
      offset = part.end
    }
    rendered += original.slice(offset, end)
    // Remove lines emptied by a merge. Keep the user's own indentation and blank lines.
    if (!removed || rendered.trim()) lines.push(rendered)
    offset = end + 1
  }
  return lines.join('\n')
}
