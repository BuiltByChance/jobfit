import copy
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

from jobfit_ir.__main__ import main
from jobfit_ir.corpus import Job, load, save
from jobfit_ir.evaluate import evaluate
from jobfit_ir.features import checksum
from jobfit_ir.replay import freeze_pool, replay
from jobfit_ir.report import render
from jobfit_ir.review import create_pool, read_json
from jobfit_ir.search import Index, PAIRED_MODELS

EXAMPLES = Path(__file__).resolve().parents[1] / "examples"
JOBS = EXAMPLES / "jobs.jsonl"
QUERIES = EXAMPLES / "judgments.json"


def answer(pool: dict, path: Path):
    data = {k: pool[k] for k in ("schema", "corpus_sha256", "pool_sha256", "depth")}
    data["state"] = "complete"
    data["topics"] = [
        {k: t[k] for k in ("name", "query", "intent")}
        | {"grades": {key: (j % 3 if i else 0) for j, key in enumerate(t["ids"])}}
        for i, t in enumerate(pool["topics"])
    ]
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return data


class ReplayTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        self.answers = self.tmp / "复核.json"
        self.export = answer(create_pool(JOBS, QUERIES, 5, 9), self.answers)
        self.data = freeze_pool(JOBS, self.answers, sample=True)

    def assert_equivalent(self, source, data, k):
        result = replay(data, k)
        index = Index(load(source))
        ids = sorted(index.ordinals)
        result.pop("sample")
        result.pop("feature_sha256")
        for row in result["topics"]:
            for model in PAIRED_MODELS:
                direct = index.search(row["query"], model=model, limit=k, collapse=False)
                for hit, expected in zip(row[model].pop("hits"), direct.hits, strict=True):
                    self.assertEqual(ids[hit["doc"] - 1], expected.job.id)
                    self.assertEqual(hit["score"], expected.score)
                    self.assertEqual(hit["evidence"], [asdict(term) for term in expected.evidence])
        self.assertEqual(result, evaluate(source, self.answers, proxy=False, k=k))

    def test_every_grade_rank_term_and_metric_matches_including_zeroes_and_short_lists(self):
        for k in (1, 3, 5):
            self.assert_equivalent(JOBS, json.loads(json.dumps(self.data)), k)
        r = replay(self.data)
        self.assertGreater(r["zero_topics"], 0)
        self.assertEqual(len(r["topics"][-1]["bm25f"]["hits"]), 1)
        for k in (0, False, 6, 1.0):
            with self.assertRaises(ValueError):
                replay(self.data, k)

    def test_unsorted_tied_copies_stay_separate_without_text_identifiers_or_intent(self):
        source = self.tmp / "source.jsonl"
        queries = self.tmp / "queries.json"
        def job(key):
            return Job(key, "隐藏标题", "隐藏公司", "校招", ("隐藏城市",), "Java 虚构隐私段落",
                       "隐藏要求", ("隐藏技能",), "职类名称", "隐藏学历", "https://example.org")
        save(source, [job("private-z"), job("private-a"), job("private-c")])
        marker = "</script><script>example()</script>"
        queries.write_text(json.dumps([{"name": "方向", "query": "Java " + marker,
                                        "intent": "意图字段"}]), encoding="utf-8")
        answer(create_pool(source, queries, 2, 3), self.answers)
        data = freeze_pool(source, self.answers)
        result = replay(data, 2)
        self.assertEqual(result["assessed"], 2)
        self.assertEqual([h["doc"] for h in result["topics"][0]["cosine"]["hits"]], [1, 2])
        self.assert_equivalent(source, data, 2)
        for raw in (json.dumps(data, ensure_ascii=False), render(result)):
            for word in ("隐藏标题", "隐藏公司", "隐藏城市", "虚构隐私段落", "隐藏要求", "隐藏技能",
                         "职类名称", "隐藏学历", "example.org", "意图字段", "private-"):
                self.assertNotIn(word, raw)
        self.assertNotIn(marker, render(result))

    def test_grades_cannot_influence_rank_or_term_contributions(self):
        modified = copy.deepcopy(self.data)
        for t in modified["topics"]:
            for pair in t["grades"]:
                pair[1] = 2
        modified.pop("feature_sha256")
        modified["feature_sha256"] = checksum(modified)
        a, b = replay(self.data), replay(modified)
        self.assertNotEqual(a["mean"], b["mean"])
        for x, y in zip(a["topics"], b["topics"], strict=True):
            for model in PAIRED_MODELS:
                self.assertEqual(x[model]["hits"], y[model]["hits"])

    def test_repeats_are_counted_within_the_returned_list_and_query_only(self):
        source = self.tmp / "copies.jsonl"
        queries = self.tmp / "queries.json"
        save(source, [
            Job("z", "Java", "乙", "实习", ("上海",), "1. Java 后端开发"),
            Job("x", "Java", "甲", "实习", ("天津",), "Java 后端开发"),
            Job("y", "Java", "丙", "实习", ("广州",), "Java 前端开发"),
        ])
        queries.write_text(json.dumps([{"name": t, "query": "Java"} for t in ("a", "b")]),
                           encoding="utf-8")
        base = answer(create_pool(source, queries, 3, 11), self.answers)
        base["topics"][0]["grades"] = {"x": 0, "y": 1, "z": 2}
        base["topics"][1]["grades"] = {"x": 1, "y": 0, "z": 1}
        self.answers.write_text(json.dumps(base), encoding="utf-8")
        plain = replay(freeze_pool(source, self.answers), 3)
        data = freeze_pool(source, self.answers, audit_bodies=True, include_bm25=True)
        self.assertEqual(data["body_groups"], [[[0, 2]], [[0, 2]]])
        report = replay(data, 3)
        audit = report["body_audit"]
        self.assertEqual((audit["groups"], audit["conflicts"], audit["distinct"]), (2, 1, 4))
        self.assertEqual(audit["by_topic"][0]["groups"], [[1, 3]])
        for m in ("cosine", "bm25", "bm25f"):
            self.assertEqual(audit["totals"][m], {
                "all": 6, "all_bodies": 4, "relevant": 4, "relevant_bodies": 3,
                "high": 1, "high_bodies": 1,
            })
            smaller = replay(data, 1)["body_audit"]["totals"][m]
            self.assertEqual((smaller["all"], smaller["all_bodies"]), (2, 2))
            if m in PAIRED_MODELS:
                self.assertEqual(plain["mean"][m], report["mean"][m])
                self.assertEqual(plain["strict"]["mean"][m], report["strict"]["mean"][m])

    def test_invalid_duplicate_groups_are_rejected_before_reporting(self):
        n = len(self.data["topics"])
        first, second = [r[0] for r in self.data["topics"][0]["grades"][:2]]
        for group in ([first, first], [first, 999], [True, first], [first],
                      [first, "2"], [first, second, first]):
            data = {**self.data, "body_groups": [[group]] + [[] for _ in range(n - 1)]}
            data.pop("feature_sha256")
            data["feature_sha256"] = checksum(data)
            with self.subTest(group=group), self.assertRaises(ValueError):
                replay(data)

    def test_empty_descriptions_do_not_form_a_duplicate_group(self):
        source = self.tmp / "no-body.jsonl"
        save(source, [Job(i, "Java", "甲", "实习", (), "") for i in ("x", "y")])
        queries = self.tmp / "queries.json"
        queries.write_text('[{"name":"java","query":"Java"}]', encoding="utf-8")
        answer(create_pool(source, queries, 5, 11), self.answers)
        report = replay(freeze_pool(source, self.answers, audit_bodies=True))
        self.assertEqual(report["body_audit"]["groups"], 0)
        self.assertEqual(report["body_audit"]["totals"]["cosine"]["all_bodies"], 2)

    def test_even_resigned_bad_features_cannot_silently_change_the_pool(self):
        for change in ("digest", "unknown", "name", "row", "count", "negative", "bad_length",
                       "missing", "repeated", "boolean", "id", "wrong", "grade", "depth", "empty"):
            data = copy.deepcopy(self.data)
            data.pop("feature_sha256")
            grades = data["topics"][0]["grades"]
            posting = next(rows[0] for rows in data["postings"].values() if rows)
            match change:
                case "digest": pass
                case "unknown": data["topics"][0]["city"] = "hidden"
                case "name": data["topics"][0]["name"] += " "
                case "row": data["docs"][0].pop()
                case "count": posting[2] = 2**32
                case "negative": posting[1] = -1
                case "bad_length": data["docs"][0][1] = False
                case "missing": grades.pop()
                case "repeated": grades.append(grades[0])
                case "boolean": grades[0][1] = True
                case "id": grades[0][0] = False
                case "wrong": grades[0][0] = len(data["docs"])
                case "grade": grades[0][1] = 3
                case "depth": data["depth"] = 101
                case "empty": data["docs"] = []
            data["feature_sha256"] = checksum(data) if change != "digest" else "x"
            with self.subTest(change=change), self.assertRaises(ValueError):
                replay(data)

    def test_only_complete_exports_of_the_current_candidate_pool_are_accepted(self):
        for data in ([], self.export | {"state": "draft"}, self.export | {"pool_sha256": "x"},
                     self.export | {"corpus_sha256": "x"}):
            self.answers.write_text(json.dumps(data), encoding="utf-8")
            with self.assertRaises(ValueError):
                freeze_pool(JOBS, self.answers)

    def test_cli_replays_without_original_records_and_rejects_file_collisions(self):
        def run(*args):
            with patch("sys.argv", ["jobfit_ir", "replay", *map(str, args)]), \
                    redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                main()

        path = self.tmp / "counts.json"
        results = self.tmp / "results.json"
        page = self.tmp / "page.html"
        source = ["--file", JOBS, "--topics", self.answers]
        run(*source, "--save-features", path, "--json", results)
        expected = results.read_bytes()
        with patch("jobfit_ir.replay.load", side_effect=AssertionError("reopened corpus")):
            run("--features", path, "--json", results, "--html", page)
        self.assertEqual(expected, results.read_bytes())
        self.assertTrue(read_json(results)["sample"])
        self.assertEqual(page.read_text(encoding="utf-8"), render(read_json(results)))
        originals = [p.read_bytes() for p in (self.answers, path)]
        for args in (["--features", path, "--json", path], ["--file", JOBS],
                     [*source, "--json", self.answers], [*source, "--save-features", path, "--json", path],
                     ["--features", path, "--save-features", results],
                     ["--features", path, "--topics", self.answers]):
            with self.assertRaises(SystemExit):
                run(*args)
        self.assertEqual(originals, [p.read_bytes() for p in (self.answers, path)])
