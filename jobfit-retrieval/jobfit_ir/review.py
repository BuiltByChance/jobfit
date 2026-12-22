"""Create an offline, shuffled candidate pool and verify a completed export."""

from __future__ import annotations

import hashlib
import json
import random
from pathlib import Path

from .corpus import load
from .search import Index, PAIRED_MODELS

SCHEMA = "jobfit-pool-v1"
EXTRA_SCHEMA = "jobfit-supplement-v1"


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
    return make_page(SCHEMA, corpus, depth, queries, groups, seed,
                     signature(corpus, depth, queries, groups))


def make_page(schema, corpus, depth, queries, groups, seed, pool_digest):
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
    return {"schema": schema, "depth": depth, "corpus_sha256": corpus,
            "pool_sha256": pool_digest,
            "topics": prepared, "records": records}


def check_export(payload: dict, index: Index, corpus: str, k: int) -> list[dict]:
    if (not isinstance(payload, dict) or payload.get("schema") != SCHEMA
            or payload.get("state") != "complete"):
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
    return validate_grades(queries, payload["topics"], groups)


def validate_grades(queries, items, groups):
    checked = []
    for t, item, group in zip(queries, items, groups, strict=True):
        grades = item.get("grades")
        if not isinstance(grades, dict) or grades.keys() != group.keys():
            raise ValueError(f"主题「{t['name']}」存在漏评或额外的岗位")
        if any(type(v) is not int or v not in (0, 1, 2) for v in grades.values()):
            raise ValueError("相关性等级只能是整数 0、1、2")
        checked.append({**t, "grades": grades})
    return checked


def additional_candidates(index: Index, checked: list[dict], depth: int):
    """Set difference per query, never by title, body, or other topics' grades."""
    queries, groups = [], []
    for topic in checked:
        hits = index.search(topic["query"], model="bm25", limit=depth, collapse=False).hits
        new = {h.job.id: h.job for h in hits if h.job.id not in topic["grades"]}
        if new:
            queries.append({key: topic[key] for key in ("name", "query", "intent")})
            groups.append(new)
    return queries, groups


def extra_signature(parent, queries, groups):
    # Tie the extra tasks to the initial pool. A later correction to an original
    # grade does not change which extra candidates need review.
    subset = signature(parent["corpus_sha256"], parent["depth"], queries, groups)
    binding = f"{EXTRA_SCHEMA}/{parent['pool_sha256']}/{subset}"
    return hashlib.sha256(binding.encode("ascii")).hexdigest()


def create_supplement(path: Path, answers: Path, seed: int) -> dict | None:
    parent = read_json(answers)
    corpus = digest(path)
    index = Index(load(path))
    checked = check_export(parent, index, corpus, 1)
    queries, groups = additional_candidates(index, checked, parent["depth"])
    if not groups:
        return None
    return make_page(EXTRA_SCHEMA, corpus, parent["depth"], queries, groups, seed,
                     extra_signature(parent, queries, groups))


def merge_supplement(index: Index, parent: dict, checked: list[dict], extra: dict | None):
    """Keep the original answers intact. A complete, disjoint supplement is required."""
    queries, groups = additional_candidates(index, checked, parent["depth"])
    count = sum(map(len, groups))
    if not groups:
        if extra is not None:
            raise ValueError("原有复核已覆盖全部候选，请移除额外标注")
        return checked, 0
    if extra is None:
        raise ValueError(f"还有 {count} 项未评，请先用 supplement 生成补充复核页")
    if (not isinstance(extra, dict) or extra.get("schema") != EXTRA_SCHEMA
            or extra.get("state") != "complete" or type(extra.get("depth")) is not int
            or extra["depth"] != parent["depth"] or extra.get("corpus_sha256") != parent["corpus_sha256"]
            or extra.get("pool_sha256") != extra_signature(parent, queries, groups)
            or topic_fields(extra.get("topics")) != queries):
        raise ValueError("需要与原候选、查询和深度一致的完整补充复核文件")
    additional = validate_grades(queries, extra["topics"], groups)
    by_name = {t["name"]: t["grades"] for t in additional}
    merged = [{**t, "grades": {**t["grades"], **by_name.get(t["name"], {})}} for t in checked]
    return merged, count


def render_pool(pool: dict) -> str:
    data = json.dumps(pool, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    data = data.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    template = Path(__file__).with_name("review.html").read_text(encoding="utf-8")
    return template.replace("<!--CANDIDATES-->", data)
