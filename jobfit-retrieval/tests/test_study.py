import copy
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from jobfit_ir.__main__ import main
from jobfit_ir.corpus import Job, load, save
from jobfit_ir.evaluate import evaluate, unique_bodies
from jobfit_ir.report import render
from jobfit_ir.search import Index, MODELS, PAIRED_MODELS
from jobfit_ir.study import checksum, freeze, restore, study

ROOT = Path(__file__).resolve().parents[1] / "examples"
JOBS = ROOT / "jobs.jsonl"
TOPICS = ROOT / "body-queries.json"


class StudyTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name)
        self.data = freeze(JOBS, TOPICS)

    def check_against_jobs(self, data, jobs, k):
        idx = Index(unique_bodies(list(load(jobs)))[0], body_only=True)
        record = study(data, k)
        for t in record["topics"]:
            by_doc = {d["doc"]: d for d in t["details"]}
            for model in MODELS:
                direct = idx.search(t["query"], model=model, limit=k, collapse=False)
                self.assertEqual(t["matches"], direct.matches)
                for n, (doc, hit) in enumerate(zip(t[model]["top"], direct.hits, strict=True), 1):
                    row = by_doc[doc]
                    self.assertEqual(idx.jobs[doc - 1].id, hit.job.id)
                    self.assertEqual(row["grade"], int(t["name"] == hit.job.family))
                    self.assertEqual(row[model]["rank"], n)
                    self.assertEqual(row[model]["score"], hit.score)
                    self.assertAlmostEqual(sum(e["contribution"] for e in row[model]["evidence"]),
                                           hit.score)

    def test_replay_matches_all_rankings_and_previous_proxy_metrics(self):
        self.check_against_jobs(json.loads(json.dumps(self.data)), JOBS, 12)
        r = study(self.data, 7)
        self.assertEqual(set(r["mean"]), {"1", "3", "5", "7", "10", "20"})
        old = evaluate(JOBS, TOPICS, proxy=True, k=7)
        for m in PAIRED_MODELS:
            self.assertEqual(r["mean"]["7"][m], old["mean"][m])

    def test_private_text_and_nonquery_terms_do_not_leave_the_input(self):
        fixture = self.tmp / "private.jsonl"
        def job(key, duties, family):
            return Job(key, "隐藏标题", "隐藏公司", "校招", ("隐藏城市",), duties,
                       "privateword", ("隐藏技能",), family, "隐藏学历", "https://example.org")
        save(fixture, [job("id-z", "Java !", "开发"), job("id-a", "Java ?", "其它"),
                       job("id-b", "Java !", "开发"), job("id-c", "Python", "开发"),
                       job("id-d", "Python", "其它"), job("id-e", "Go", "")])
        queries = self.tmp / "topics.json"
        queries.write_text(json.dumps([{"name": "开发", "query": "java Java Unknown",
                                        "intent": "private-intent", "grades": {"id-z": 2}}]))
        data = freeze(fixture, queries)
        self.assertEqual(data["postings"], {"java": [[0, 0, 1], [1, 0, 1]], "unknown": []})
        self.assertEqual((data["source"], len(data["docs"]), data["conflicts"]), (6, 2, 1))
        for content in (data, study(data)):
            raw = json.dumps(content, ensure_ascii=False)
            for term in ("隐藏", "private", "example.org", "id-", "其它", "Java !", "Python"):
                self.assertNotIn(term, raw)
        self.check_against_jobs(data, fixture, 2)
        t = study(data)["topics"][0]
        self.assertEqual(t["unknown"], ["unknown"])
        self.assertEqual(t["bm25f"]["top"], [1, 2])
        self.assertEqual(t["bm25f"]["metrics"]["5"]["mrr"], 0.5)

    def test_label_changes_affect_grades_but_not_ranking(self):
        other = copy.deepcopy(self.data)
        labels = [row[0] for row in other["docs"]]
        for row, label in zip(other["docs"], reversed(labels)):
            row[0] = label
        other.pop("feature_sha256")
        other["feature_sha256"] = checksum(other)
        left, right = study(self.data), study(other)
        for a, b in zip(left["topics"], right["topics"]):
            for model in MODELS:
                self.assertEqual(a[model]["top"], b[model]["top"])
        self.assertNotEqual(left["mean"], right["mean"])

    def test_malformed_counts_and_wrong_vocabulary_are_rejected(self):
        for change in ("digest", "missing", "repeated", "too_many", "bad_doc", "boolean",
                       "tiny", "negative", "norm", "extra", "labels", "empty", "out_of_range"):
            payload = copy.deepcopy(self.data)
            payload.pop("feature_sha256")
            first = next(v for v in payload["postings"].values() if v)
            match change:
                case "digest": pass
                case "missing": payload["postings"].pop("java")
                case "repeated": first.append(first[0])
                case "too_many": first[0][1] = 10**8
                case "bad_doc": first[0][0] = -1
                case "boolean": first[0][1] = True
                case "tiny": first[0] = [1]
                case "negative": payload["docs"][0][1] = -1
                case "norm": payload["docs"][0][3] = 0
                case "extra": payload["docs"][0].append("text")
                case "labels":
                    for row in payload["docs"]:
                        row[0] = 0
                case "empty": payload["docs"] = []
                case "out_of_range": first[0][0] = len(payload["docs"])
            payload["feature_sha256"] = checksum(payload) if change != "digest" else "x"
            with self.subTest(change), self.assertRaises(ValueError):
                restore(payload)
        for k in (0, True, 101):
            with self.assertRaises(ValueError):
                study(self.data, k)

    def test_empty_matches_and_limits(self):
        queries = self.tmp / "empty.json"
        queries.write_text(json.dumps([{"name": "后端开发", "query": "nosuchterm"}]))
        t = study(freeze(JOBS, queries))["topics"][0]
        self.assertEqual(t["details"], [])
        self.assertEqual(t["matches"], 0)
        for m in MODELS:
            self.assertFalse(any(t[m]["metrics"]["5"].values()))
        for query in ("?", "j" * 501):
            queries.write_text(json.dumps([{"name": "后端开发", "query": query}]))
            with self.assertRaises(ValueError):
                freeze(JOBS, queries)

    def test_cli_roundtrip_and_no_input_clobbering(self):
        counts = self.tmp / "x.json"
        scores = self.tmp / "scores.json"
        replay = self.tmp / "replay.json"

        def run(*args):
            with patch("sys.argv", ["jobfit_ir", "study", *map(str, args)]), \
                    redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                main()

        run("--file", JOBS, "--topics", TOPICS, "--save-features", counts, "--json", scores)
        page = self.tmp / "report.html"
        run("--features", counts, "--json", replay, "--html", page)
        self.assertEqual(scores.read_bytes(), replay.read_bytes())
        self.assertEqual(page.read_text(encoding="utf-8"),
                         render(json.loads(scores.read_text(encoding="utf-8")), study=True))
        original = counts.read_bytes()
        for args in (("--features", counts, "--json", counts),
                     ("--features", counts, "--topics", TOPICS),
                     ("--features", counts, "--save-features", scores),
                     ("--file", JOBS, "--save-features", counts, "--json", counts)):
            with self.assertRaises(SystemExit):
                run(*args)
        self.assertEqual(counts.read_bytes(), original)

    def test_pasted_topics_are_text_and_interactive_data_is_numeric(self):
        result = study(self.data)
        result["topics"][0]["query"] = "</script><script>alert(1)</script>"
        html = render(result, study=True)
        self.assertNotIn("<script>alert", html)
        self.assertNotIn(".innerHTML", html)
        self.assertNotIn("云帆科技", html)
        self.assertNotIn("example-24", html)
        payload = html.partition('id="data">')[2].partition("</script>")[0]
        self.assertEqual(json.loads(payload), result)
