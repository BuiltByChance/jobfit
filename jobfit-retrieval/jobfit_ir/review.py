"""Create an offline, shuffled candidate pool and verify a completed export."""

from __future__ import annotations

import hashlib
import json
import random
from pathlib import Path

from .corpus import load
from .search import Index, PAIRED_MODELS

SCHEMA = "jobfit-pool-v1"


def read_json(path: Path):
    """Reject ambiguous input before the JSON decoder can discard a judgment."""
    def unique(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError("JSON 中的字段或同一查询下的岗位编号重复，请核对原文件")
        return obj

    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)


def digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def topic_fields(topics) -> list[dict]:
    if not isinstance(topics, list) or not topics:
        raise ValueError("需要一组非空的查询主题")
    clean, names = [], set()
    for item in topics:
        if not isinstance(item, dict):
            raise ValueError("主题需要包含 name 和 query")
        name, query, intent = (item.get(k, "") for k in ("name", "query", "intent"))
        if (not all(isinstance(v, str) for v in (name, query, intent))
                or not name.strip() or not query.strip() or name.strip() in names):
            raise ValueError("主题名称须唯一，查询和名称不能为空，意图说明可省略")
        names.add(name.strip())
        # Never copy previously assigned grades or reference classes into the page.
        clean.append({"name": name.strip(), "query": query.strip(), "intent": intent.strip()})
    return clean


def candidates(index: Index, topic: dict, depth: int):
    if type(depth) is not int or not 1 <= depth <= 100:
        raise ValueError("候选深度须为 1 至 100 之间的整数")
    jobs = {}
    for model in PAIRED_MODELS:
        result = index.search(topic["query"], model=model, limit=depth, collapse=False)
        for hit in result.hits:
            jobs[hit.job.id] = hit.job
    if not jobs:
        raise ValueError(f"主题「{topic['name']}」未命中任何岗位，请检查查询")
    return jobs


def signature(corpus: str, depth: int, topics: list[dict], groups: list[dict]) -> str:
    # Include the intent and membership, not the shuffled order, model names or ranks.
    content = [SCHEMA, corpus, depth, topics, [sorted(group) for group in groups]]
    raw = json.dumps(content, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def create_pool(path: Path, topics: Path, depth: int, seed: int) -> dict:
    queries = topic_fields(read_json(topics))
    corpus = digest(path)
    index = Index(load(path))
    groups = [candidates(index, t, depth) for t in queries]
    rng = random.Random(seed)
    records, prepared = {}, []
    for t, group in zip(queries, groups, strict=True):
        ids = sorted(group)
        rng.shuffle(ids)
        prepared.append({**t, "ids": ids})
        for key in ids:
            j = group[key]
            if key not in records:
                records[key] = {name: getattr(j, name) for name in (
                    "title", "company", "cities", "kind", "degree", "skills", "duties", "requirements"
                )}
    return {"schema": SCHEMA, "depth": depth, "corpus_sha256": corpus,
            "pool_sha256": signature(corpus, depth, queries, groups),
            "topics": prepared, "records": records}


def check_export(payload: dict, index: Index, corpus: str, k: int) -> list[dict]:
    if payload.get("schema") != SCHEMA or payload.get("state") != "complete":
        raise ValueError("请导入已完成的复核结果，草稿不能用于评测")
    if payload.get("corpus_sha256") != corpus:
        raise ValueError("复核结果和岗位文件不属于同一份语料")
    depth = payload.get("depth")
    if type(depth) is not int or not k <= depth <= 100:
        raise ValueError("评价的 k 不得超过生成复核页时的候选深度")
    queries = topic_fields(payload.get("topics"))
    groups = [candidates(index, t, depth) for t in queries]
    if signature(corpus, depth, queries, groups) != payload.get("pool_sha256"):
        raise ValueError("主题、意图或候选集合有变，请重新生成复核页")
    checked = []
    for t, item, group in zip(queries, payload["topics"], groups, strict=True):
        grades = item.get("grades")
        if not isinstance(grades, dict) or grades.keys() != group.keys():
            raise ValueError(f"主题「{t['name']}」存在漏评或额外的岗位")
        if any(type(v) is not int or v not in (0, 1, 2) for v in grades.values()):
            raise ValueError("相关性等级只能是整数 0、1、2")
        checked.append({**t, "grades": grades})
    return checked


def render_pool(pool: dict) -> str:
    data = json.dumps(pool, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    data = data.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    template = Path(__file__).with_name("review.html").read_text(encoding="utf-8")
    return template.replace("<!--CANDIDATES-->", data)
