"""Immutable local job batches. A single committed event selects the live batch."""

from __future__ import annotations

import hashlib
import io
import json
import sqlite3
import tempfile
import zlib
from collections import Counter
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

from .corpus import Job, records
from .prepare import BEIJING, observation, prepare
from .radar import DEFAULT_HOME, MAX_MANIFEST, parse

SCHEMA = """
CREATE TABLE IF NOT EXISTS batch (
    id TEXT PRIMARY KEY,
    meta TEXT NOT NULL,
    documents BLOB NOT NULL,
    excluded BLOB NOT NULL,
    created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS activation (
    revision INTEGER PRIMARY KEY,
    target TEXT NOT NULL REFERENCES batch(id),
    action TEXT NOT NULL,
    created TEXT NOT NULL,
    summary TEXT NOT NULL
);
"""
OBSERVATIONS = {"seen", "text_seen"}
TRACKED = tuple(name for name in Job.__slots__ if name not in OBSERVATIONS | {"id"})
ABSENT = "本批技术校招和实习中未见此 ID"
FIELD_NAMES = {"title": "标题", "kind": "类型", "company": "公司", "cities": "城市",
               "duties": "职责", "requirements": "要求", "skills": "技能", "family": "职类",
               "degree": "学历", "url": "链接", "deadline": "截止日"}


def now() -> str:
    return datetime.now(BEIJING).isoformat(timespec="seconds")


def today() -> date:
    return datetime.now(BEIJING).date()


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def encode(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


@dataclass(frozen=True)
class Batch:
    key: str
    meta: dict
    jobs: dict[str, Job]
    excluded: dict[str, str]


@dataclass(frozen=True)
class Change:
    state: str
    job: Job
    fields: tuple[str, ...] = ()
    reason: str = ""


@dataclass(frozen=True)
class Plan:
    revision: int
    previous: str | None
    target: str
    summary: dict
    changes: list[Change]

    @property
    def large_removal(self):
        return not self.summary.get("recovery") and self.summary["removed"] * 4 > self.summary["before"]


def compare(revision: int, old: Batch | None, new: Batch) -> Plan:
    """One row per source ID. Observation-only updates never inflate edits."""
    before = old.jobs if old else {}
    changes = []
    fields, exits = Counter(), Counter()
    recent = same = 0
    for key, job in new.jobs.items():
        prior = before.get(key)
        if prior is None:
            changes.append(Change("added", job))
        elif job == prior:
            same += 1
        else:
            edited = tuple(f for f in TRACKED if getattr(prior, f) != getattr(job, f))
            if edited:
                changes.append(Change("updated", job, edited))
                fields.update(edited)
            else:
                recent += 1
    for key, job in before.items():
        if key not in new.jobs:
            reason = new.excluded.get(key, ABSENT)
            exits[reason] += 1
            changes.append(Change("removed", job, reason=reason))
    counts = Counter(c.state for c in changes)
    summary = {
        "before": len(before), "total": len(new.jobs), "added": counts["added"],
        "updated": counts["updated"], "observed": recent, "same": same,
        "removed": counts["removed"], "reasons": dict(exits), "fields": dict(fields),
    }
    return Plan(revision, old.key if old else None, new.key, summary, changes)


def _verified_meta(key: str, text: str) -> dict:
    if digest(text.encode())[:20] != key:
        raise ValueError("批次信息校验失败")
    return json.loads(text)


def _unpack(blob: bytes, expected: str) -> bytes:
    try:
        raw = zlib.decompress(blob)
    except zlib.error:
        raise ValueError("批次文件损坏") from None
    if digest(raw) != expected:
        raise ValueError("批次内容校验失败")
    return raw


def _active(db):
    row = db.execute("SELECT revision, target FROM activation ORDER BY revision DESC LIMIT 1").fetchone()
    return (row[0], row[1]) if row else (0, None)


class Catalog:
    def __init__(self, home: Path = DEFAULT_HOME):
        self.home = Path(home).resolve()
        self.path = self.home / "catalog.sqlite"

    @contextmanager
    def _open(self, *, write=False):
        if write:
            self.home.mkdir(parents=True, exist_ok=True)
        uri = self.path.as_uri() + ("?mode=rwc" if write else "?mode=ro")
        db = sqlite3.connect(uri, uri=True, timeout=10)
        try:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA trusted_schema=OFF")
            if write:
                db.executescript(SCHEMA)
                db.execute("BEGIN IMMEDIATE")
            yield db
            if write:
                db.commit()
        finally:
            db.close()

    def active(self) -> tuple[int, str | None]:
        if not self.path.exists():
            return 0, None
        with self._open() as db:
            return _active(db)

    def batches(self) -> list[dict]:
        if not self.path.exists():
            return []
        with self._open() as db:
            rows = db.execute("SELECT id,meta,created FROM batch ORDER BY rowid DESC")
            return [{"id": key, "created": stamp, **_verified_meta(key, text)}
                    for key, text, stamp in rows]

    def history(self, limit: int = 10) -> list[dict]:
        if not self.path.exists():
            return []
        with self._open() as db:
            rows = db.execute("SELECT revision,target,action,created,summary FROM activation "
                              "ORDER BY revision DESC LIMIT ?", (limit,))
            return [{"revision": rev, "id": key, "action": op, "at": stamp,
                     "summary": json.loads(summary)} for rev, key, op, stamp, summary in rows]

    def read(self, key: str) -> Batch:
        with self._open() as db:
            row = db.execute("SELECT meta,documents,excluded FROM batch WHERE id=?", (key,)).fetchone()
        if not row:
            raise ValueError("未找到指定批次，请先查看批次列表")
        meta = _verified_meta(key, row[0])
        raw = _unpack(row[1], meta["sha256"])
        jobs = {job.id: job for job in records(io.BytesIO(raw), key)}
        excluded = json.loads(_unpack(row[2], meta["excluded_sha256"]))
        if len(jobs) != meta["total"] or jobs.keys() & excluded.keys():
            raise ValueError("批次记录不一致")
        return Batch(key, meta, jobs, excluded)

    def stage(self, manifest: Path, as_of: date, days: int = 7) -> str:
        """Unpack and validate outside the write transaction. Do not touch live state."""
        if as_of > today() or days < 1:
            raise ValueError("基准日不能晚于北京时间今天，观察天数须为正整数")
        with manifest.open("rb") as stream:
            source = stream.read(MAX_MANIFEST + 1)
        parse(source, manifest.name)
        excluded = {}
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "jobs.jsonl"
            stats = prepare(manifest, output, as_of, days, rejected=excluded)
            if manifest.read_bytes() != source:
                raise ValueError("准备期间清单发生变更")
            raw = output.read_bytes()
        jobs = list(records(io.BytesIO(raw), "待核对批次"))
        if (len(jobs) != stats["保留"] or len(jobs) + len(excluded) != stats["技术实习与校招"]
                or any(j.id in excluded for j in jobs)):
            raise ValueError("岗位数量与筛选记录不一致")
        rejects = encode(excluded).encode()
        meta = encode({
            "source": "Job Radar", "generation": stats["快照"], "manifest": manifest.name,
            "manifest_sha256": digest(source), "sha256": digest(raw),
            "excluded_sha256": digest(rejects), "asOf": as_of.isoformat(), "days": days,
            "total": len(jobs), "interns": stats.get("实习", 0), "stats": stats,
            "latest": max(observation(j.seen) for j in jobs).isoformat(),
            "unknownDeadline": sum(not j.deadline for j in jobs),
        })
        key = digest(meta.encode())[:20]
        docs, reasons = zlib.compress(raw, 3), zlib.compress(rejects, 3)
        with self._open(write=True) as db:
            db.execute("INSERT INTO batch VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
                       (key, meta, docs, reasons, now()))
        self.read(key)  # Refuse corrupt duplicates as well as bad new writes.
        return key

    def preview(self, target: str, *, rollback: bool = False) -> Plan:
        revision, current = self.active()
        new = self.read(target)
        return self._plan(revision, current, new, rollback)

    def _plan(self, revision: int, current: str | None, new: Batch, rollback: bool):
        if rollback and (not current or not self._was_active(new.key)):
            raise ValueError("只能恢复曾经启用的批次")
        try:
            previous = self.read(current) if current else None
        except ValueError:
            if not rollback:
                raise
            # A damaged active batch must not prevent restoring an intact earlier one.
            return Plan(revision, current, new.key, {"recovery": True, "total": len(new.jobs)}, [])
        plan = compare(revision, previous, new)
        if previous and any(new.meta[k] < previous.meta[k] for k in ("asOf", "latest")):
            plan.summary["older"] = True
        return plan

    def activate(self, target: str, expected: int, *, rollback: bool = False,
                 allow_large_removal: bool = False) -> int:
        """Compare-and-swap against the exact revision seen during preview."""
        revision, current = self.active()
        if expected != revision:
            raise ValueError("当前版本已变更，请重新预览差异")
        new = self.read(target)
        if current == target:
            return revision
        plan = self._plan(revision, current, new, rollback)
        if not rollback:
            if plan.summary.get("older"):
                raise ValueError("新批次基准日或最近观察日更早，不能作为更新启用")
            if plan.large_removal and not allow_large_removal:
                raise ValueError("退出岗位超过原批次的四分之一，请核对后明确允许大批退出")
        # Do not switch to a batch that cannot be indexed by the actual search engine.
        from .search import Index
        Index(new.jobs.values())
        with self._open(write=True) as db:
            if _active(db) != (expected, current):
                raise ValueError("预览后已发生其他切换，请重新核对")
            db.execute("INSERT INTO activation(target,action,created,summary) VALUES(?,?,?,?)",
                       (target, "rollback" if rollback else "publish", now(), encode(plan.summary)))
        return revision + 1

    def _was_active(self, target: str) -> bool:
        with self._open() as db:
            return db.execute("SELECT 1 FROM activation WHERE target=? LIMIT 1",
                              (target,)).fetchone() is not None
