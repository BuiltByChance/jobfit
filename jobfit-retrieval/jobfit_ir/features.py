"""Shared checks for fixed-query, numeric posting lists."""

from __future__ import annotations

import hashlib
import json
from array import array

from .search import FIELDS, PostingIndex
from .tokens import tokens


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


def natural(value, maximum: int = 2**32 - 1) -> bool:
    return type(value) is int and 0 <= value <= maximum


def restore_index(counts: dict, lengths: list[tuple[int, ...]], norms: list[float],
                  *, width: int) -> PostingIndex:
    """Both the two-field and five-field formats store the active fields at the end."""
    inverted = {}
    used = [[0] * width for _ in lengths]
    padding = [0] * (len(FIELDS) - width)
    for term, rows in counts.items():
        if not isinstance(rows, list):
            raise ValueError("词频表应为数组")
        entries = array("I")
        previous = -1
        for item in rows:
            if not isinstance(item, list) or len(item) != width + 1:
                raise ValueError("词频行应包含文档序号和各字段的词频")
            i, *tf = item
            if (not natural(i, len(lengths) - 1) or i <= previous
                    or not all(map(natural, tf)) or not any(tf)):
                raise ValueError("词频值无效或文档序号未严格递增")
            previous = i
            for j, count in enumerate(tf):
                used[i][j] += count
                if used[i][j] > lengths[i][j - width]:
                    raise ValueError("查询词的出现总数超过字段长度")
            entries.extend((i, *padding, *tf))
        inverted[term] = entries
    return PostingIndex(inverted, lengths, norms)
