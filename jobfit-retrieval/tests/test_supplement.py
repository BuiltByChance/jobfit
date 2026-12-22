import copy
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from jobfit_ir.__main__ import main
from jobfit_ir.corpus import load
from jobfit_ir.evaluate import metrics
from jobfit_ir.features import checksum
from jobfit_ir.replay import freeze_pool, replay
from jobfit_ir.review import (check_export, create_pool, create_supplement, digest,
                               read_json, render_pool)
from jobfit_ir.search import Index, MODELS, PAIRED_MODELS

if __package__:
    from .test_replay import JOBS, QUERIES, answer
else:
    from test_replay import JOBS, QUERIES, answer


class SupplementTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.primary = self.folder / "原判断.json"
        self.extra = self.folder / "新增判断.json"
        self.pool = create_pool(JOBS, QUERIES, 5, 100)
        self.base = answer(self.pool, self.primary)
        self.more = create_supplement(JOBS, self.primary, 7)
        self.added = answer(self.more, self.extra)
        self.index = Index(load(JOBS))

    def test_page_contains_exactly_the_new_pairs_and_no_ranks_or_prior_grades(self):
        expected = {}
        for t in self.pool["topics"]:
            result = self.index.search(t["query"], model="bm25", limit=5, collapse=False)
            diff = {h.job.id for h in result.hits} - set(t["ids"])
            if diff:
                expected[t["name"]] = diff
        self.assertTrue(expected)
        self.assertEqual({t["name"]: set(t["ids"]) for t in self.more["topics"]}, expected)
        self.assertEqual(self.more["records"].keys(), set().union(*expected.values()))
        self.assertNotEqual(self.pool["pool_sha256"], self.more["pool_sha256"])
        for t in self.more["topics"]:
            self.assertEqual(t.keys(), {"name", "query", "intent", "ids"})
        for record in self.more["records"].values():
            self.assertFalse({"family", "model", "rank", "score", "grades"} & record.keys())
        self.assertNotIn("bm25", render_pool(self.more).lower())
        with self.assertRaises(ValueError):
            check_export(self.added, self.index, digest(JOBS), 1)

    def test_merge_recomputes_shared_ideal_and_all_three_full_rankings(self):
        original = self.primary.read_bytes()
        data = freeze_pool(JOBS, self.primary, supplement=self.extra)
        self.assertEqual(original, self.primary.read_bytes())
        result = replay(data)
        self.assertEqual(set(result["mean"]), set(MODELS))
        self.assertEqual(result["supplement_sha256"], digest(self.extra))
        self.assertEqual(result["added"], sum(len(t["grades"]) for t in self.added["topics"]))
        self.assertEqual(result["assessed"], result["added"] +
                         sum(len(t["grades"]) for t in self.base["topics"]))
        old = replay(freeze_pool(JOBS, self.primary))
        numbers = sorted(self.index.ordinals)
        extra = {t["name"]: t["grades"] for t in self.added["topics"]}
        for i, (t, row) in enumerate(zip(self.base["topics"], result["topics"], strict=True)):
            values = t["grades"] | extra.get(t["name"], {})
            self.assertEqual(row["ideal_grades"], sorted(values.values(), reverse=True)[:5])
            for m in MODELS:
                hits = self.index.search(t["query"], model=m, limit=5, collapse=False).hits
                ranked = [values[hit.job.id] for hit in hits]
                self.assertEqual(row[m]["rank_grades"], ranked)
                self.assertEqual([numbers[h["doc"]-1] for h in row[m]["hits"]], [h.job.id for h in hits])
                if any(values.values()):
                    for key, value in metrics(ranked, list(values.values()), 5).items():
                        self.assertEqual(row[m][key], value)
                if m in PAIRED_MODELS:
                    self.assertEqual(row[m]["hits"], old["topics"][i][m]["hits"])
                    self.assertEqual(ranked, old["topics"][i][m]["rank_grades"])

    def test_pool_change_recovers_initial_ideal_and_new_ranks_at_full_depth(self):
        first = freeze_pool(JOBS, self.primary)
        expanded = freeze_pool(JOBS, self.primary, supplement=self.extra)
        numbers = sorted(self.index.ordinals)
        new = {t["name"]: t["grades"] for t in self.added["topics"]}
        for k in (1, 3, 5):
            old, result = replay(first, k), replay(expanded, k)
            self.assertNotIn("pool_change", old)
            change = result["pool_change"]
            self.assertEqual(change["initial_ndcg"], {m: old["mean"][m]["ndcg"] for m in PAIRED_MODELS})
            changed, additions = 0, 0
            for a, b in zip(old["topics"], result["topics"], strict=True):
                delta = b["pool_change"]
                self.assertEqual(delta["initial_ideal_grades"], a["ideal_grades"])
                self.assertEqual(delta["initial_ideal_dcg"], a["ideal_dcg"])
                self.assertEqual(delta["initial_ndcg"], {m: a[m]["ndcg"] for m in PAIRED_MODELS})
                changed += a["ideal_dcg"] != b["ideal_dcg"]
                extra = new.get(b["name"], {})
                hits = self.index.search(b["query"], model="bm25", limit=5, collapse=False).hits
                self.assertEqual(delta["additions"], [
                    {"rank": rank, "doc": numbers.index(h.job.id) + 1, "grade": extra[h.job.id]}
                    for rank, h in enumerate(hits, 1) if h.job.id in extra])
                additions += len(delta["additions"])
            self.assertEqual(change["changed_topics"], changed)
            self.assertEqual(additions, result["added"])

    def test_omission_draft_extra_old_candidate_or_wrong_version_stop_evaluation(self):
        with self.assertRaisesRegex(ValueError, "未评"):
            freeze_pool(JOBS, self.primary, include_bm25=True)
        for case in ("wrong", "draft", "source", "missing", "old", "intent", "number", "null",
                     "depth", "order", "boolean", "primary"):
            data = copy.deepcopy(self.added)
            t = data["topics"][0]
            key = next(iter(t["grades"]))
            old = next(q for q in self.base["topics"] if q["name"] == t["name"])
            match case:
                case "wrong": data["pool_sha256"] = "0" * 64
                case "draft": data["state"] = "draft"
                case "source": data["corpus_sha256"] = "a"
                case "missing": del t["grades"][key]
                case "old": t["grades"][next(iter(old["grades"]))] = 2
                case "intent": t["intent"] = "改变意图"
                case "number": t["grades"][key] = 3
                case "null": data = None
                case "depth": data["depth"] = 5.0
                case "order": data["topics"].reverse()
                case "boolean": t["grades"][key] = False
                case "primary": data = self.base
            self.extra.write_text(json.dumps(data), encoding="utf-8")
            with self.subTest(case=case), self.assertRaises(ValueError):
                freeze_pool(JOBS, self.primary, supplement=self.extra)

    def test_existing_all_zero_judgments_stay_in_place_when_the_ideal_changes(self):
        # All initial candidates are zero. New positives may affect the common ideal
        # but must never be assigned to the existing models' results.
        for payload, path, grade in ((self.base, self.primary, 0), (self.added, self.extra, 2)):
            for t in payload["topics"]:
                t["grades"] = dict.fromkeys(t["grades"], grade)
            path.write_text(json.dumps(payload), encoding="utf-8")
        data = freeze_pool(JOBS, self.primary, supplement=self.extra)
        r = replay(data, 1)
        self.assertEqual(r["zero_topics"], len(r["topics"]) - len(self.added["topics"]))
        self.assertEqual(r["pool_change"]["changed_topics"], len(self.added["topics"]))
        self.assertEqual(r["pool_change"]["initial_ndcg"], dict.fromkeys(PAIRED_MODELS, 0.0))
        for t in r["topics"]:
            self.assertEqual(t["ideal_dcg"], 3.0 if t["added"] else 0)
            for m in PAIRED_MODELS:
                self.assertEqual(t[m]["rank_grades"], [0])
        data.pop("feature_sha256")
        data["added"] += 1
        data["feature_sha256"] = checksum(data)
        with self.assertRaisesRegex(ValueError, "补评数量"):
            replay(data)

    def test_already_covered_queries_need_no_empty_task_or_new_grades(self):
        answer(create_pool(JOBS, QUERIES, 1, 1), self.primary)
        self.assertIsNone(create_supplement(JOBS, self.primary, 1))
        result = replay(freeze_pool(JOBS, self.primary, include_bm25=True), 1)
        self.assertEqual(result["added"], 0)
        self.assertEqual(result["pool_change"]["changed_topics"], 0)
        self.assertTrue(all(not t["pool_change"]["additions"] for t in result["topics"]))
        self.assertIsNone(result["supplement_sha256"])
        self.assertIn("bm25", result["mean"])
        with self.assertRaises(ValueError):
            freeze_pool(JOBS, self.primary, supplement=self.extra)

    def test_cli_prevents_overwrites_and_foreign_inputs(self):
        def run(*args):
            with patch("sys.argv", ["jobfit_ir", *map(str, args)]), \
                    redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                main()

        html = self.folder / "补评.html"
        counts = self.folder / "数据.json"
        path = self.folder / "重算.json"
        base = ["--file", JOBS, "--topics", self.primary]
        run("supplement", *base, "--out", html)
        raw = html.read_bytes()
        self.assertIn("jobfit-supplement-v1", raw.decode())
        run("replay", *base, "--supplement", self.extra, "--save-features", counts)
        run("replay", "--features", counts, "--json", path)
        self.assertIn("bm25", read_json(path)["mean"])
        extra = self.extra.read_bytes()
        for args in (["supplement", *base, "--out", html],
                     ["replay", *base, "--supplement", self.extra, "--json", self.extra],
                     ["replay", "--features", counts, "--supplement", self.extra],
                     ["replay", "--features", counts, "--include-bm25"]):
            with self.assertRaises(SystemExit):
                run(*args)
        self.assertEqual(html.read_bytes(), raw)
        self.assertEqual(self.extra.read_bytes(), extra)
