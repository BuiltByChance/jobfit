import json
import tempfile
import unittest
from pathlib import Path

from jobfit_ir.corpus import load
from jobfit_ir.evaluate import evaluate
from jobfit_ir.report import render
from jobfit_ir.review import create_pool, render_pool, topic_fields
from jobfit_ir.search import Index, PAIRED_MODELS

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"
JOBS = EXAMPLES / "jobs.jsonl"
TOPICS = EXAMPLES / "judgments.json"


def save_json(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
    return path


def filled(pool, grade=0):
    export = {k: pool[k] for k in ("schema", "depth", "pool_sha256", "corpus_sha256")}
    export["state"] = "complete"
    export["topics"] = [
        {k: t[k] for k in ("name", "query", "intent")} | {"grades": dict.fromkeys(t["ids"], grade)}
        for t in pool["topics"]
    ]
    return export


class ReviewTest(unittest.TestCase):
    def setUp(self):
        dest = tempfile.TemporaryDirectory()
        self.addCleanup(dest.cleanup)
        self.folder = Path(dest.name)
        self.results = self.folder / "answers.json"
        self.pool = create_pool(JOBS, TOPICS, 5, 53)

    def score(self, data, k=5, source=JOBS, proxy=False):
        return evaluate(source, save_json(self.results, data), k=k, proxy=proxy)

    def test_both_rankings_are_covered_and_no_labels_are_supplied(self):
        self.assertEqual(PAIRED_MODELS, ("cosine", "bm25f"))
        index = Index(load(JOBS))
        combined = set()
        for topic in self.pool["topics"]:
            expected = {hit.job.id for model in PAIRED_MODELS for hit in
                        index.search(topic["query"], model=model, limit=5, collapse=False).hits}
            self.assertCountEqual(topic["ids"], expected)
            self.assertNotIn("grades", topic)
            combined.update(expected)
        self.assertEqual(self.pool["records"].keys(), combined)
        for item in self.pool["records"].values():
            for key in ("family", "score", "url", "rank", "model"):
                self.assertNotIn(key, item)

    def test_shuffle_is_reproducible_without_changing_which_pairs_are_graded(self):
        self.assertEqual(create_pool(JOBS, TOPICS, 5, 53), self.pool)
        new = create_pool(JOBS, TOPICS, 5, 54)
        self.assertNotEqual(new["topics"], self.pool["topics"])
        self.assertEqual(new["pool_sha256"], self.pool["pool_sha256"])

    def test_complete_grades_work_for_smaller_k_and_reveal_no_job_text_in_report(self):
        result = self.score(filled(self.pool, grade=2), k=1)
        self.assertEqual(result["mode"], "pool")
        self.assertEqual(result["depth"], 5)
        self.assertEqual(result["assessed"], sum(len(t["ids"]) for t in self.pool["topics"]))
        self.assertEqual(result["zero_topics"], 0)
        for model in PAIRED_MODELS:
            self.assertEqual(result["mean"][model], {"precision": 1, "ndcg": 1, "mrr": 1})
        html = render(result)
        self.assertNotIn("云帆科技", html)
        self.assertNotIn("example-24", html)

    def test_fully_reviewed_all_zero_topics_are_honest_zeroes(self):
        result = self.score(filled(self.pool))
        self.assertEqual(result["zero_topics"], len(self.pool["topics"]))
        self.assertTrue(all(all(g == 0 for g in row["bm25f"]["rank_grades"])
                            for row in result["topics"]))
        for model in PAIRED_MODELS:
            self.assertEqual(result["mean"][model], {"precision": 0, "ndcg": 0, "mrr": 0})

    def test_draft_foreign_file_and_unreviewed_depth_are_rejected(self):
        export = filled(self.pool)
        other = self.folder / "other.jsonl"
        other.write_bytes(JOBS.read_bytes() + b"\n")
        for data, kwargs in [
            (export | {"state": "draft"}, {}), (export, {"source": other}),
            (export, {"k": 6}), (export, {"proxy": True}),
            (export | {"pool_sha256": "x"}, {}), (export | {"schema": "unknown"}, {}),
        ]:
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                self.score(data, **kwargs)

    def test_missing_extra_invalid_grades_and_changed_intent_are_rejected(self):
        for change in ("omitted", "extra", "intent", "boolean", "invalid"):
            export = filled(self.pool)
            t = export["topics"][0]
            grades = t["grades"]
            item = next(iter(grades))
            if change == "omitted":
                del grades[item]
            elif change == "extra":
                grades["unknown"] = 1
            elif change == "intent":
                t["intent"] = "换了标准"
            else:
                grades[item] = True if change == "boolean" else 3
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.score(export)

    def test_zero_matches_bad_queries_and_invalid_depth_do_not_create_an_empty_task(self):
        topic = {"name": "演示", "query": "zzzznonexistentword"}
        for items in (None, [], [topic, topic], [None], [{"name": "演示", "query": 5}]):
            with self.assertRaises(ValueError):
                topic_fields(items)
        for depth in (0, 101):
            with self.assertRaises(ValueError):
                create_pool(JOBS, TOPICS, depth, 42)
        path = save_json(self.folder / "empty.json", [topic])
        with self.assertRaisesRegex(ValueError, "未命中"):
            create_pool(JOBS, path, 3, 42)

    def test_pasted_queries_and_posting_descriptions_are_text(self):
        marker = "</script><script>alert(1)</script>"
        self.pool["topics"][0]["intent"] = marker
        next(iter(self.pool["records"].values()))["duties"] = marker
        html = render_pool(self.pool)
        self.assertNotIn(marker, html)
        self.assertNotIn(".innerHTML", html)
        self.assertEqual(json.loads(html.partition('id="pool">')[2].partition("</script>")[0]),
                         json.loads(json.dumps(self.pool)))
