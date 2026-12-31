import copy
import json
from pathlib import Path
import tempfile
import unittest

import review_quality as quality


class Scoring(unittest.TestCase):
    def setUp(self):
        self.checksum, self.samples = quality.corpus()
        self.example = self.samples["tables"]
        self.row = dict(id="tables", state="OK", inputTokens=20, outputTokens=7, ms=250, omitted=0, items=[
            dict(job=1, point="掌握 MySQL 表设计", status="direct", refs=[1], action="method", local=False),
            dict(job=1, point="有慢查询调优经验优先。", status="boundary", refs=[2], action="scope", local=False)])

    def test_all_samples_have_fixed_expectations(self):
        self.assertEqual(61, len(self.samples))
        self.assertEqual(106, sum(len(v.probes) for v in self.samples.values()))
        self.assertEqual(12, sum(bool(p.actions) for v in self.samples.values() for p in v.probes))
        self.assertEqual(64, len(self.checksum))

    def test_transfer_set_is_independent_and_contrasts_three_kinds_of_evidence(self):
        fingerprint, data = quality.corpus(quality.TRANSFER)
        self.assertNotEqual(fingerprint, self.checksum)
        self.assertEqual(list(data), [f"x{n:02d}" for n in range(1, 13)])
        self.assertEqual([x.probes[0].status for x in data.values()], ["missing", "boundary", "direct"]*4)

    def test_right_status_with_wrong_citation_must_not_pass(self):
        self.assertEqual(2, quality.judge(self.row, self.example)[0]["decisions"])
        self.row["items"][1]["refs"] = [1]
        stats, issues, *_ = quality.judge(self.row, self.example)
        self.assertEqual(2, stats["status"])
        self.assertEqual(1, stats["evidence"])
        self.assertEqual(1, stats["decisions"])
        self.assertEqual({"tables/J1#2/evidence"}, issues)

    def test_missing_evidence_means_no_citations_not_an_empty_subset(self):
        case = self.samples["b01"]
        row = dict(self.row, id="b01", items=[
            dict(job=1, point=case.jobs[0], status="related", refs=[1], action="task", local=False)])
        stats, issues, *_ = quality.judge(row, case)
        self.assertEqual((1, 0, 0), (stats["located"], stats["evidence"], stats["status"]))
        self.assertIn("b01/J1#1/evidence", issues)
        row["items"][0].update(status="missing", refs=[], action="skip")
        self.assertEqual((1, 1), tuple(quality.judge(row, case)[0][k] for k in ("complete", "evidence")))

    def test_no_result_and_partial_result_keep_full_denominator(self):
        for n in (0, 1):
            row = dict(self.row, state="OK" if n else "FORMAT", items=self.row["items"][:n], omitted=n)
            stats, issues, cells, _ = quality.judge(row, self.example)
            self.assertEqual(2, stats["expected"])
            self.assertEqual(n, stats["decisions"])
            self.assertEqual(n, stats["available"])
            self.assertEqual((["boundary", "unresolved"]), list(cells[-1]))
            self.assertIn("tables/J1#2/absent", issues)

    def test_never_credit_one_prediction_twice(self):
        row = dict(self.row, items=[self.row["items"][0]])
        example = quality.Example("a", self.example.jobs, 2, [
            quality.Probe(1, "direct", (1,), point="MySQL", mode="skill"),
            quality.Probe(1, "direct", (1,), point="表设计", mode="skill")], [])
        stats, problems, *_ = quality.judge(row, example)
        self.assertEqual(1, stats["located"])
        self.assertIn("tables/J1#2/ambiguous", problems)

    def test_wrong_action_is_distinct_from_wrong_ownership(self):
        case = self.samples["b07"]
        row = dict(self.row, id="b07", items=[
            dict(job=1, point=case.jobs[0], status="direct", refs=[1, 2], action="keep", local=False)])
        stats, problems, *_ = quality.judge(row, case)
        self.assertEqual((1, 1, 0), (stats["decisions"], stats["actionChecks"], stats["actions"]))
        self.assertEqual({"b07/J1#1/action"}, problems)
        self.row["items"][1].update(status="direct", action="verify")
        stats, problems, *_ = quality.judge(self.row, self.example)
        self.assertEqual(1, stats["overclaims"])
        self.assertIn("tables/J1#2/overclaim", problems)

    def test_disallow_unrelated_ref_extra_data_duplicate_and_impossible_outputs(self):
        for change in (dict(job=0), dict(point="岗位没有写"), dict(refs=[9]), dict(refs=[1, 1]),
                       dict(refs=[True]), dict(status="missing"), dict(tip="no raw input allowed"),
                       dict(action="skip")):
            row = copy.deepcopy(self.row)
            row["items"][0].update(change)
            with self.assertRaises(ValueError):
                quality.judge(row, self.example)
        with self.assertRaises(ValueError):
            quality.judge(dict(self.row, items=self.row["items"]*2), self.example)

    def test_skipped_requirement_cannot_be_used_as_an_extra(self):
        case = self.samples["t04"]
        self.row.update(id="t04", items=[
            dict(job=1, point=case.jobs[0], status="direct", refs=[1], action="verify", local=False),
            dict(job=2, point="Docker", status="missing", refs=[], action="skip", local=False)])
        stats, issues, *_ = quality.judge(self.row, case)
        self.assertEqual((1, 0, 1), (stats["decisions"], stats["complete"], stats["excluded"]))
        self.assertIn("t04/J2/extra", issues)

    def test_partial_or_incomparable_run_fails_closed(self):
        meta = dict(schema=1, model="qwen3.7-plus-2026-05-26", version="analysis6",
                    digest=json.loads(quality.REGISTRY.read_text(encoding="utf8"))["analysis6"],
                    corpus=self.checksum, started="2026-12-31T04:00:00Z")
        quality.verify_meta(meta, self.checksum)
        for invalid in (dict(meta, digest="a"*64), dict(meta, version="analysis7"),
                        dict(meta, version="analysis99"), dict(meta, schema=True)):
            with self.assertRaises(ValueError):
                quality.verify_meta(invalid, self.checksum)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"test.jsonl"
            path.write_text(json.dumps(meta)+"\n"+json.dumps(self.row), encoding="utf8")
            with self.assertRaises(ValueError):
                quality.score(path)
        old = dict(meta=meta, fileSha256="one", issues=["t02/evidence"],
                   total=dict(complete=60, available=61, cases=61, overclaims=0, excluded=0, omitted=0))
        new = dict(old, fileSha256="two", issues=["t03/status"])
        self.assertFalse(quality.compare(old, new)["eligible"])
        self.assertTrue(quality.compare(old, dict(new, issues=[]))["eligible"])
        for bad in (old, dict(new, meta=dict(meta, model="unrelated")), dict(new, meta=dict(meta, corpus="b"*64))):
            with self.assertRaises(ValueError):
                quality.compare(old, bad)
