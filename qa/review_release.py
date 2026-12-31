"""Rebuild the public, read-only release summary from the pinned fictional decision logs."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from review_quality import ROOT, SETS, TRANSFER, compare, corpus, require, score, unique

SAMPLES = ROOT / "qa/review-runs"
SUMMARY = ROOT / "jobfit-frontend/src/review/quality.json"
METRICS = ("available", "complete", "located", "decisions", "evidence", "status",
           "actions", "overclaims", "extra", "omitted", "dictionary")


def compact(run: dict) -> dict:
    return {**{key: run["total"][key] for key in METRICS},
            "p50ms": run["p50ms"], "p95ms": run["p95ms"],
            "failed": sorted({part.split("/")[0] for part in run["issues"]})}


def release(directory: Path = SAMPLES) -> dict:
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf8"), object_pairs_hook=unique)
    require(set(manifest) == {"published", "previous", "files"}, "评测索引结构不符")
    published, previous = manifest["published"], manifest["previous"]
    require((previous, published) in {(6, 7), (7, 10)}, "未登记的发布组合")
    standard, transfer = corpus()[0], corpus(TRANSFER)[0]
    file_hashes = manifest["files"]
    used, times = set(), set()

    def read(name, n, fingerprint):
        filename = name + ".jsonl"
        path = directory / filename
        used.add(filename)
        checksum = hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
        require(file_hashes[filename] == checksum, f"{filename} 与归档不符")
        data = score(path)
        meta = data["meta"]
        require(meta["version"] == f"analysis{n}" and meta["corpus"] == fingerprint
                and meta["started"] not in times, "评测材料、版本不符或重复计算")
        times.add(meta["started"])
        return data

    series = {n: [read(f"v{n}-{i}", n, standard) for i in (1, 2)] for n in (6, 7, 8, 9, 10)}
    extra = {n: read(f"v{n}-transfer", n, transfer) for n in (7, 8, 9, 10)}
    require(used == set(file_hashes) == {p.name for p in directory.glob("*.jsonl")}, "评测索引不完整")
    for i in (0, 1):
        for reference in {6, previous}:
            result = compare(series[reference][i], series[published][i])
            require(result["eligible"], "包含新增问题，不得以该版本发布")
    if published == 10:
        for reference in (7, 8, 9):
            require(compare(extra[reference], extra[published])["eligible"], "补充案例出现新增问题")
    first = series[published][0]
    return {
        "model": first["meta"]["model"], "published": published,
        "cases": first["total"]["cases"], "checks": first["total"]["expected"],
        "actions": first["total"]["actionChecks"], "additional": extra[7]["total"]["cases"],
        "versions": [
            {"number": n, "digest": data[0]["meta"]["digest"], "rounds": [compact(x) for x in data],
             "both": first["total"]["cases"] - len(set().union(*(compact(x)["failed"] for x in data))),
             "transfer": compact(extra[n]) if n in extra else None}
            for n, data in series.items()
        ],
    }


def render() -> str:
    return json.dumps(release(), ensure_ascii=False, indent=2) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="离线复核评测记录与前端摘要")
    parser.add_argument("--write", action="store_true", help="更新正式展示的聚合结果")
    args = parser.parse_args()
    content = render()
    if args.write:
        SUMMARY.write_bytes(content.encode())
    require(content == SUMMARY.read_text(encoding="utf8"), "展示的数据与评测记录不符")
    print("评测清单、逐项结果、版本对照和页面摘要一致")
