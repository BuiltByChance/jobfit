"""Build and propose compact releases. Only the application can advance state/active."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

from . import board, radar
from .batches import Catalog
from .catalog_io import DIGEST, board_path, references
from .prepare import BEIJING


class Hold(Exception):
    """A non-transient safety gate. The short code is safe to include in logs."""


def atomic(path: Path, payload: bytes):
    stream = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".writing-", delete=False)
    try:
        with stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(stream.name, path)
        if os.name == "posix":
            fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
    finally:
        Path(stream.name).unlink(missing_ok=True)


def write_json(path: Path, value: dict):
    atomic(path, (json.dumps(value, sort_keys=True) + "\n").encode())


def read_json(path: Path) -> dict:
    if path.is_symlink() or path.stat().st_size > 8192:
        raise Hold("metadata")
    data = json.loads(path.read_bytes())
    if not isinstance(data, dict):
        raise Hold("metadata")
    return data


@dataclass(frozen=True)
class Snapshot:
    digest: str
    batch: str
    as_of: date
    latest: date
    ids: frozenset[str]
    interns: int
    tagged: int

    def info(self):
        return dict(sha256=self.digest, batch=self.batch, asOf=self.as_of.isoformat(),
                    latest=self.latest.isoformat(), count=len(self.ids),
                    interns=self.interns, tagged=self.tagged)


def inspect(path: Path, expected: str) -> Snapshot:
    digest, jobs = board.read_board(path)
    if digest != expected:
        raise Hold("checksum")
    with path.open("rb") as stream:
        header = json.loads(next(stream))
        as_of = date.fromisoformat(header["asOf"])
        latest = date.min
        for line in stream:
            row = json.loads(line)
            day = date.fromisoformat(row["observed"])
            if not 0 <= (as_of - day).days < 7 or (
                    row["deadline"] and date.fromisoformat(row["deadline"]) < as_of):
                raise Hold("observation")
            latest = max(latest, day)
    return Snapshot(digest, header["batch"], as_of, latest, frozenset(j.id for j in jobs),
                    sum(j.kind == "实习" for j in jobs), sum(bool(j.skills) for j in jobs))


def compare(old: Snapshot, new: Snapshot, today: date) -> dict:
    if (new.latest < old.latest or new.as_of < old.as_of
            or new.as_of > today or (today - new.latest).days >= 7):
        raise Hold("stale")
    removed = len(old.ids - new.ids)
    # New URLs cannot hide simultaneous disappearances in the same file.
    if removed * 4 > len(old.ids):
        raise Hold("large-removal")
    if (not new.tagged or new.tagged * 2 < old.tagged
            or old.interns and not new.interns
            or old.interns < len(old.ids) and new.interns == len(new.ids)):
        raise Hold("coverage")
    return dict(added=len(new.ids - old.ids), removed=removed)


def validate_release(release: radar.Release, now: datetime):
    if not radar.MANIFEST.fullmatch(release.name) or release.published.tzinfo is None:
        raise Hold("manifest")
    if release.published > now + timedelta(minutes=10) or (now - release.published).days >= 7:
        raise Hold("stale-release")


def install(root: Path, source: Path, snapshot: Snapshot, release: radar.Release):
    """Only the compact file, counts and non-sensitive provenance cross this boundary."""
    dest = root / "files" / (snapshot.digest + ".board.jsonl")
    raw = source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != snapshot.digest or dest.is_symlink():
        raise Hold("checksum")
    if not dest.exists():
        atomic(dest, raw)
    elif dest.read_bytes() != raw:
        raise Hold("collision")
    info = dict(**snapshot.info(), manifest=release.name,
                published=release.published.astimezone(BEIJING).isoformat())
    write_json(root / "files" / (snapshot.digest + ".release.json"), info)


def seed(root: Path, source: Path, expected: str, release: radar.Release):
    if not radar.MANIFEST.fullmatch(release.name) or release.published.tzinfo is None:
        raise Hold("manifest")
    snapshot = inspect(source, expected)
    # One-time provisioning on the host. The worker sees state/ read-only.
    root.mkdir(mode=0o700, parents=True, exist_ok=False)
    for directory in ("files", "state"):
        (root / directory).mkdir(mode=0o700)
    install(root, source, snapshot, release)
    atomic(root / "state/active", (expected + "\n").encode())
    return snapshot.info()


def active(root: Path):
    digest = references(root / "state/active")[0]
    current = inspect(board_path(root, digest), digest)
    info = read_json(root / "files" / f"{digest}.release.json")
    if any(info.get(key) != value for key, value in current.info().items()):
        raise Hold("metadata")
    return current, radar.Release(info["manifest"], datetime.fromisoformat(info["published"]))


def build(manifest: Path, scratch: Path, day: date):
    # Retain the exact batch ID and filters used by the offline catalog.
    store = Catalog(scratch / "private")
    batch = store.read(store.stage(manifest, day, 7))
    export = scratch / "result.board.jsonl"
    info = board.export(list(batch.jobs.values()), export, batch=batch.key, day=day.isoformat())
    return export, inspect(export, info["sha256"])


def propose(root: Path, old: Snapshot, new: Snapshot, seconds=150):
    active_path = root / "state/active"
    if references(active_path)[0] != old.digest:
        raise Hold("concurrent-change")
    pending = root / "files/candidate"
    pair = (old.digest, new.digest)
    atomic(pending, (" ".join(pair) + "\n").encode())
    try:
        stop = time.monotonic() + seconds
        while True:
            live = references(active_path)[0]
            if live == new.digest:
                return
            if live != old.digest or not pending.exists() or references(pending) != pair:
                raise Hold("concurrent-change")
            if time.monotonic() >= stop:
                raise TimeoutError("activation")
            time.sleep(1)
    finally:
        if pending.exists() and references(pending) == pair:
            pending.unlink(missing_ok=True)


def prune(root: Path):
    """Keep the current, rollback and pending files plus the three newest exports."""
    folder = root / "files"
    keep = set(references(root / "state/active"))
    if (folder / "candidate").exists():
        keep.update(references(folder / "candidate"))
    drafts = [p for p in folder.glob("*.board.jsonl") if DIGEST.fullmatch(p.name.split(".")[0])
              and p.name.count(".") == 2 and not p.is_symlink()]
    for path in sorted(drafts, key=lambda p: p.stat().st_mtime_ns, reverse=True)[3:]:
        digest = path.name.split(".")[0]
        if digest not in keep:
            path.unlink(missing_ok=True)
            (folder / (digest + ".release.json")).unlink(missing_ok=True)
