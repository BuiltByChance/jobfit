"""Replay full-field, pooled human judgments without the original job descriptions."""

from __future__ import annotations

import math
import re
from dataclasses import asdict
from pathlib import Path
from statistics import mean

from .corpus import load
from .diversity import body_audit, repeated_bodies
from .evaluate import score_row, summarize
from .features import checksum, natural, query_terms, restore_index, vocabulary
from .review import check_export, digest, merge_supplement, read_json, topic_fields
from .search import FIELDS, MODELS, PAIRED_MODELS, Index, PostingIndex, postings

SCHEMA = "jobfit-pool-counts-v1"
EXPANDED = "jobfit-expanded-counts-v1"
DIGESTS = ("corpus_sha256", "topics_sha256", "pool_sha256")


def freeze_pool(path: Path, answers: Path, *, sample: bool = False, audit_bodies: bool = False,
                include_bm25: bool = False, supplement: Path | None = None) -> dict:
    payload = read_json(answers)
    if not isinstance(payload, dict):
        raise ValueError("需要完整的复核导出文件")
    corpus = digest(path)
    index = Index(load(path))
    checked = check_export(payload, index, corpus, 1)
    expanded = include_bm25 or supplement is not None
    if expanded:
        extra = read_json(supplement) if supplement else None
        if supplement and not isinstance(extra, dict):
            raise ValueError("补充复核文件格式无效")
        checked, added = merge_supplement(index, payload, checked, extra)
    # Build norms in original input order, then renumber by ascending ID. This
    # preserves both floating-point sums and the original tie-breaker.
    order = sorted(range(len(index.jobs)), key=lambda i: index.jobs[i].id)
    numbers = {i: number for number, i in enumerate(order)}
    docs = [[*index.lengths[i], index.norms[i]] for i in order]
    topics = []
    for t in checked:
        grades = sorted([numbers[index.ordinals[key]], grade] for key, grade in t["grades"].items())
        topics.append({"name": t["name"], "query": t["query"], "grades": grades})
    counts = {term: sorted([numbers[i], *tf] for i, *tf in postings(index.inverted[term]))
              for term in vocabulary(topics)}
    data = {"schema": SCHEMA, "sample": sample, "source": len(docs), "depth": payload["depth"],
            "corpus_sha256": corpus, "topics_sha256": digest(answers),
            "pool_sha256": payload["pool_sha256"], "docs": docs, "topics": topics,
            "postings": counts}
    if expanded:
        data.update(schema=EXPANDED, added=added,
                    supplement_sha256=digest(supplement) if supplement else None)
    if audit_bodies:
        data["body_groups"] = repeated_bodies(index, checked, numbers)
    return {**data, "feature_sha256": checksum(data)}


def restore_pool(data: dict) -> PostingIndex:
    if not isinstance(data, dict) or data.get("schema") not in (SCHEMA, EXPANDED):
        raise ValueError("需要基于人工复核的全字段数值文件")
    content = {k: v for k, v in data.items() if k != "feature_sha256"}
    keys = {"schema", "sample", "source", "depth", *DIGESTS, "docs", "topics", "postings"}
    if "body_groups" in data:
        keys.add("body_groups")
    if data["schema"] == EXPANDED:
        keys.update(("added", "supplement_sha256"))
    if content.keys() != keys or data.get("feature_sha256") != checksum(content):
        raise ValueError("特征文件不完整或摘要不符")
    if not all(isinstance(data[k], str) and re.fullmatch("[0-9a-f]{64}", data[k]) for k in DIGESTS):
        raise ValueError("输入摘要格式不正确")
    if data["schema"] == EXPANDED:
        added, sha = data["added"], data["supplement_sha256"]
        if (not natural(added) or (added == 0 and sha is not None)
                or (added and (not isinstance(sha, str) or not re.fullmatch("[0-9a-f]{64}", sha)))):
            raise ValueError("补评数量或输入摘要无效")
    docs = data["docs"]
    if (type(data["sample"]) is not bool or not natural(data["depth"], 100) or not data["depth"]
            or not isinstance(docs, list) or not docs or not natural(data["source"])
            or len(docs) != data["source"]):
        raise ValueError("复核深度或文档信息无效")
    topics = topic_fields(data["topics"])
    for t, fields in zip(data["topics"], topics, strict=True):
        if (t.keys() != {"name", "query", "grades"} or t["name"] != fields["name"]
                or t["query"] != fields["query"] or not isinstance(t["grades"], list)):
            raise ValueError("主题仅包含名称、查询和数值标注")
    counts = data["postings"]
    if not isinstance(counts, dict) or counts.keys() != set(vocabulary(topics)):
        raise ValueError("倒排表与固定查询词不一致")
    lengths, norms = [], []
    for row in docs:
        if not isinstance(row, list) or len(row) != len(FIELDS) + 1:
            raise ValueError("每条记录需有五个字段长度和向量范数")
        *sizes, norm = row
        if (not all(map(natural, sizes)) or type(norm) not in (int, float)
                or not 0 <= norm <= 1e20 or (norm < 1 if any(sizes) else norm != 0)):
            raise ValueError("字段长度或向量范数无效")
        lengths.append(tuple(sizes))
        norms.append(norm)
    return restore_index(counts, lengths, norms, width=len(FIELDS))


def checked_grades(rows: list, expected: set[int]) -> dict[int, int]:
    grades = {}
    for row in rows:
        if (not isinstance(row, list) or len(row) != 2 or not natural(row[0])
                or row[0] in grades or not natural(row[1], 2)):
            raise ValueError("候选行号或等级无效，同一查询中不得重复判断")
        grades[row[0]] = row[1]
    if not expected or grades.keys() != expected:
        raise ValueError("重排后的候选与复核范围不同，不能把未评岗位当作 0 分")
    return grades


def replay_topic(index: PostingIndex, topic: dict, depth: int, k: int, models: tuple) -> dict:
    terms = query_terms(topic["query"])
    # Score the complete index first. The grades play no part in selecting hits.
    scores = {m: index.score(terms, m) for m in models}
    orders = {m: sorted(s, key=lambda i: (-s[i], i))[:depth] for m, (s, _, _) in scores.items()}
    grades = checked_grades(topic["grades"], set().union(*orders.values()))
    ranked = {m: [grades[i] for i in ids[:k]] for m, ids in orders.items()}
    row = score_row(topic["name"], topic["query"], list(grades.values()), ranked, k)
    if "bm25" in models:
        # The assessment pool uses the original depth, even when reporting a smaller k.
        initial = set().union(*(orders[m] for m in PAIRED_MODELS))
        additions = [{"rank": rank, "doc": i + 1, "grade": grades[i]}
                     for rank, i in enumerate(orders["bm25"], 1) if i not in initial]
        previous = score_row(topic["name"], topic["query"], [grades[i] for i in initial],
                             {m: ranked[m] for m in PAIRED_MODELS}, k)
        row["added"] = len(additions)
        row["pool_change"] = {
            "additions": additions,
            "initial_ideal_grades": previous["ideal_grades"],
            "initial_ideal_dcg": previous["ideal_dcg"],
            "initial_ndcg": {m: previous[m]["ndcg"] for m in PAIRED_MODELS},
        }
    selected = {i: {} for order in orders.values() for i in order[:k]}
    for term in terms:
        for i, *tf in postings(index.inverted[term]):
            if i in selected:
                selected[i][term] = tf
    for model, (totals, idfs, q_norm) in scores.items():
        hits = []
        for i in orders[model][:k]:
            parts = index.explain(i, model, idfs, q_norm, selected[i])
            if not math.isclose(math.fsum(t.contribution for t in parts), totals[i], abs_tol=1e-12):
                raise ValueError("逐词贡献与检索分数不一致")
            hits.append({"doc": i + 1, "score": totals[i], "evidence": [asdict(t) for t in parts]})
        row[model]["hits"] = hits
    return row


def replay(data: dict, k: int = 5) -> dict:
    index = restore_pool(data)
    if not natural(k, data["depth"]) or not k:
        raise ValueError("k 必须为正整数且不能超过复核深度")
    models = MODELS if data["schema"] == EXPANDED else PAIRED_MODELS
    rows = [replay_topic(index, t, data["depth"], k, models) for t in data["topics"]]
    metadata = {key: data[key] for key in (*DIGESTS, "feature_sha256", "depth", "source", "sample")}
    if "bm25" in models:
        if data["added"] != sum(row["added"] for row in rows):
            raise ValueError("补评数量与重排后的新增候选数量不一致")
        metadata.update(added=data["added"], supplement_sha256=data["supplement_sha256"])
        metadata["pool_change"] = {
            "changed_topics": sum(r["pool_change"]["initial_ideal_dcg"] != r["ideal_dcg"]
                                  for r in rows),
            "initial_ndcg": {m: mean(r["pool_change"]["initial_ndcg"][m] for r in rows)
                             for m in PAIRED_MODELS},
        }
    if "body_groups" in data:
        metadata["body_audit"] = body_audit(data["topics"], data["body_groups"], rows, models)
    return {**metadata, "mode": "pool", "k": k, "documents": data["source"], "conflicts": 0,
            "assessed": sum(len(t["grades"]) for t in data["topics"]),
            "zero_topics": sum(row["positives"] == 0 for row in rows),
            "topics": rows, **summarize(rows, models)}
