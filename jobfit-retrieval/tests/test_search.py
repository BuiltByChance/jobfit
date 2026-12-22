import math
import unittest

from jobfit_ir.corpus import Job
from jobfit_ir.search import Index, MODELS
from jobfit_ir.tokens import tokens


def job(key, title, duties="", requirements="", cities=("广州",), kind="实习", **extra):
    return Job(key, title, "A", kind, cities, duties, requirements, **extra)


class RetrievalTests(unittest.TestCase):
    def test_technical_boundaries_and_chinese_bigrams(self):
        self.assertEqual(list(tokens("Ｊａｖａ JavaScript Java后端开发 2027")),
                         ["java", "javascript", "java", "后端", "端开", "开发"])
        self.assertEqual(list(tokens("C++ C# .NET C/C++ GoLang node js Vue.js JS")),
                         ["c++", "c#", ".net", "c", "c++", "go", "node.js", "vue", "javascript"])
        self.assertEqual(list(tokens("Spring-Boot spring boot SpringBoot Vue3 K8s")),
                         ["springboot"] * 3 + ["vue", "kubernetes"])

    def test_cosine_matches_hand_calculation(self):
        # The company name contributes the ubiquitous term 'a' to both documents.
        idx = Index([job("1", "Java", "Java SQL"), job("2", "SQL")])
        hit, = idx.search("java java", model="cosine").hits
        weight = (1 + math.log(2)) * (1 + math.log(3 / 2))
        self.assertAlmostEqual(hit.score, weight / math.sqrt(weight ** 2 + 2))
        self.assertEqual(hit.evidence[0].fields, {"职位": 1, "职责": 1})

    def test_field_normalization_and_saturation(self):
        # Equal lengths make every normalization denominator exactly one.
        idx = Index([job("1", "Java", "SQL"), job("2", "SQL", "Java")])
        a, b = idx.search("Java").hits
        self.assertEqual(a.job.id, "1")
        self.assertAlmostEqual(a.score, math.log(1.2) * 2.2 * 3 / 4.2)
        self.assertAlmostEqual(b.score, math.log(1.2))
        self.assertAlmostEqual(idx.search("Java", model="cosine").hits[0].score,
                               idx.search("SQL", model="cosine").hits[0].score)

    def test_flat_bm25_uses_all_and_only_indexed_tokens_for_length(self):
        idx = Index([job("a", "ignore", "Java SQL", "java"),
                     job("b", "Java hidden", "SQL")], body_only=True)
        hit, = idx.search("java", model="bm25").hits
        # Body lengths 3 and 1. Empty or hidden fields cannot inflate the mean.
        freq = 2 / (0.35 + 0.65 * 3 / 2)
        term, = hit.evidence
        self.assertEqual(term.fields, {"要求": 1, "职责": 1})
        self.assertAlmostEqual(term.adjusted_tf, freq)
        self.assertAlmostEqual(hit.score, math.log(2) * 2.2 * freq / (1.2 + freq))

    def test_only_bm25f_distinguishes_a_requirement_from_a_duty(self):
        idx = Index([job("b", "开发", "SQL", "Java"),
                     job("a", "开发", "Java", "SQL")], body_only=True)
        for model in ("cosine", "bm25"):
            a, b = idx.search("Java", model=model).hits
            self.assertEqual((a.job.id, b.job.id), ("a", "b"))
            self.assertEqual(a.score, b.score)
        b, a = idx.search("Java", model="bm25f").hits
        self.assertEqual(b.job.id, "b")
        self.assertGreater(b.score, a.score)

    def test_bm25_matches_bm25f_with_only_duties_and_handles_empty_index_terms(self):
        idx = Index([job("a", "x", "SQL SQL"), job("b", "y", "Java SQL Go"),
                     job("c", "z", "")], body_only=True)
        self.assertEqual(idx.search("SQL", model="bm25").hits,
                         idx.search("SQL", model="bm25f").hits)
        empty = Index([job("a", "Java")], body_only=True)
        self.assertEqual(empty.search("java", model="bm25").hits, ())

    def test_filtered_queries_and_unknown_tokens(self):
        idx = Index([job("a", "Java", cities=("北京",)), job("b", "JavaScript"),
                     job("c", "Go", "Java", cities=("广州", "深圳"), degree="本科"),
                     job("d", "Java", kind="校招")])
        for model in MODELS:
            r = idx.search("Java COBOL", model=model, city="深圳", degree="本科", kind="实习")
            self.assertEqual((r.candidates, r.matches, r.unknown), (1, 1, ("cobol",)))
            self.assertEqual(r.hits[0].job.id, "c")
            self.assertEqual(idx.search("Java", model=model).matches, 3)
            self.assertEqual(idx.search("JS", model=model).hits[0].job.id, "b")
            self.assertFalse(idx.search("COBOL", model=model).hits)
            self.assertFalse(idx.search("Go", model=model, city="上海").hits)

    def test_body_only_hides_label_and_metadata(self):
        idx = Index([job("1", "Java", "SQL", "Go", family="后端", skills=("Python",))],
                    body_only=True)
        self.assertEqual(idx.search("Java 后端 Python 广州 实习").matches, 0)
        self.assertEqual(idx.search("SQL Go").matches, 1)
        with self.assertRaises(ValueError):
            idx.search("SQL", title="Java")

    def test_title_filter_is_token_based(self):
        idx = Index([job("a", "前端开发", "Vue3"), job("b", "全栈开发", "Vue 前端"),
                     job("c", "JavaScript 前端", "Java Vue"), job("d", "Java 后端", "Vue")])
        self.assertEqual(idx.search("Vue", title="前端").matches, 2)
        self.assertEqual(idx.search("Vue", title="java").hits[0].job.id, "d")
        self.assertEqual(idx.search("Vue", title="js 前端").hits[0].job.id, "c")

    def test_identical_descriptions_and_stable_paging(self):
        idx = Index([job("b", "Python", "编码"), job("a", "Python", "编码"),
                     job("c", "Python", "维护")])
        self.assertEqual([h.job.id for h in idx.search("Python").hits], ["a", "c"])
        self.assertEqual(idx.search("Python", limit=1, offset=1).hits[0].job.id, "c")
        self.assertEqual(idx.search("Python", collapse=False).matches, 3)

    def test_comparison_is_exact_beyond_the_first_page_and_respects_filters(self):
        jobs = [job(f"{n:02}", "Java 后端", f"SQL task{n}", degree="本科")
                for n in range(21)] + [
            job("x", "Java 后端", "Java Java", cities=("深圳",), degree="本科"),
            job("y", "Java 后端", "Java Java", degree="硕士"),
            job("z", "Java 后端", "Java Java", kind="校招", degree="本科"),
            job("w", "全栈", "Java Java", degree="本科"),
            job("v", "后端", "Go", degree="本科"),
        ]
        idx = Index(jobs)
        opts = dict(city="广州", title="后端", degree="本科", kind="实习")
        rows = idx.standings("java", "18", **opts)
        self.assertEqual([row.model for row in rows], list(MODELS))
        for row in rows:
            self.assertEqual((row.rank, row.group_rank), (19, 19))
            hit = idx.search("java", model=row.model, offset=16, limit=8, **opts).hits[2]
            self.assertEqual((hit.job.id, hit.score, hit.evidence),
                             ("18", row.score, row.evidence))
        for key in ("unknown", "x", "y", "z", "w", "v"):
            with self.subTest(key), self.assertRaises(ValueError):
                idx.standings("java", key, **opts)

    def test_collapsed_job_never_inherits_a_different_jobs_rank(self):
        idx = Index([job("a", "Java cloud services SQL Linux network", "Java"),
                     job("b", "Go", "Java")])
        rows = idx.standings("Java", "a")
        self.assertEqual(rows[0].rank, None)
        self.assertEqual(rows[-1].rank, 1)
        for row in rows:
            visible, = idx.search("Java", model=row.model).hits
            full = idx.search("Java", model=row.model, collapse=False).hits
            original = next(h for h in full if h.job.id == "a")
            self.assertEqual(row.rank, 1 if visible.job.id == "a" else None)
            self.assertEqual(row.group_rank, 1)
            self.assertEqual((row.score, row.evidence), (original.score, original.evidence))

    def test_evidence_sums_to_score_and_repetitions_do_not_change_query(self):
        idx = Index([job("a", "Java", "MySQL 开发", "熟悉 SpringBoot，能用 Java 维护接口"),
                     job("b", "JS", "Vue 组件开发")])
        for model in MODELS:
            result = idx.search("Java Spring Boot MySQL 开发 开发 Java", model=model)
            self.assertEqual(result.terms, ("java", "springboot", "mysql", "开发"))
            for h in result.hits:
                self.assertAlmostEqual(sum(i.contribution for i in h.evidence), h.score)

    def test_bad_inputs(self):
        with self.assertRaises(ValueError):
            Index([])
        with self.assertRaises(ValueError):
            Index([job("a", "Java"), job("a", "Go")])
        idx = Index([job("1", "Java")])
        for query in ("", "  ", "++", "算法" * 500):
            with self.assertRaises(ValueError):
                idx.search(query)
        with self.assertRaises(ValueError):
            idx.search("SQL", limit=0)
