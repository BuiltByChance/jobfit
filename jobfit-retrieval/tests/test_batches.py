import gzip
import hashlib
import io
import json
import lzma
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, redirect_stdout
from datetime import date, timedelta
from pathlib import Path
from threading import Barrier
from unittest.mock import patch

from jobfit_ir import catalog
from jobfit_ir.batches import ABSENT, Catalog, today
from jobfit_ir.search import Index


DAY = date(2020, 2, 29)


def fixture(folder, number, entries):
    """Create a small, self-contained v1 release with stable source IDs."""
    def asset(data, suffix):
        digest = hashlib.sha256(data).hexdigest()
        name = digest[:20] + "-" + suffix
        (folder / name).write_bytes(data)
        return {"asset": name, "size": len(data), "sha256": digest}

    path = folder / f"{number}.db"
    stamp = "2020-02-27T18:00:00Z"
    bodies, refs = [], []
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            CREATE TABLE company(id, name);
            INSERT INTO company VALUES (1,'虚构技术中心');
            CREATE TABLE job(id, company_id, title, category, recruit_type, subcategory, cities,
                             degree_min, last_seen, closed_at, miss_count, apply_end, url);
        """)
        for i, (key, patch_fields) in enumerate(entries.items()):
            row = dict(id=key, company_id=1, title="开发工程师" + key, category="技术",
                       recruit_type="campus", subcategory="后端", cities='["广州"]', degree_min="本科",
                       last_seen=stamp, closed_at=None, miss_count=0, apply_end=None,
                       url=f"https://example.org/job/{key}")
            row.update(patch_fields)
            db.execute("INSERT INTO job VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", tuple(row.values()))
            bodies.append(["b", i, ["开发功能、维护服务并编写测试文档。" * 5, "Java"]])
            refs.append(["r", key, i, stamp])
        db.commit()
    n = len(bodies)
    rows = [["jobradar-text-stream", 1, n, n], *bodies, *refs, ["end", n, n]]
    text = lzma.compress(b"\n".join(json.dumps(row).encode() for row in rows))
    spec = {"version": 1, "generation": f"{number:020x}",
            "files": {"jobs.db.gz": asset(gzip.compress(path.read_bytes(), mtime=0), "jobs.db.gz"),
                      "jd_text.db.gz": {"sha256": "c" * 64}},
            "variants": {"text_stream": {**asset(text, "jd_text.rows.jsonl.xz"),
                                         "source_sha256": "c" * 64, "version": 1}}}
    raw = json.dumps(spec).encode()
    out = folder / f"manifest-{number:020x}-{hashlib.sha256(raw).hexdigest()[:20]}.json"
    out.write_bytes(raw)
    return out


class BatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.c = Catalog(self.path / "岗位 数据")
        self.base = fixture(self.path, 1, {str(i): {} for i in range(8)})

    def two(self):
        first = self.c.stage(self.base, DAY)
        self.c.activate(first, 0)
        newer = fixture(self.path, 2, {
            "0": {}, "1": {"title": "新名称", "cities": '["深圳"]'},
            "2": {"last_seen": "2020-02-28T18:00:00Z"}, "3": {"closed_at": "2020-02-29"},
            "4": {"miss_count": 1}, "5": {"apply_end": "2020-02-28"},
            "6": {"last_seen": "2019-02-28T18:00:00Z"}, "8": {"recruit_type": "intern"}})
        return first, self.c.stage(newer, DAY)

    def test_read_only_status_and_idempotent_stage(self):
        self.assertEqual(self.c.active(), (0, None))
        self.assertEqual(self.c.batches(), [])
        self.assertEqual(self.c.history(), [])
        self.assertFalse(self.c.path.exists())
        key = self.c.stage(self.base, DAY)
        self.assertEqual(key, self.c.stage(self.base, DAY))
        self.assertEqual(len(self.c.batches()), 1)
        self.assertEqual(self.c.active(), (0, None))
        self.assertEqual(self.c.read(key).meta["unknownDeadline"], 8)
        self.assertEqual(self.c.activate(key, 0), 1)
        self.assertEqual(self.c.activate(key, 1), 1)
        self.assertEqual(len(self.c.history()), 1)

    def test_preview_separates_edits_observations_exits_and_out_of_scope(self):
        first, other = self.two()
        plan = self.c.preview(other)
        self.assertEqual(self.c.active(), (1, first))
        self.assertEqual(plan.summary, {
            "before": 8, "total": 4, "updated": 1, "added": 1, "observed": 1, "same": 1,
            "removed": 5, "fields": {"title": 1, "cities": 1}, "reasons": {
                "已标记关闭": 1, "最近采集中缺席": 1, "已过截止日": 1, "不在观察窗口": 1, ABSENT: 1}})
        self.assertEqual(self.c.read(other).meta["interns"], 1)
        self.assertTrue(plan.large_removal)
        self.assertEqual([c.job.id for c in plan.changes if c.state == "updated"], ["1"])
        self.assertEqual([c.job.id for c in plan.changes if c.state == "added"], ["8"])

    def test_compare_and_swap_large_drop_and_rollback(self):
        first, other = self.two()
        with self.assertRaisesRegex(ValueError, "四分之一"):
            self.c.activate(other, 1)
        with self.assertRaisesRegex(ValueError, "曾经"):
            self.c.activate(other, 1, rollback=True)
        with self.assertRaisesRegex(ValueError, "已变更"):
            self.c.activate(other, 0, allow_large_removal=True)
        self.assertEqual(self.c.activate(other, 1, allow_large_removal=True), 2)
        with self.assertRaisesRegex(ValueError, "更早"):
            self.c.activate(first, 2)
        self.assertEqual(self.c.activate(first, 2, rollback=True), 3)
        self.assertEqual(Catalog(self.c.home).active(), (3, first))
        self.assertEqual(self.c.history()[0]["action"], "rollback")
        self.assertEqual(len(self.c.read(first).jobs), 8)
        self.assertEqual(len(self.c.read(other).jobs), 4)
        with self.assertRaisesRegex(ValueError, "已变更"):
            self.c.activate(other, 1, allow_large_removal=True)

    def test_no_switch_on_broken_or_empty_source_or_failed_index(self):
        first, other = self.two()
        with self.assertRaises(ValueError):
            self.c.stage(self.base, today() + timedelta(days=1))
        with self.assertRaises(ValueError):
            self.c.stage(self.base, DAY + timedelta(days=14))
        self.base.write_bytes(self.base.read_bytes() + b" ")
        with self.assertRaises(ValueError):
            self.c.stage(self.base, DAY)
        with patch("jobfit_ir.search.Index", side_effect=ValueError("index failed")):
            with self.assertRaisesRegex(ValueError, "index failed"):
                self.c.activate(other, 1, allow_large_removal=True)
        self.assertEqual(self.c.active(), (1, first))
        self.assertEqual(len(self.c.batches()), 2)

    def corrupt(self, key):
        with closing(sqlite3.connect(self.c.path)) as db:
            db.execute("UPDATE batch SET documents=? WHERE id=?", (b"bad", key))
            db.commit()

    def test_reject_damaged_candidate(self):
        first, other = self.two()
        self.corrupt(other)
        with self.assertRaisesRegex(ValueError, "损坏"):
            self.c.activate(other, 1, allow_large_removal=True)
        self.assertEqual(self.c.active(), (1, first))

    def test_recover_if_live_payload_is_damaged_without_inventing_a_diff(self):
        first, other = self.two()
        self.c.activate(other, 1, allow_large_removal=True)
        self.corrupt(other)
        with self.assertRaisesRegex(ValueError, "损坏"):
            self.c.preview(first)
        recovery = self.c.preview(first, rollback=True)
        self.assertEqual(recovery.summary, {"recovery": True, "total": 8})
        self.c.activate(first, 2, rollback=True)
        self.assertEqual(self.c.active(), (3, first))
        self.assertEqual(self.c.history()[0]["summary"], recovery.summary)

    def test_racing_activations_commit_exactly_one_event(self):
        first, other = self.two()
        third = self.c.stage(fixture(self.path, 3, {"Z": {}}), DAY)
        barrier = Barrier(2, timeout=10)

        def index(jobs):
            barrier.wait()
            return Index(jobs)

        def attempt(key):
            try:
                return self.c.activate(key, 1, allow_large_removal=True)
            except ValueError as exc:
                return str(exc)

        with patch("jobfit_ir.search.Index", index), ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(attempt, (other, third)))
        self.assertEqual(results.count(2), 1)
        self.assertTrue(any("其他切换" in str(result) for result in results))
        self.assertEqual(len(self.c.history()), 2)
        self.assertIn(self.c.active(), ((2, other), (2, third)))
        self.assertEqual(self.c.history()[1]["id"], first)

    def test_cli_summary_private_details_opt_in_and_cancel(self):
        first, other = self.two()
        prefix = ["catalog", "--home", str(self.c.home)]
        out = io.StringIO()
        with patch("sys.argv", [*prefix, "status", "--json"]), redirect_stdout(out):
            self.assertEqual(catalog.main(), 0)
        self.assertEqual(json.loads(out.getvalue())["active"], first)
        self.assertNotIn("虚构技术中心", out.getvalue())
        out = io.StringIO()
        with patch("sys.argv", [*prefix, "diff", other, "--kind", "updated"]), redirect_stdout(out):
            self.assertEqual(catalog.main(), 0)
        self.assertIn("新名称", out.getvalue())
        with patch("builtins.input", side_effect=["2", "1", ""]), redirect_stdout(io.StringIO()):
            catalog.manage(self.c)
        self.assertEqual(self.c.active(), (1, first))
