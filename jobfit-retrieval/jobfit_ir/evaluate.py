"""Reproducible graded judgments and a deliberately limited proxy benchmark."""

from __future__ import annotations

import math
from pathlib import Path
from statistics import mean

from .corpus import load
from .prepare import body_key
from .review import check_export, digest, read_json, topic_fields
from .search import Index, PAIRED_MODELS

METRICS = ("precision", "ndcg", "mrr")


def dcg(values: list[int], k: int) -> float:
    return sum((2 ** grade - 1) / math.log2(pos + 2)
               for pos, grade in enumerate(values[:k]))


def _hits_at(ranked: list[int], k: int, minimum: int) -> dict[str, float]:
    found = [pos for pos, value in enumerate(ranked[:k], 1) if value >= minimum]
    return {"precision": len(found) / k, "mrr": 1 / found[0] if found else 0.0}


def metrics(ranked: list[int], grades: list[int], k: int) -> dict[str, float]:
    if k <= 0:
        raise ValueError("k 需要大于 0")
    ideal = dcg(sorted(grades, reverse=True), k)
    if ideal == 0:
        raise ValueError("每个主题至少需要一个相关岗位")
    hits = _hits_at(ranked, k, 1)
    return {"precision": hits["precision"], "ndcg": dcg(ranked, k) / ideal, "mrr": hits["mrr"]}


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


def family_audit(jobs, checked: list[dict]) -> dict:
    """Cross-tabulate judgments for the exact same pairs. Never fill in a grade."""
    family = {j.id: j.family.strip() for j in jobs}
    targets = set(family.values()) - {""}
    total = {key: [0, 0, 0] for key in ("same", "other", "unknown")}
    rows = []
    for topic in checked:
        name = topic["name"]
        counts = {key: [0, 0, 0] for key in total}
        for key, grade in topic["grades"].items():
            category = family[key]
            if name not in targets or not category:
                bucket = "unknown"
            else:
                bucket = "same" if category == name else "other"
            counts[bucket][grade] += 1
            total[bucket][grade] += 1
        rows.append(counts)
    return {"counts": total, "by_topic": rows}


def score_row(name: str, query: str, values: list[int], rankings: dict[str, list[int]],
              k: int, *, proxy: bool = False) -> dict:
    """Score in the returned order. Ideal gains use the entire judged candidate pool."""
    row = {"name": name, "query": query, "positives": sum(v > 0 for v in values)}
    if not proxy:
        row["ideal_grades"] = sorted(values, reverse=True)[:k]
        row["ideal_dcg"] = dcg(row["ideal_grades"], k)
        row["highly_relevant"] = values.count(2)
    for model, ranked in rankings.items():
        # A complete pool can legitimately have no positives. Keep it in the mean.
        scores = (metrics(ranked, values, k) if row["positives"]
                  else dict.fromkeys(METRICS, 0.0))
        row[model] = {**scores, "rank_grades": ranked}
        if not proxy:
            row[model]["dcg"] = dcg(ranked, k)
            row[model]["strict"] = _hits_at(ranked, k, 2)
    return row


def summarize(rows: list[dict], models=PAIRED_MODELS, *, proxy: bool = False) -> dict:
    result = {"mean": {m: {key: mean(r[m][key] for r in rows) for key in METRICS}
                       for m in models}}
    if not proxy:
        result["strict"] = {
            "minimum_grade": 2,
            "zero_topics": sum(row["highly_relevant"] == 0 for row in rows),
            "mean": {m: {key: mean(r[m]["strict"][key] for r in rows)
                         for key in ("precision", "mrr")} for m in models},
        }
    return result


def benchmark(jobs, topics: list[dict] | dict, *, proxy: bool, k: int,
              corpus_sha256: str = "", audit: bool = False) -> dict:
    if not 1 <= k <= 100:
        raise ValueError("k 必须介于 1 和 100 之间")
    pooled = isinstance(topics, dict)
    if pooled and proxy:
        raise ValueError("复核结果不能与 --proxy 合用")
    if audit and not pooled:
        raise ValueError("职类核对需要一份完整的候选复核结果")
    if not pooled:
        cleaned = topic_fields(topics)
        topics = [t | fields for t, fields in zip(topics, cleaned, strict=True)]
    source_count = len(jobs)
    conflicts = 0
    if proxy:
        jobs, conflicts = unique_bodies(jobs)
    index = Index(jobs, body_only=proxy)
    extra = {}
    if pooled:
        checked = check_export(topics, index, corpus_sha256, k)
        extra = {"depth": topics["depth"], "pool_sha256": topics["pool_sha256"],
                 "assessed": sum(len(t["grades"]) for t in checked),
                 "zero_topics": sum(not any(t["grades"].values()) for t in checked)}
        if audit:
            extra["family_audit"] = family_audit(jobs, checked)
        topics = checked
    known = {j.id for j in jobs}
    rows = []
    for topic in topics:
        name, query = topic["name"], topic["query"]
        if proxy:
            grades = {j.id: 1 for j in jobs if j.family == name}
        else:
            grades = topic.get("grades")
        if not pooled:
            check_grades(grades, known)
        rankings = {}
        for model in PAIRED_MODELS:
            hits = index.search(query, model=model, limit=k, collapse=False).hits
            rankings[model] = [grades[h.job.id] if pooled else grades.get(h.job.id, 0) for h in hits]
        rows.append(score_row(name, query, list(grades.values()), rankings, k, proxy=proxy))
    mode = "pool" if pooled else "proxy" if proxy else "judgments"
    return {**extra, "mode": mode, "k": k, "source": source_count,
            "documents": len(jobs), "conflicts": conflicts, "topics": rows,
            **summarize(rows, proxy=proxy)}


def evaluate(path: Path, topics: Path, *, proxy: bool, k: int, audit: bool = False) -> dict:
    corpus = digest(path)
    record = benchmark(list(load(path)), read_json(topics),
                       proxy=proxy, k=k, corpus_sha256=corpus, audit=audit)
    record["corpus_sha256"] = corpus
    record["topics_sha256"] = digest(topics)
    return record
