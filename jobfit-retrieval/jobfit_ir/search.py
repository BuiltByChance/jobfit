"""Inverted index with auditable cosine TF-IDF, BM25 and BM25F scores."""

from __future__ import annotations

import heapq
import math
from array import array
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Iterable

from .corpus import Job
from .prepare import body_key
from .tokens import tokens

MODELS = ("cosine", "bm25", "bm25f")
# Existing two-way comparisons and candidate pools must stay reproducible.
PAIRED_MODELS = ("cosine", "bm25f")
FIELDS = ("title", "company", "skills", "requirements", "duties")
LABELS = ("职位", "公司", "技能", "要求", "职责")
WEIGHTS = (3.0, 1.5, 2.5, 1.8, 1.0)
B = (0.30, 0.10, 0.35, 0.65, 0.65)
K1 = 1.2
FLAT_B = 0.65


@dataclass(frozen=True, slots=True)
class Term:
    token: str
    document_frequency: int
    idf: float
    fields: dict[str, int]
    adjusted_tf: float
    contribution: float


@dataclass(frozen=True, slots=True)
class Hit:
    job: Job
    score: float
    evidence: tuple[Term, ...]
    group_size: int = 1


@dataclass(frozen=True, slots=True)
class Standing:
    model: str
    rank: int | None
    group_rank: int
    score: float
    evidence: tuple[Term, ...]


@dataclass(frozen=True, slots=True)
class Result:
    query: str
    model: str
    terms: tuple[str, ...]
    unknown: tuple[str, ...]
    candidates: int
    matches: int
    hits: tuple[Hit, ...]
    matched_records: int


def text_fields(job: Job, body_only: bool):
    if body_only:
        return "", "", "", job.requirements, job.duties
    return job.title, job.company, " / ".join(job.skills), job.requirements, job.duties


def cosine_idf(n: int, df: int) -> float:
    return 1.0 + math.log((n + 1) / (df + 1))


def bm25_idf(n: int, df: int) -> float:
    return math.log1p((n - df + 0.5) / (df + 0.5))


def postings(flat: array):
    # Each row holds the document ordinal followed by five field frequencies.
    it = iter(flat)
    return zip(it, it, it, it, it, it, strict=True)


class PostingIndex:
    """Score posting lists without needing titles, document text or relevance labels."""

    def __init__(self, inverted: dict[str, array], lengths: list[tuple[int, ...]],
                 norms: list[float] | None = None):
        n = len(lengths)
        if not n or (norms is not None and len(norms) != n):
            raise ValueError("文档长度与向量范数必须逐条对应")
        self.inverted = inverted
        self.lengths = lengths
        self.average = tuple(sum(field) / n or 1.0 for field in zip(*lengths))
        # An unused field has fallback mean 1 above, but contributes zero tokens here.
        self.mean_length = sum(map(sum, self.lengths)) / n or 1.0
        # A query-limited index must retain the full vocabulary's document norms.
        if norms is not None:
            self.norms = norms
            return
        self.norms = [0.0] * n
        for token, flat in self.inverted.items():
            idf = cosine_idf(n, self.df(token))
            for index, *tf in postings(flat):
                self.norms[index] += ((1.0 + math.log(sum(tf))) * idf) ** 2
        self.norms = [math.sqrt(norm) for norm in self.norms]

    def df(self, token: str) -> int:
        return len(self.inverted.get(token, ())) // (len(FIELDS) + 1)

    def field_frequency(self, index: int, tf: list[int]) -> float:
        return sum(
            weight * count / (1.0 - b + b * length / avg)
            for weight, count, b, length, avg in zip(
                WEIGHTS, tf, B, self.lengths[index], self.average
            ) if count
        )

    def _term_score(self, i: int, tf: list[int], model: str, idf: float, q_norm: float):
        if model == "cosine":
            freq = 1.0 + math.log(sum(tf))
            return freq, freq * idf * idf / (self.norms[i] * q_norm)
        if model == "bm25":
            length = sum(self.lengths[i])
            freq = sum(tf) / (1.0 - FLAT_B + FLAT_B * length / self.mean_length)
        else:
            freq = self.field_frequency(i, tf)
        return freq, idf * (K1 + 1) * freq / (K1 + freq)

    def score(self, terms, model, candidates=None):
        if model not in MODELS:
            raise ValueError("不支持的检索模型")
        idf_fn = cosine_idf if model == "cosine" else bm25_idf
        idfs = {t: idf_fn(len(self.lengths), self.df(t)) for t in terms if self.df(t)}
        q_norm = math.sqrt(sum(x * x for x in idfs.values()))
        scores = defaultdict(float)
        for token, idf in idfs.items():
            for i, *tf in postings(self.inverted[token]):
                if candidates is None or i in candidates:
                    scores[i] += self._term_score(i, tf, model, idf, q_norm)[1]
        return scores, idfs, q_norm

    def explain(self, i, model, idfs, q_norm, frequencies):
        evidence = []
        for token, idf in idfs.items():
            tf = frequencies.get(token)
            if not tf or not any(tf):
                continue
            fields = {k: v for k, v in zip(LABELS, tf) if v}
            freq, part = self._term_score(i, tf, model, idf, q_norm)
            evidence.append(Term(token, self.df(token), idf, fields, freq, part))
        return tuple(sorted(evidence, key=lambda e: -e.contribution))


class Index(PostingIndex):
    def __init__(self, jobs: Iterable[Job], *, body_only: bool = False):
        self.jobs = tuple(jobs)
        n = len(self.jobs)
        self.ordinals = {job.id: i for i, job in enumerate(self.jobs)}
        if not n or len(self.ordinals) != n:
            raise ValueError("索引需要至少一条记录，且岗位 ID 不能重复")
        self.body_only = body_only
        inverted = defaultdict(lambda: array("I"))
        lengths = []
        self.body_keys = []
        self.title_tokens = []
        for ordinal, job in enumerate(self.jobs):
            counts = [Counter(tokens(f)) for f in text_fields(job, body_only)]
            self.title_tokens.append(frozenset(counts[0]))
            lengths.append(tuple(c.total() for c in counts))
            self.body_keys.append(body_key(job, company=True)
                                  if job.duties or job.requirements else job.id)
            for token in dict.fromkeys(t for field in counts for t in field):
                inverted[token].extend((ordinal, *(c.get(token, 0) for c in counts)))
        super().__init__(inverted, lengths)

    def _scope(self, query, title, city, kind, degree, not_before=None, allowed_ids=None):
        if len(query) > 500 or len(title) > 80:
            raise ValueError("查询最多 500 个字符，职位名条件最多 80 个字符")
        required = set(tokens(title))
        if title.strip() and (not required or self.body_only):
            raise ValueError("请在完整索引中指定有效的职位名关键词")
        terms = tuple(dict.fromkeys(tokens(query)))
        if not terms:
            raise ValueError("请输入技术词、公司名或至少两个连续汉字")
        candidates = {i for i, j in enumerate(self.jobs)
                      if (allowed_ids is None or j.id in allowed_ids)
                      and (not city or city in j.cities)
                      and (not kind or kind == j.kind)
                      and (not degree or degree == j.degree)
                      and (not not_before or not j.deadline or date.fromisoformat(j.deadline) >= not_before)
                      and (not required or required <= self.title_tokens[i])}
        return terms, candidates

    def _representatives(self, scores):
        best = {}
        for i, score in scores.items():
            key = self.body_keys[i]
            rank = (-score, self.jobs[i].id, i)
            if key not in best or rank < best[key]:
                best[key] = rank
        return best

    def standings(self, query: str, job_id: str, *, city: str = "", kind: str = "",
                  degree: str = "", title: str = "", not_before: date | None = None,
                  allowed_ids: frozenset[str] | None = None
                  ) -> tuple[Standing, ...]:
        """Locate one job in each complete filtered result, not just the current page."""
        terms, candidates = self._scope(query, title, city, kind, degree, not_before, allowed_ids)
        i = self.ordinals.get(job_id)
        if i is None or i not in candidates:
            raise ValueError("岗位不在当前查询结果中")
        results = []
        for model in MODELS:
            scores, idfs, q_norm = self.score(terms, model, candidates)
            if i not in scores:
                raise ValueError("岗位不在当前查询结果中")
            best = self._representatives(scores)
            # Different models can choose different copies of the same body.
            # Never attribute a different copy's visible rank to this document.
            representative = best[self.body_keys[i]]
            position = 1 + sum(item < representative for item in best.values())
            rank = position if representative[2] == i else None
            results.append(Standing(model, rank, position, scores[i],
                                    self._explain(i, model, idfs, q_norm)))
        return tuple(results)

    def search(self, query: str, *, model: str = "bm25f", limit: int = 5,
               city: str = "", kind: str = "", degree: str = "", collapse: bool = True,
               offset: int = 0, title: str = "", group_id: str | None = None,
               not_before: date | None = None, allowed_ids: frozenset[str] | None = None,
               display_order: dict[str, int] | None = None) -> Result:
        if model not in MODELS or not 1 <= limit <= 100 or offset < 0:
            raise ValueError("不支持的检索模型、条数或起始位置")
        terms, candidates = self._scope(query, title, city, kind, degree, not_before, allowed_ids)
        if group_id is not None:
            anchor = self.ordinals.get(group_id)
            if not collapse or anchor not in candidates:
                raise ValueError("请从当前搜索结果选择一组岗位")
            # Intersect with the original filters before scoring. Keep global IDF,
            # field averages and norms, so every score matches an uncollapsed search.
            key = self.body_keys[anchor]
            candidates = {i for i in candidates if self.body_keys[i] == key}
        unknown = tuple(t for t in terms if not self.df(t))
        scores, idfs, q_norm = self.score(terms, model, candidates)
        matched_records = len(scores)
        sizes = Counter(self.body_keys[i] for i in scores) if collapse else {}
        if group_id is not None:
            if anchor not in scores or self._representatives(scores)[key][2] != anchor:
                raise ValueError("岗位已不是当前分组的首条结果，请重新搜索")
        elif collapse:
            scores = {i: -neg for neg, _, i in self._representatives(scores).values()}
        if display_order is not None:
            # A database-owned order (matching, salary, latest) changes presentation
            # only. Score the same filtered set and paginate after applying the order.
            if collapse or not all(self.jobs[i].id in display_order for i in scores):
                raise ValueError("自定义顺序需要覆盖未合并的候选岗位")
            top = sorted(scores, key=lambda i: display_order[self.jobs[i].id])[offset:offset + limit]
        else:
            top = heapq.nsmallest(
                offset + limit, scores, key=lambda i: (-scores[i], self.jobs[i].id)
            )[offset:]
        hits = tuple(
            Hit(self.jobs[i], scores[i], self._explain(i, model, idfs, q_norm),
                sizes.get(self.body_keys[i], 1)) for i in top
        )
        return Result(query, model, terms, unknown, len(candidates), len(scores), hits,
                      matched_records)

    def _explain(self, i, model, idfs, q_norm):
        counts = [Counter(tokens(field)) for field in text_fields(self.jobs[i], self.body_only)]
        return self.explain(i, model, idfs, q_norm,
                            {token: [c[token] for c in counts] for token in idfs})
