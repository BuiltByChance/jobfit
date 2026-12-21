"""Reproducible graded judgments and a deliberately limited proxy benchmark."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from statistics import mean

from .corpus import load
from .prepare import body_key
from .search import Index, MODELS

METRICS = ("precision", "ndcg", "mrr")


def metrics(ranked: list[int], grades: list[int], k: int) -> dict[str, float]:
    def dcg(values):
        return sum((2 ** grade - 1) / math.log2(pos + 2)
                   for pos, grade in enumerate(values[:k]))

    if k <= 0:
        raise ValueError("k 需要大于 0")
    ideal = dcg(sorted(grades, reverse=True))
    if ideal == 0:
        raise ValueError("每个主题至少需要一个相关岗位")
    found = [pos for pos, value in enumerate(ranked[:k], 1) if value > 0]
    return {
        "precision": len(found) / k,
        "ndcg": dcg(ranked) / ideal,
        "mrr": 1 / found[0] if found else 0.0,
    }


def unique_bodies(jobs):
    """Exclude unlabelled bodies and groups with conflicting family annotations."""
    unique, conflicts = {}, set()
    for job in sorted(jobs, key=lambda j: j.id):
        if not job.family or not (job.duties.strip() or job.requirements.strip()):
            continue
        key = body_key(job, company=False)
        if key in unique and unique[key].family != job.family:
            conflicts.add(key)
        unique.setdefault(key, job)
    return [job for key, job in unique.items() if key not in conflicts], len(conflicts)


def check_grades(grades, known):
    if not isinstance(grades, dict) or not grades.keys() <= known:
        raise ValueError("标注包含未知的岗位 ID 或格式异常")
    if not grades or not any(grades.values()) or any(
        type(g) is not int or g not in (0, 1, 2) for g in grades.values()
    ):
        raise ValueError("标注须使用 0、1、2，并有至少一个正例")


def benchmark(jobs, topics: list[dict], *, proxy: bool, k: int) -> dict:
    if not topics or len({t["name"] for t in topics}) != len(topics):
        raise ValueError("请提供非空且名称唯一的评估主题")
    if not 1 <= k <= 100:
        raise ValueError("k 必须介于 1 和 100 之间")
    source_count = len(jobs)
    conflicts = 0
    if proxy:
        jobs, conflicts = unique_bodies(jobs)
    index = Index(jobs, body_only=proxy)
    known = {j.id for j in jobs}
    rows = []
    for topic in topics:
        name, query = topic["name"], topic["query"]
        if not isinstance(name, str) or not isinstance(query, str) or not name.strip():
            raise ValueError("主题和查询须为非空文字")
        if proxy:
            grades = {j.id: 1 for j in jobs if j.family == name}
        else:
            grades = topic["grades"]
        check_grades(grades, known)
        row = {"name": name, "query": query, "positives": sum(v > 0 for v in grades.values())}
        for model in MODELS:
            result = index.search(query, model=model, limit=k, collapse=False)
            ranked = [grades.get(hit.job.id, 0) for hit in result.hits]
            row[model] = {**metrics(ranked, list(grades.values()), k), "rank_grades": ranked}
        rows.append(row)
    macro = {model: {key: mean(row[model][key] for row in rows)
                     for key in METRICS} for model in MODELS}
    return {"mode": "proxy" if proxy else "judgments", "k": k, "source": source_count,
            "documents": len(jobs), "conflicts": conflicts, "mean": macro, "topics": rows}


def digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def evaluate(path: Path, topics: Path, *, proxy: bool, k: int) -> dict:
    record = benchmark(list(load(path)), json.loads(topics.read_text(encoding="utf-8-sig")),
                       proxy=proxy, k=k)
    record["corpus_sha256"] = digest(path)
    record["topics_sha256"] = digest(topics)
    return record
