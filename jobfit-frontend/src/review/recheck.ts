import {
  draftText,
  extract,
  type Analysis,
  type AnalysisItem,
  type Materials,
  type ReviewSession,
} from './analysis'

type Finding = {
  status: AnalysisItem['status']
  quotes: string[]
  supplemental: boolean
}
type Requirement = { number: number; point: string }
type Pair = Requirement & {
  before: Finding
  after: Finding
  difference: 'status' | 'quotes' | 'same'
}
export type Comparison = {
  pairs: Pair[]
  priorOnly: Requirement[]
  currentOnly: Requirement[]
  ambiguous: number
}

// Only compare the submitted revision against its own source. Replacing either text
// in the preview starts a standalone analysis, so past quotes do not travel to another CV.
export function isRevision(previous: ReviewSession | undefined, copy: Materials) {
  return (
    !!previous &&
    previous.sent.posting === copy.posting &&
    previous.sent.source === copy.source &&
    previous.sent.resume !== copy.resume &&
    draftText(previous) === copy.resume
  )
}

const identify = (row: AnalysisItem) => JSON.stringify([row.target.number, row.point])
const label = (row: AnalysisItem): Requirement => ({ number: row.target.number, point: row.point })
function describe(row: AnalysisItem, resume: string): Finding {
  return {
    status: row.status,
    quotes: row.evidence.map((ref) => extract(resume, ref)),
    supplemental: !!row.localEvidence,
  }
}

// Results can be in any order and there may be fewer than five. Match a point
// only to a unique, literal quote from the same sentence of the unchanged job.
export function compareFindings(
  previous: ReviewSession,
  sent: Materials,
  report: Analysis,
): Comparison | undefined {
  if (
    !isRevision(previous, sent) ||
    previous.report.model !== report.model ||
    previous.report.version !== report.version
  )
    return
  const old = previous.report.advice.items
  const current = report.advice.items
  const comparison: Comparison = { pairs: [], priorOnly: [], currentOnly: [], ambiguous: 0 }
  for (const id of new Set([...current, ...old].map(identify))) {
    const prior = old.filter((item) => identify(item) === id)
    const now = current.filter((item) => identify(item) === id)
    if (prior.length > 1 || now.length > 1) {
      comparison.ambiguous++
      continue
    }
    if (!prior.length) {
      comparison.currentOnly.push(label(now[0]))
      continue
    }
    if (!now.length) {
      comparison.priorOnly.push(label(prior[0]))
      continue
    }
    const before = describe(prior[0], previous.sent.resume)
    const after = describe(now[0], sent.resume)
    const difference =
      before.status !== after.status
        ? 'status'
        : before.supplemental !== after.supplemental ||
            JSON.stringify(before.quotes) !== JSON.stringify(after.quotes)
          ? 'quotes'
          : 'same'
    comparison.pairs.push({ ...label(now[0]), before, after, difference })
  }
  return comparison
}
