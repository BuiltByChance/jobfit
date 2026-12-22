"""The interactive list may fold repeated descriptions; individual links remain selectable."""

import unittest
from dataclasses import replace

from jobfit_ir.corpus import Job
from jobfit_ir.search import Index, MODELS
from jobfit_ir.server import PAGE_SIZE, respond

FIRST = Job("00", "Java 后端", "甲公司", "实习", ("广州",), "开发接口", "掌握 SQL",
            degree="本科", url="https://example.org/00")


class OpeningTests(unittest.TestCase):
    def test_filter_and_match_before_counting_or_expanding(self):
        other = replace(FIRST, id="01", title="Java 后端开发", duties="岗位职责\n1. 开发接口",
                        deadline="2027-01-06", url="https://example.org/01")
        variations = [dict(cities=("杭州",)), dict(degree="硕士"), dict(kind="校招"),
                      dict(title="Java 全栈"), dict(title="Go 后端")]
        idx = Index([FIRST, other, *(replace(FIRST, id=f"x{i}", **v)
                                     for i, v in enumerate(variations))])
        filters = dict(city="广州", degree="本科", kind="实习", title="后端")
        for model in MODELS:
            with self.subTest(model=model):
                result = idx.search("java", model=model, **filters)
                self.assertEqual((result.candidates, result.matched_records, result.matches),
                                 (3, 2, 1))
                lead, = result.hits
                self.assertEqual(lead.group_size, 2)
                copies = idx.search("java", model=model, group_id=lead.job.id, **filters)
                full = idx.search("java", model=model, collapse=False, **filters)
                self.assertEqual((copies.matches, copies.matched_records), (2, 2))
                self.assertEqual(copies.hits[0], lead)
                self.assertEqual({h.job for h in copies.hits}, {FIRST, other})
                for hit, source in zip(copies.hits, full.hits, strict=True):
                    self.assertEqual(hit, replace(source, group_size=2))
                    self.assertAlmostEqual(sum(t.contribution for t in hit.evidence), hit.score)
                for bad in ("missing", *(f"x{i}" for i in range(len(variations)))):
                    with self.assertRaises(ValueError):
                        idx.search("java", model=model, group_id=bad, **filters)

    def test_company_different_content_and_missing_text_stay_separate(self):
        idx = Index([FIRST, replace(FIRST, id="b", company="乙公司"),
                     replace(FIRST, id="c", requirements="掌握 SQL 和 Git"),
                     *(replace(FIRST, id=key, duties="", requirements="") for key in ("d", "e"))])
        summary = idx.search("java")
        self.assertEqual(summary.matches, 5)
        for h in summary.hits:
            self.assertEqual(h.group_size, 1)
            self.assertEqual(idx.search("java", group_id=h.job.id).hits, (h,))

    def test_each_model_uses_its_own_representative(self):
        a = replace(FIRST, title="Java cloud services SQL Linux network", duties="Java",
                    requirements="")
        b = replace(a, id="01", title="Go", url="https://example.org/01")
        idx = Index([a, b])
        self.assertNotEqual(idx.search("Java", model="cosine").hits[0].job.id,
                            idx.search("Java", model="bm25f").hits[0].job.id)
        for model in MODELS:
            first, = idx.search("java", model=model).hits
            lead = first.job.id
            rows = idx.search("java", group_id=lead, model=model).hits
            self.assertEqual(rows[0], first)
            for hit in rows:
                standing = next(s for s in idx.standings("java", hit.job.id) if s.model == model)
                self.assertEqual(standing.rank, 1 if hit.job.id == lead else None)
                self.assertEqual(standing.score, hit.score)
            with self.assertRaises(ValueError):
                idx.search("java", group_id=rows[1].job.id, model=model)
        with self.assertRaises(ValueError):
            idx.search("Java", group_id="00", collapse=False)

    def test_pages_keep_individual_urls_without_extra_titles_or_unmatched_records(self):
        n = PAGE_SIZE * 2 + 1
        jobs = [replace(FIRST, id=f"{i:02}", url=f"https://example.org/{i:02}",
                        cities=(f"城市{i}",)) for i in reversed(range(n))]
        idx = Index([*jobs, replace(FIRST, id="z", duties="另一份正文")])
        args = {"query": "java", "model": "bm25"}
        summary = respond(idx, args)
        self.assertEqual((summary["matched_records"], summary["matches"]), (n + 1, 2))
        self.assertEqual({h["job"]["id"]: h["group_size"] for h in summary["hits"]},
                         {"00": n, "z": 1})
        found = []
        for page, count in ((1, PAGE_SIZE), (2, PAGE_SIZE), (3, 1)):
            data = respond(idx, args | {"jobId": "00", "page": page}, route="/openings")
            self.assertEqual((data["jobId"], data["model"], data["total"], data["page"]),
                             ("00", "bm25", n, page))
            self.assertEqual(len(data["hits"]), count)
            found.extend(h["job"]["url"] for h in data["hits"])
        self.assertEqual(found, [j.url for j in reversed(jobs)])
        with self.assertRaises(ValueError):
            respond(idx, args | {"jobId": "00", "page": 4}, route="/openings")
