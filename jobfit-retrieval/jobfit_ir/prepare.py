"""Read a downloaded Job Radar v1 manifest and assets, entirely offline."""

from __future__ import annotations

import gzip
import hashlib
import json
import lzma
import re
import sqlite3
import tempfile
import unicodedata
from collections import Counter
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from .corpus import Job, safe_link, save

BEIJING = timezone(timedelta(hours=8))
KINDS = {"campus": "校招", "intern": "实习"}


def verified_asset(folder: Path, spec: dict) -> Path:
    path = (folder / spec["asset"]).resolve()
    if path.parent != folder.resolve() or path.stat().st_size != spec["size"]:
        raise ValueError("文件路径或长度与快照清单不符")
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != spec["sha256"]:
            raise ValueError(f"校验失败：{path.name}")
    return path


def observation(timestamp: str) -> date:
    dt = datetime.fromisoformat(timestamp)
    if dt.tzinfo is None:
        raise ValueError("缺少观测时区")
    return dt.astimezone(BEIJING).date()


def _exclude(counts: Counter, rejected: dict | None, key: str, reason: str):
    counts[reason] += 1
    if rejected is not None:
        rejected[key] = reason


def metadata(archive: Path, as_of: date, days: int, counts: Counter, *,
             rejected: dict | None = None) -> dict:
    """Use a new temporary database. No pre-existing DB files are modified."""
    if days < 1:
        raise ValueError("回看天数至少为 1")
    result = {}
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "jobs.db"
        with gzip.open(archive, "rb") as src, db.open("xb") as out:
            while block := src.read(1024 * 1024):
                if out.tell() + len(block) > 2 * 1024**3:
                    raise ValueError("岗位库超过 2 GiB")
                out.write(block)
        uri = db.as_uri() + "?mode=ro&immutable=1"
        with closing(sqlite3.connect(uri, uri=True)) as conn:
            conn.execute("PRAGMA trusted_schema=OFF")
            conn.row_factory = sqlite3.Row
            for row in conn.execute("""
                SELECT j.id, c.name, title, recruit_type, subcategory, cities, degree_min,
                       last_seen, closed_at, miss_count, apply_end, url
                FROM job j JOIN company c ON c.id = j.company_id
                WHERE category = '技术' AND recruit_type IN ('campus', 'intern')
                ORDER BY last_seen DESC, j.id
            """):
                counts["技术实习与校招"] += 1
                if row["closed_at"]:
                    _exclude(counts, rejected, row["id"], "已标记关闭")
                    continue
                if row["miss_count"]:
                    _exclude(counts, rejected, row["id"], "最近采集中缺席")
                    continue
                age = (as_of - observation(row["last_seen"])).days
                if age < 0 or age >= days:
                    _exclude(counts, rejected, row["id"], "不在观察窗口")
                    continue
                if row["apply_end"] and date.fromisoformat(row["apply_end"]) < as_of:
                    _exclude(counts, rejected, row["id"], "已过截止日")
                    continue
                if not safe_link(row["url"]) or not row["title"].strip() or not row["name"].strip():
                    _exclude(counts, rejected, row["id"], "缺少来源或名称")
                    continue
                result[row["id"]] = dict(row)
    return result


def text_rows(stream: Path):
    # The stream stores bodies before their job references. Two scans avoid
    # retaining hundreds of thousands of unrelated descriptions in RAM.
    with lzma.open(stream, "rb") as src:
        header = json.loads(src.readline(1024))
        if len(header) != 4 or header[:2] != ["jobradar-text-stream", 1]:
            raise ValueError("不支持的正文流格式")
        counts = Counter()
        while line := src.readline(4 * 1024 * 1024):
            row = json.loads(line)
            tag = row[0]
            if tag == "end":
                if (row[1:] != header[2:] or [counts["b"], counts["r"]] != header[2:]
                        or src.read(1)):
                    raise ValueError("正文流记录数不符")
                return
            if (tag, len(row)) not in (("b", 3), ("r", 4)):
                raise ValueError("未知的正文流记录")
            counts[tag] += 1
            yield row
        raise ValueError("正文流不完整")


def join_text(stream: Path, rows: dict) -> tuple[dict, dict]:
    links = {}
    for row in text_rows(stream):
        if row[0] == "r" and row[1] in rows:
            if row[1] in links:
                raise ValueError("正文索引中存在重复岗位 ID")
            links[row[1]] = (row[2], row[3])
    wanted = {body_id for body_id, _ in links.values()}
    bodies = {}
    for row in text_rows(stream):
        if row[0] == "b" and row[1] in wanted:
            if row[1] in bodies or len(row[2]) != 2:
                raise ValueError("正文结构异常")
            bodies[row[1]] = tuple((s or "").strip() for s in row[2])
    return links, bodies


def fingerprint(*parts: str) -> bytes:
    normalized = "\0".join(
        re.sub(r"[\s\u200b]+", "", unicodedata.normalize("NFKC", part)).casefold()
        for part in parts
    )
    return hashlib.sha256(normalized.encode("utf-8")).digest()


_HEADING = re.compile(r"^[【\[]?(岗位职责|工作职责|工作内容|任职资格|职位要求|任职要求)[】\]]?:?$")
_BULLET = re.compile(r"^(?:[-•●·–]|[（(]?\d{1,2}[)）、.](?!\d))\s*")


def without_list_format(text: str) -> str:
    """Only for duplicate detection. Preserve dates, versions and experience figures."""
    lines = [s.strip() for s in unicodedata.normalize("NFKC", text).splitlines() if s.strip()]
    lines = [s for s in lines if not _HEADING.fullmatch(s)]
    # Some sources use the Chinese numeral '一' as the bullet on every line.
    if len(lines) >= 3 and all(s.startswith("一") for s in lines):
        lines = [s[1:] for s in lines]
    return "\n".join(_BULLET.sub("", s) for s in lines)


def body_key(job: Job, *, company: bool) -> bytes:
    return fingerprint(job.company if company else "",
                       without_list_format(job.duties), without_list_format(job.requirements))


def assemble(rows: dict, links: dict, bodies: dict, counts: Counter, as_of: date, *,
             rejected: dict | None = None):
    seen = set()
    urls = set()
    for key, row in rows.items():
        body_id, timestamp = links.get(key, (None, None))
        duties, requirements = bodies.get(body_id, ("", ""))
        if not timestamp or observation(timestamp) > as_of or len(duties + requirements) < 60:
            _exclude(counts, rejected, key, "缺正文、正文过短或日期异常")
            continue
        cities = json.loads(row["cities"])
        if not isinstance(cities, list):
            raise ValueError("城市字段格式异常")
        cities = tuple(sorted(set(c.strip() for c in cities if c.strip())))
        sig = fingerprint(row["name"], row["title"], row["recruit_type"],
                          *cities, duties, requirements)
        if sig in seen or row["url"] in urls:
            _exclude(counts, rejected, key, "重复链接或同公司同岗同城同正文")
            continue
        seen.add(sig)
        urls.add(row["url"])
        kind = KINDS[row["recruit_type"]]
        counts[kind] += 1
        counts["保留"] += 1
        yield Job(
            id=key, title=row["title"].strip(), company=row["name"].strip(), kind=kind,
            cities=cities, duties=duties, requirements=requirements,
            family=row["subcategory"] or "", degree=row["degree_min"] or "",
            url=row["url"], seen=row["last_seen"], deadline=row["apply_end"] or "",
            text_seen=timestamp,
        )


def prepare(manifest: Path, output: Path, as_of: date, days: int = 7, *,
            rejected: dict | None = None) -> dict:
    spec = json.loads(manifest.read_text(encoding="utf-8-sig"))
    variant = spec["variants"]["text_stream"]
    if (spec["version"] != 1 or variant["version"] != 1
            or variant["source_sha256"] != spec["files"]["jd_text.db.gz"]["sha256"]):
        raise ValueError("岗位库和文本流必须来自同一份 v1 清单")
    archive = verified_asset(manifest.parent, spec["files"]["jobs.db.gz"])
    stream = verified_asset(manifest.parent, variant)
    counts = Counter()
    rows = metadata(archive, as_of, days, counts, rejected=rejected)
    links, bodies = join_text(stream, rows)
    save(output, assemble(rows, links, bodies, counts, as_of, rejected=rejected))
    return {"快照": spec["generation"], "基准日": as_of.isoformat(), "观察天数": days, **counts}
