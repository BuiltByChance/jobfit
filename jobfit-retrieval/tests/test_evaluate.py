import json
import math
import unittest
from pathlib import Path

from jobfit_ir.corpus import Job
from jobfit_ir.evaluate import benchmark, evaluate, metrics, unique_bodies
from jobfit_ir.prepare import without_list_format
from jobfit_ir.report import render


def make(key, requirements, family="开发"):
    return Job(key, "隐藏职位", "隐藏公司", "实习", (), "服务开发", requirements,
               family=family, url="https://example.org/" + key)


class ComparisonTest(unittest.TestCase):
    def test_graded_scores_and_short_lists(self):
        m = metrics([0, 2, 1], [0, 2, 1, 2, 0], 5)
        self.assertEqual(m["precision"], 0.4)
        self.assertEqual(m["mrr"], 0.5)
        self.assertAlmostEqual(m["ndcg"], (3 / math.log2(3) + 0.5) / (3 + 3 / math.log2(3) + 0.5))
        self.assertFalse(any(metrics([], [1], 5).values()))
        with self.assertRaises(ValueError):
            metrics([0], [0], 5)

    def test_grades_must_be_complete_and_valid(self):
        jobs = [make("a", "java")]
        for grades in ({}, {"a": 0}, {"a": -1}, {"b": 1}, {"a": True}, {"a": 3}):
            with self.subTest(grades=grades), self.assertRaises(ValueError):
                benchmark(jobs, [{"name": "自定义", "query": "java", "grades": grades}],
                          proxy=False, k=1)

    def test_changing_relevance_strength_affects_gain_but_not_binary_hits(self):
        early_partial = metrics([1, 2, 0, 0, 0], [2, 1], 5)
        early_strong = metrics([2, 1, 0, 0, 0], [2, 1], 5)
        for key in ("precision", "mrr"):
            self.assertEqual(early_partial[key], early_strong[key])
        self.assertAlmostEqual(early_partial["ndcg"], 0.7967075809905066)
        self.assertEqual(early_strong["ndcg"], 1)
        self.assertEqual(metrics([1, 0], [1, 0], 5), metrics([2, 0], [2, 0], 5))

    def test_strict_supplement_includes_empty_topics_and_keeps_ideal_from_entire_pool(self):
        jobs = [make("a", "java"), make("b", "python")]
        inputs = [{"name": "第一组", "query": "java", "grades": {"a": 1, "b": 2}},
                  {"name": "第二组", "query": "python", "grades": {"b": 2}},
                  {"name": "第三组", "query": "java", "grades": {"a": 1}}]
        result = benchmark(jobs, inputs, proxy=False, k=1)
        self.assertEqual(result["strict"]["zero_topics"], 1)
        for model in ("cosine", "bm25f"):
            t = result["topics"][0]
            self.assertEqual(t["ideal_grades"], [2])
            self.assertEqual(t["ideal_dcg"], 3)
            self.assertEqual(t[model]["dcg"], 1)
            self.assertEqual(t[model]["ndcg"], 1 / 3)
            self.assertEqual(t[model]["rank_grades"], [1])
            self.assertEqual(t[model]["strict"], {"precision": 0, "mrr": 0})
            self.assertEqual(result["mean"][model]["precision"], 1)
            self.assertEqual(result["strict"]["mean"][model], {"precision": 1 / 3, "mrr": 1 / 3})

    def test_proxy_uses_only_body_and_collapses_conflicting_labels(self):
        group = [make("a", "Java"), make("b", "Java", "测试"),
                 make("d", "1、写代码\n2、测代码"), make("c", "任职要求：\n-写代码\n-测代码")]
        jobs, conflicts = unique_bodies(group)
        self.assertEqual((len(jobs), conflicts, jobs[0].id), (1, 1, "c"))
        result = benchmark(group, [{"name": "开发", "query": "隐藏公司"}], proxy=True, k=5)
        self.assertEqual(result["mean"]["cosine"]["precision"], 0)
        self.assertEqual(result["mean"]["bm25f"]["ndcg"], 0)
        self.assertNotIn("strict", result)
        self.assertNotIn("ideal_grades", result["topics"][0])

    def test_list_markers_do_not_remove_experience_or_version(self):
        self.assertEqual(without_list_format("一年前端经验\n3.5 版本\n3年以上"),
                         "一年前端经验\n3.5 版本\n3年以上")
        self.assertEqual(without_list_format("工作职责\n一负责\n一编写\n一部署"),
                         "负责\n编写\n部署")

    def test_example_scores_and_no_job_content_in_html(self):
        root = Path(__file__).resolve().parents[1] / "examples"
        r = evaluate(root / "jobs.jsonl", root / "judgments.json", proxy=False, k=5)
        self.assertEqual(r["documents"], 24)
        self.assertEqual(len(r["topics"]), 10)
        self.assertTrue(0 <= r["mean"]["cosine"]["ndcg"] <= 1)
        r["topics"][0]["query"] = "</script><script>alert(1)</script>"
        html = render(r)
        self.assertNotIn("云帆科技", html)
        self.assertNotIn("example-24", html)
        self.assertNotIn("<script>alert(1)", html)
        payload = html.partition('id="data">')[2].partition("</script>")[0]
        self.assertEqual(json.loads(payload), r)
