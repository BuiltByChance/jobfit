"""Unprivileged Job Radar update worker for the dynamic staging catalog."""

from __future__ import annotations

import argparse
import json
import os
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

from . import publisher, radar
from .catalog_io import references
from .prepare import BEIJING
from .publisher import Hold


def clock():
    return datetime.now(BEIJING).replace(microsecond=0)


def schedule(now: datetime, failures=0):
    local = now.astimezone(BEIJING)
    slots = [local.replace(hour=h, minute=30, second=0, microsecond=0) for h in (13, 21)]
    slots.append(slots[0] + timedelta(days=1))
    if failures:
        slots.append(local + timedelta(minutes=(30, 90, 180)[min(3, failures) - 1]))
    return min(t for t in slots if t > local)


def announce(**data):
    print(json.dumps(data, ensure_ascii=False, sort_keys=True), flush=True)


@contextmanager
def lock(root: Path):
    # Locks are released on exit, including an interrupted container run.
    with (root / "files/.refresh.lock").open("a+b") as stream:
        try:
            if os.name == "nt":
                import msvcrt
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise Hold("busy") from None
        yield


def sync(root: Path, *, audit=False, progress=announce):
    phase = "current"
    try:
        before, last = publisher.active(root)
        phase = "release"
        remote = radar.latest()
        if not remote.assets:
            progress(phase=phase, route="public-assets")
        now = clock()
        publisher.validate_release(remote, now)
        if remote.published < last.published:
            raise Hold("older-release")
        same = remote.name == last.name
        if same and not audit:
            if (now.date() - before.latest).days >= 7:
                raise Hold("stale")
            return dict(state="unchanged", **before.info())
        day = before.as_of if same else now.date()
        # /tmp is a size-bounded tmpfs inside the worker. No raw assets or
        # full-text databases are placed in a persistent mount.
        with tempfile.TemporaryDirectory(prefix="jobfit-refresh-") as tmp:
            scratch = Path(tmp)
            phase = "download"
            manifest = radar.download(remote, scratch / "downloads",
                                      lambda msg: progress(phase=phase, item=msg))
            phase = "prepare"
            progress(phase=phase)
            compact, after = publisher.build(manifest, scratch, day)
            phase = "validate"
            changes = publisher.compare(before, after, now.date())
            if same and after.digest != before.digest:
                raise Hold("replay-mismatch")
            if audit:
                return dict(state="verified", same=same, **changes, **after.info())
            if after.digest == before.digest:
                return dict(state="unchanged", **before.info())
            phase = "propose"
            publisher.install(root, compact, after, remote)
        # Release scratch space before asking Java and Python to build indexes.
        phase = "activate"
        progress(phase=phase, batch=after.batch, **changes)
        publisher.propose(root, before, after)
        return dict(state="activated", **changes, **after.info())
    except Hold as exc:
        return dict(state="blocked", phase=phase, reason=str(exc))
    except radar.SourceUnavailable as exc:
        return dict(state="failed", phase=phase, reason=exc.reason)
    except Exception as exc:
        # Never serialize third-party exception text, descriptions or signed URLs.
        return dict(state="failed", phase=phase, reason=type(exc).__name__)


def status(root: Path):
    path = root / "files/status.json"
    if not path.exists():
        return {}
    try:
        record = publisher.read_json(path)
        if record.get("state") not in ("checking", "activated", "unchanged", "blocked", "failed"):
            return {}
        for key in ("startedAt", "lastSuccess", "nextCheck"):
            if record.get(key) is not None and datetime.fromisoformat(record[key]).tzinfo is None:
                return {}
        if type(record.get("failures")) is not int or not 0 <= record["failures"] <= 10000:
            return {}
        if not record.get("startedAt") or record["state"] != "checking" and not record.get("nextCheck"):
            return {}
        return record
    except (ValueError, TypeError, Hold):
        # A scheduling hint is disposable. Only the independently checked
        # state/active pointer is authoritative for serving job data.
        return {}


def cycle(root: Path):
    with lock(root):
        path = root / "files/status.json"
        start = clock()
        prior = status(root)
        failures = int(prior.get("failures", 0))
        publisher.write_json(path, dict(state="checking", startedAt=start.isoformat(),
                                        failures=failures, lastSuccess=prior.get("lastSuccess")))
        result = sync(root)
        success = result["state"] in ("activated", "unchanged")
        failures = failures + 1 if result["state"] == "failed" else 0
        now = clock()
        result.update(startedAt=start.isoformat(), checkedAt=now.isoformat(),
                      lastSuccess=now.isoformat() if success else prior.get("lastSuccess"),
                      nextCheck=schedule(now, failures).isoformat(), failures=failures)
        publisher.write_json(path, result)
        announce(**result)
        if success:
            publisher.prune(root)
        return success


def health(root: Path):
    state = status(root)
    if not state:
        return False
    if state["state"] == "checking":
        return clock() - datetime.fromisoformat(state["startedAt"]) < timedelta(minutes=60)
    return (state["state"] in ("activated", "unchanged")
            and state.get("sha256") == references(root / "state/active")[0]
            and clock() < datetime.fromisoformat(state["nextCheck"]) + timedelta(minutes=2))


def serve(root: Path):
    while True:
        try:
            deadline = status(root).get("nextCheck")
            pending = (datetime.fromisoformat(deadline) - clock()).total_seconds() if deadline else 0
            if 0 < pending <= 86400:
                time.sleep(min(pending, 60))
            else:
                cycle(root)
        except (OSError, Hold, KeyError, TypeError, ValueError) as error:
            announce(state="deferred", reason=type(error).__name__)
            time.sleep(60)


def main():
    parser = argparse.ArgumentParser(description="测试站精简岗位同步")
    parser.add_argument("--root", type=Path, default=Path("/catalog"))
    commands = parser.add_subparsers(dest="action", required=True)
    seed = commands.add_parser("seed", help="首次使用已核验的精简文件初始化空目录")
    seed.add_argument("--source", type=Path, required=True)
    seed.add_argument("--sha256", required=True)
    seed.add_argument("--manifest", required=True)
    seed.add_argument("--published", type=datetime.fromisoformat, required=True)
    for name in ("serve", "once", "health", "status", "audit"):
        commands.add_parser(name)
    args = parser.parse_args()
    root = args.root.resolve()
    if args.action == "seed":
        announce(**publisher.seed(root, args.source, args.sha256, radar.Release(args.manifest, args.published)))
    elif args.action == "status":
        announce(**status(root))
    elif args.action == "health":
        return 0 if health(root) else 1
    elif args.action == "audit":
        with lock(root):
            result = sync(root, audit=True)
        announce(**result)
        return 0 if result["state"] == "verified" else 1
    elif args.action == "once":
        return 0 if cycle(root) else 1
    else:
        serve(root)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
