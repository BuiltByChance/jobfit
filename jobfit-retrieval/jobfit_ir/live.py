"""Read-only, request-driven reloads for the local job search server."""

from __future__ import annotations

import sqlite3
from bisect import bisect_left
from dataclasses import dataclass
from datetime import date
from threading import Lock

from .batches import Catalog
from .search import Index


@dataclass(frozen=True)
class Snapshot:
    index: Index
    details: dict
    deadlines: list[date]

    def token(self, day: date) -> str:
        return f"{self.details['revision']}:{self.details['id']}:{day.isoformat()}"

    def describe(self, day: date) -> dict:
        age = (day - date.fromisoformat(self.details["latest"])).days
        return {
            **self.details, "token": self.token(day), "today": day.isoformat(),
            "expired": bisect_left(self.deadlines, day), "stale": age >= self.details["days"],
        }


def build(store: Catalog, event: dict) -> Snapshot:
    batch = store.read(event["id"])
    info = {k: batch.meta[k] for k in (
        "source", "generation", "asOf", "days", "latest", "unknownDeadline")}
    info.update({k: event[k] for k in ("id", "at", "revision", "action", "summary")})
    deadlines = sorted(date.fromisoformat(j.deadline) for j in batch.jobs.values() if j.deadline)
    return Snapshot(Index(batch.jobs.values()), info, deadlines)


class LiveCatalog:
    """Only GET /meta can request a rebuild. Queries retain one immutable view."""

    def __init__(self, store: Catalog):
        self.store = store
        self._lock = Lock()
        self.current = self._latest(None)

    def _latest(self, previous: Snapshot | None) -> Snapshot:
        history = self.store.history(1)
        if not history:
            raise ValueError("尚未启用本机岗位批次")
        event = history[0]
        head = event["revision"], event["id"]
        if previous and head == (previous.details["revision"], previous.details["id"]):
            return previous
        candidate = build(self.store, event)
        if self.store.active() != head:
            raise ValueError("重建期间批次有变化，请重试")
        return candidate

    def refresh(self) -> tuple[Snapshot, bool]:
        # Serialize rebuilds, never take this lock on search/compare/openings requests.
        with self._lock:
            try:
                self.current = self._latest(self.current)
            except (ValueError, OSError, sqlite3.Error, KeyError, TypeError):
                return self.current, False
            return self.current, True
