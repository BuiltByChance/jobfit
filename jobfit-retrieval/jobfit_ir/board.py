"""Prepare a minimal job board from an approved daily batch. No database or network writes."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from contextlib import contextmanager
from datetime import date
from urllib.parse import urlsplit, unquote

from typing import TYPE_CHECKING
from .corpus import Job, safe_link
from .prepare import observation

if TYPE_CHECKING:
    from .batches import Catalog

ROOT = Path(__file__).resolve().parents[2]
EXTRACTOR = ROOT / "jobfit-frontend/scripts/board-skills.mjs"
TERMS = ROOT / "jobfit-backend/src/main/resources/skills.json"
# Positive integers, distinct from the application's AUTO_INCREMENT range and exact in JS.
BASE = 1 << 52
FORMAT = "jobfit-board-v1"
MAX_RECORDS = 50000
FIELDS = {"id", "title", "company", "category", "cities", "jobType", "education",
          "requiredTags", "dutyTags", "titleTags", "url", "observed", "deadline"}
CONTACT = re.compile(r"(?i)[\w.+-]+@[\w.-]+[.]\w+|(?<!\d)1[3-9]\d{9}(?!\d)|https?://"
                     r"|微信号?\s*[:：]|(?:联系|加)(?:方式|电话|微信|QQ)|[\x00-\x1f\x7f]")
SENSITIVE_PARAMETER = re.compile(
    r"(?i)(?:[?&#]|^)(?:access_?token|api_?key|code|session|password|ticket|sign|secret|token)=")


def board_id(url: str) -> int:
    return BASE + (int.from_bytes(hashlib.sha256(url.encode("utf8")).digest()[:7], "big") >> 4)


def read_board(path: Path):
    """Load only a reviewed projection; never accept a raw daily or experiment file."""
    if path.stat().st_size > 64 * 1024 * 1024:
        raise ValueError("岗位精简文件超过 64 MiB")
    raw = path.read_bytes()
    lines = iter(raw.splitlines())
    header = json.loads(next(lines, b"{}"))
    if (set(header) != {"format", "batch", "asOf", "count"} or header["format"] != FORMAT
            or not re.fullmatch(r"[a-f0-9]{20}", header["batch"])
            or not 0 < header["count"] <= MAX_RECORDS):
        raise ValueError("岗位精简文件头有误")
    date.fromisoformat(header["asOf"])
    jobs = []
    seen = set()
    for line in lines:
        row = json.loads(line)
        if (set(row) != FIELDS or not safe_link(row["url"]) or board_id(row["url"]) != row["id"]
                or row["id"] in seen):
            raise ValueError("重复或无效的岗位精简记录")
        seen.add(row["id"])
        skills = tuple(dict.fromkeys(row["requiredTags"] + row["dutyTags"] + row["titleTags"]))
        # Use the same five BM25F weights. The last two fields now index the
        # published criteria and cities; their display names change accordingly.
        criteria = " ".join([row["category"], row["jobType"], row["education"]])
        jobs.append(Job(f"{row['id']:019d}", row["title"], row["company"], row["jobType"],
                        tuple(row["cities"]), " ".join(row["cities"]), criteria, skills))
    if len(jobs) != header["count"]:
        raise ValueError("岗位精简记录数量不符")
    return hashlib.sha256(raw).hexdigest(), jobs


def compact(value: str) -> str:
    value = " ".join(value.split())
    if CONTACT.search(value):
        raise ValueError("岗位元数据含联系方式或外部网址，请先复核")
    return value


def labels(jobs: list[Job]) -> list:
    # Unabridged descriptions pass only through the local pipe. Never put them in
    # arguments, server logs or the export. Output consists solely of vocabulary labels.
    # Escape U+2028/U+2029, which Node also treats as record separators.
    data = "".join(json.dumps({"duties": j.duties, "requirements": j.requirements, "title": j.title})
                   + "\n" for j in jobs)
    result = subprocess.run(["node", str(EXTRACTOR)], input=data, capture_output=True,
                            encoding="utf-8", timeout=300)
    if result.returncode:
        raise ValueError("技能提取失败，请检查 Node.js 24 和共享词表")
    values = [json.loads(s) for s in result.stdout.splitlines()]
    vocabulary = {v["label"] for v in json.loads(TERMS.read_text(encoding="utf8"))}
    if len(values) != len(jobs) or any(
        not isinstance(pair, list) or len(pair) != 3 or any(
            not isinstance(ts, list) or not set(ts) <= vocabulary or len(set(ts)) != len(ts)
            for ts in pair) for pair in values
    ):
        raise ValueError("技能提取结果与岗位或词表不一致")
    return values


def summary(job: Job, tags: list) -> dict:
    url = job.url
    if (not safe_link(url) or urlsplit(url).port is not None or len(url) > 1024
            or SENSITIVE_PARAMETER.search(unquote(url))):
        raise ValueError("须使用无凭据的 HTTPS 公开详情链接")
    if job.degree not in {"", "不限", "大专", "本科", "硕士", "博士"}:
        raise ValueError("无法识别的学历")
    return {
        "id": board_id(url), "title": compact(job.title), "company": compact(job.company),
        "category": compact(job.family), "cities": list(dict.fromkeys(compact(c) for c in job.cities)),
        "jobType": job.kind, "education": job.degree, "requiredTags": tags[0], "dutyTags": tags[1],
        "titleTags": tags[2], "url": url, "observed": observation(job.seen).isoformat(),
        "deadline": date.fromisoformat(job.deadline).isoformat() if job.deadline else None,
    }


def export(jobs: list[Job], target: Path, *, batch: str, day: str) -> dict:
    if not 0 < len(jobs) <= MAX_RECORDS or not target.name.endswith(".board.jsonl"):
        raise ValueError("请导出 1–50000 条岗位，文件名以 .board.jsonl 结尾")
    if not re.fullmatch(r"[a-f0-9]{20}", batch):
        raise ValueError("请指定有效的批次编号")
    date.fromisoformat(day)
    rows = [summary(job, t) for job, t in zip(jobs, labels(jobs), strict=True)]
    if len(set(r["id"] for r in rows)) != len(rows):
        raise ValueError("来源链接重复或编号冲突，请先复核")
    header = {"format": FORMAT, "batch": batch, "asOf": day, "count": len(rows)}
    target.parent.mkdir(parents=True, exist_ok=True)
    stream = tempfile.NamedTemporaryFile(dir=target.parent, delete=False)
    try:
        with stream:
            for item in [header, *rows]:
                stream.write((json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n").encode())
        digest = hashlib.sha256(Path(stream.name).read_bytes()).hexdigest()
        os.replace(stream.name, target)
    finally:
        Path(stream.name).unlink(missing_ok=True)
    return {**header, "sha256": digest,
            "tagged": sum(bool(r["requiredTags"] or r["dutyTags"] or r["titleTags"]) for r in rows),
            "interns": sum(r["jobType"] == "实习" for r in rows)}


def export_active(catalog: Catalog, target: Path) -> dict:
    active = catalog.active()
    if not active[1]:
        raise ValueError("尚未启用日常岗位批次")
    batch = catalog.read(active[1])
    # A concurrent activation cannot mix records or silently replace an existing export.
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as scratch:
        temp = Path(scratch) / target.name
        result = export(list(batch.jobs.values()), temp, batch=batch.key, day=batch.meta["asOf"])
        if active != catalog.active():
            raise ValueError("准备期间发生批次切换，请重新导出")
        os.replace(temp, target)
    return result


@contextmanager
def local_board(catalog: Catalog | None, supplied: str = ""):
    """Pin one immutable release for the Java and Python processes in a local launch."""
    if supplied:
        yield Path(supplied).resolve(strict=True)
    elif catalog and catalog.active()[1]:
        with tempfile.TemporaryDirectory(prefix="jobfit-projection-") as folder:
            target = Path(folder) / "active.board.jsonl"
            result = export_active(catalog, target)
            print(f"岗位发现已载入 {result['count']:,} 个招聘链接。切换批次后请重启应用。", flush=True)
            yield target
    else:
        yield None


def main():
    from .batches import Catalog

    parser = argparse.ArgumentParser(description="为岗位发现导出本机已启用批次的精简字段")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--home", type=Path)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    print(json.dumps(export_active(Catalog(args.home) if args.home else Catalog(), args.output),
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
