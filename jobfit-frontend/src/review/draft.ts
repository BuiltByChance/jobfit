import { extract, sections, type Reference, type ReviewSession } from './analysis'

export function restoreChange(session: ReviewSession, number: number): ReviewSession {
  const ids = session.merged?.find((group) => group.includes(number)) ?? [number]
  const edits = { ...session.edits }
  for (const id of ids) delete edits[id]
  return { ...session, edits, merged: session.merged?.filter((group) => !group.includes(number)) }
}

export function saveChange(session: ReviewSession, lines: Reference[], replacement: string) {
  const value = replacement.trim()
  if (!value || !lines.length) return session
  const clean = restoreChange(session, lines[0].number)
  const ids = lines.map((line) => line.number)
  if (ids.length === 1 && value === extract(session.sent.resume, lines[0])) return clean
  if (ids.length > 1) {
    clean.merged = [...(clean.merged ?? []), ids]
    for (const id of ids.slice(1)) clean.edits[id] = ''
  }
  // A merge is still a change if the user elects to keep just its first sentence.
  clean.edits[ids[0]] = value
  return clean
}

// Highlight the edited span. Compare full code points so a changed emoji remains intact.
export function changedSpan(before: string, after: string) {
  const a = Array.from(before),
    b = Array.from(after)
  const n = Math.min(a.length, b.length)
  let start = 0,
    tail = 0
  while (start < n && a[start] === b[start]) start++
  while (start + tail < n && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return {
    prefix: a.slice(0, start).join(''),
    removed: a.slice(start, a.length - tail).join(''),
    added: b.slice(start, b.length - tail).join(''),
    suffix: a.slice(a.length - tail).join(''),
  }
}

export function changes(session: ReviewSession) {
  const original = session.sent.resume
  const parts = sections(original)
  return parts.flatMap((ref) => {
    const after = session.edits[ref.number]
    if (!after) return []
    const ids = session.merged?.find((group) => group[0] === ref.number) ?? [ref.number]
    const before = ids.map((n) => extract(original, parts[n - 1])).join('\n')
    return [{ ref, ids, ...changedSpan(before, after) }]
  })
}
