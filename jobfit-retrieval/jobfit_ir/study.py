"""Replay fixed-query ranking experiments without distributing job descriptions."""

from __future__ import annotations

import hashlib
import json
import math
import re
from array import array
from dataclasses import asdict
from pathlib import Path
from statistics import mean

from .corpus import load
from .evaluate import METRICS, metrics, unique_bodies
from .review import digest, topic_fields
from .search import B, FLAT_B, K1, MODELS, WEIGHTS, Index, PostingIndex, postings
from .tokens import tokens

SCHEMA = "jobfit-body-counts-v1"


def query_terms(query: str) -> tuple[str, ...]:
    terms = tuple(dict.fromkeys(tokens(query)))
    if not terms or len(query) > 500:
        raise ValueError("查询须含有可检索的词，且不超过 500 个字符")
    return terms


def vocabulary(topics: list[dict]) -> list[str]:
    return sorted({t for topic in topics for t in query_terms(topic["query"])})


def checksum(data: dict) -> str:
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                     allow_nan=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def freeze(path: Path, topics: Path) -> dict:
    raw = json.loads(topics.read_text(encoding="utf-8-sig"))
    queries = [{"name": t["name"], "query": t["query"]} for t in topic_fields(raw)]
    terms = vocabulary(queries)
    labels = {t["name"]: n for n, t in enumerate(queries, 1)}
    source = list(load(path))
    jobs, conflicts = unique_bodies(source)
    # unique_bodies retains ascending IDs. Row order therefore breaks ties exactly
    # as the raw search does, without preserving any original ID in the export.
    index = Index(jobs, body_only=True)
    docs = [[labels.get(j.family, 0), *lengths[-2:], norm]
            for j, lengths, norm in zip(jobs, index.lengths, index.norms, strict=True)]
    counts = {t: [[i, req, duty] for i, _, _, _, req, duty in postings(index.inverted[t])]
              for t in terms}
    data = {"schema": SCHEMA, "source": len(source), "conflicts": conflicts,
            "corpus_sha256": digest(path), "topics_sha256": digest(topics),
            "topics": queries, "docs": docs, "postings": counts}
    return {**data, "feature_sha256": checksum(data)}


def natural(value, maximum: int = 2**32 - 1) -> bool:
    return type(value) is int and 0 <= value <= maximum


def restore(data: dict) -> tuple[PostingIndex, list[int]]:
    """Validate the numeric export before using labels, norms or posting offsets."""
    if not isinstance(data, dict) or data.get("schema") != SCHEMA:
        raise ValueError("无法识别检索特征文件格式")
    content = {k: v for k, v in data.items() if k != "feature_sha256"}
    expected = {"schema", "source", "conflicts", "corpus_sha256", "topics_sha256",
                "topics", "docs", "postings"}
    if content.keys() != expected or data.get("feature_sha256") != checksum(content):
        raise ValueError("特征文件不完整或摘要不符")
    for key in ("corpus_sha256", "topics_sha256"):
        if not isinstance(data[key], str) or not re.fullmatch("[0-9a-f]{64}", data[key]):
            raise ValueError("输入摘要格式不正确")
    topics = topic_fields(data["topics"])
    if data["topics"] != [{"name": t["name"], "query": t["query"]} for t in topics]:
        raise ValueError("特征文件仅保留主题名和查询")
    counts, docs = data["postings"], data["docs"]
    if not isinstance(counts, dict) or counts.keys() != set(vocabulary(topics)):
        raise ValueError("倒排表与固定查询词不一致")
    if (not isinstance(docs, list) or not docs or not natural(data["source"])
            or not natural(data["conflicts"])
            or len(docs) + 2 * data["conflicts"] > data["source"]):
        raise ValueError("文档数量与原始记录数不一致")
    labels, lengths, norms = [], [], []
    for row in docs:
        if not isinstance(row, list) or len(row) != 4:
            raise ValueError("文档行应包含职类序号、两个字段长度和向量范数")
        label, req, duty, norm = row
        if (not natural(label, len(topics)) or not natural(req) or not natural(duty)
                or type(norm) not in (int, float) or not 0 <= norm <= 1e20
                or (norm < 1 if req + duty else norm != 0)):
            raise ValueError("文档长度、职类序号或向量范数无效")
        labels.append(label)
        lengths.append((0, 0, 0, req, duty))
        norms.append(norm)
    if not set(range(1, len(topics) + 1)) <= set(labels):
        raise ValueError("有主题找不到对应职类，请核对数据和主题名")
    inverted = {}
    used = [[0, 0] for _ in docs]
    for t, rows in counts.items():
        if not isinstance(rows, list):
            raise ValueError("词频表应为数组")
        entries = array("I")
        previous = -1
        for item in rows:
            if not isinstance(item, list) or len(item) != 3:
                raise ValueError("词频行应包含文档序号和两个字段的次数")
            i, req, duty = item
            if (not natural(i, len(docs) - 1) or i <= previous or not natural(req)
                    or not natural(duty) or req + duty == 0):
                raise ValueError("词频值无效或文档序号未严格递增")
            previous = i
            used[i][0] += req
            used[i][1] += duty
            if any(n > length for n, length in zip(used[i], lengths[i][-2:])):
                raise ValueError("查询词的出现总数超过字段长度")
            entries.extend((i, 0, 0, 0, req, duty))
        inverted[t] = entries
    return PostingIndex(inverted, lengths, norms), labels


def compare(index: PostingIndex, labels: list[int], target: int, topic: dict,
            k: int, cutoffs: list[int]) -> dict:
    terms = query_terms(topic["query"])
    positives = labels.count(target)
    scores, ranks, weights, selected = {}, {}, {}, set()
    for model in MODELS:
        totals, idfs, q_norm = index.score(terms, model)
        order = sorted(totals, key=lambda i: (-totals[i], i))
        ranks[model] = {i: rank for rank, i in enumerate(order, 1)}
        selected.update(order[:k])
        weights[model] = (idfs, q_norm)
        scores[model] = totals
    # Labels enter only after ranking. Store raw frequencies for the top-k union.
    frequencies = {i: {} for i in selected}
    for t in terms:
        for i, *tf in postings(index.inverted[t]):
            if i in selected:
                frequencies[i][t] = tf
    row = {**topic, "positives": positives, "matches": len(scores["cosine"]),
           "terms": list(terms), "unknown": [t for t in terms if not index.df(t)]}
    for model in MODELS:
        order = list(ranks[model])[:max(cutoffs)]
        grades = [int(labels[i] == target) for i in order]
        results = {str(n): metrics(grades, [1] * min(positives, n), n) for n in cutoffs}
        row[model] = {"top": [i + 1 for i in order[:k]], "metrics": results}
    details = []
    for i in sorted(selected):
        item = {"doc": i + 1, "label": labels[i], "grade": int(labels[i] == target),
                "lengths": list(index.lengths[i][-2:]), "norm": index.norms[i]}
        for model in MODELS:
            evidence = index.explain(i, model, *weights[model], frequencies[i])
            score = scores[model][i]
            if not math.isclose(math.fsum(t.contribution for t in evidence), score,
                                abs_tol=1e-12):
                raise ValueError("逐词贡献合计与倒排索引得分不一致")
            item[model] = {"rank": ranks[model][i], "score": score,
                           "evidence": [asdict(t) for t in evidence]}
        details.append(item)
    row["details"] = details
    return row


def study(data: dict, k: int = 5) -> dict:
    if type(k) is not int or not 1 <= k <= 100:
        raise ValueError("k 必须介于 1 和 100 之间")
    index, labels = restore(data)
    cutoffs = sorted({1, 3, 5, 10, 20, k})
    rows = [compare(index, labels, i, t, k, cutoffs)
            for i, t in enumerate(data["topics"], 1)]
    macro = {
        str(n): {m: {metric: mean(t[m]["metrics"][str(n)][metric] for t in rows)
                     for metric in METRICS} for m in MODELS} for n in cutoffs
    }
    metadata = {key: data[key] for key in (
        "source", "conflicts", "corpus_sha256", "topics_sha256", "feature_sha256"
    )}
    parameters = {"k1": K1, "flat_b": FLAT_B, "weights": list(WEIGHTS[-2:]),
                  "field_b": list(B[-2:]), "mean_length": index.mean_length,
                  "mean_fields": [sum(pair) / len(labels) for pair in
                                  zip(*(lengths[-2:] for lengths in index.lengths))]}
    return {**metadata, "mode": "proxy", "documents": len(labels), "k": k,
            "parameters": parameters, "mean": macro, "topics": rows}
