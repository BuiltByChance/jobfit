"""Paginated local change summaries. Do not send old or new JD text."""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass

from .batches import Batch, FIELD_NAMES, Plan
from .corpus import Job

LIMIT = 5
STATES = ("added", "updated", "removed")


def normalize(text: str) -> str:
    return unicodedata.normalize("NFKC", text).casefold()


def label(job: Job, name: str) -> str:
    value = getattr(job, name)
    return ("、".join(value) if isinstance(value, tuple) else value) or "未注明"


@dataclass(frozen=True)
class Row:
    terms: str
    data: dict


class Changes:
    def __init__(self, previous: Batch, plan: Plan):
        self.rows = {state: [] for state in STATES}
        self.reasons = set(plan.summary["reasons"])
        for change in plan.changes:
            job = change.job
            terms = [job.title, job.company, *job.cities]
            highlights = []
            for field in change.fields:
                name = FIELD_NAMES[field]
                if field in ("duties", "requirements", "url"):
                    highlights.append(f"{name}有调整")
                else:
                    old, new = label(previous.jobs[job.id], field), label(job, field)
                    if field in ("title", "company", "cities"):
                        terms.append(old)
                    highlights.append(f"{name} {old} → {new}")
            self.rows[change.state].append(Row(normalize(" ".join(terms)), {
                "id": job.id, "company": job.company, "title": job.title, "cities": job.cities,
                "kind": job.kind, "url": job.url, "deadline": job.deadline, "seen": job.seen,
                "changes": highlights, "reason": change.reason,
            }))
        # Exits are historical records. They must never become search candidates.
        self.searchable = {kind: frozenset(row.data["id"] for row in self.rows[kind])
                           for kind in ("added", "updated") if self.rows[kind]}

    def page(self, params: dict) -> dict:
        if set(params) - {"state", "query", "page", "reason"}:
            raise ValueError("明细查询字段有误")
        state, page = params.get("state"), params.get("page", 1)
        query, reason = params.get("query", ""), params.get("reason", "")
        if (state not in STATES or type(page) is not int or page < 1
                or not isinstance(query, str) or len(query) > 80 or not isinstance(reason, str)
                or (reason and (state != "removed" or reason not in self.reasons))):
            raise ValueError("请核对明细查询条件")
        words = normalize(query).split()
        matches = [r.data for r in self.rows[state]
                   if (not reason or r.data["reason"] == reason) and all(w in r.terms for w in words)]
        start = (page - 1) * LIMIT
        if start and start >= len(matches):
            raise ValueError("没有这一页")
        return {"state": state, "page": page, "pageSize": LIMIT, "total": len(matches),
                "items": matches[start:start + LIMIT]}
