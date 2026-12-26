import http.client
import json
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import preview
from jobfit_ir import live
from jobfit_ir.__main__ import main
from jobfit_ir.batches import Catalog
from jobfit_ir.server import LabServer, REPLAY_INDEX

if __package__:
    from .test_batches import DAY, fixture
else:
    from test_batches import DAY, fixture


class LiveTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = Catalog(self.root / "catalog")
        jobs = {"A": {"apply_end": DAY.isoformat()}, "B": {}, "C": {"apply_end": DAY.isoformat()}}
        self.first = self.store.stage(fixture(self.root, 1, jobs), DAY)
        self.second = self.store.stage(fixture(self.root, 2, {**jobs, "D": {}}), DAY)
        self.store.activate(self.first, 0)
        self.server = LabServer(0, self.store, False)
        self.worker = threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True)
        self.worker.start()
        self.addCleanup(self.close)

    def close(self):
        self.server.shutdown()
        self.worker.join(timeout=2)
        self.server.server_close()

    def call(self, path, body=None, origin="http://127.0.0.1:5173"):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        try:
            conn.request("GET" if body is None else "POST", path,
                         None if body is None else json.dumps(body),
                         {"Origin": origin, "Content-Type": "application/json"})
            result = conn.getresponse()
            return result.status, json.loads(result.read() or "null")
        finally:
            conn.close()

    def test_no_deadline_guessing_or_cross_day_joins(self):
        with patch("jobfit_ir.server.today", return_value=DAY):
            code, info = self.call("/meta")
            meta = info["catalog"]
            self.assertEqual((code, meta["expired"], meta["unknownDeadline"]), (200, 0, 1))
            self.assertEqual((meta["stale"], meta["refreshFailed"]), (False, False))
            self.assertNotIn("虚构技术中心", str(info))
            params = {"query": "Java", "snapshot": meta["token"]}
            results = self.call("/search", params)[1]
            self.assertEqual(results["candidates"], 3)
            self.assertTrue(results["hits"])
            for hit in results["hits"]:
                self.assertTrue(2 ** 52 <= hit["job"]["boardId"] < 2 ** 53)
            self.assertEqual(self.call("/compare", {**params, "jobId": "A"})[0], 200)
        with patch("jobfit_ir.server.today", return_value=DAY + timedelta(days=1)):
            for path in ("/search", "/openings", "/compare"):
                self.assertEqual(self.call(path, params)[0], 409)
            meta = self.call("/meta")[1]["catalog"]
            self.assertEqual(meta["expired"], 2)
            params["snapshot"] = meta["token"]
            self.assertEqual(self.call("/search", params)[1]["candidates"], 1)
            self.assertEqual(self.call("/compare", {**params, "jobId": "A"})[0], 400)
            self.assertEqual(self.call("/openings", {**params, "jobId": "A"})[0], 400)
            self.assertEqual(self.call("/compare", {**params, "jobId": "B"})[0], 200)
            self.assertEqual(self.call("/search", {**params, "not_before": "1990-01-01"})[0], 400)
        with patch("jobfit_ir.server.today", return_value=DAY + timedelta(days=7)):
            self.assertTrue(self.call("/meta")[1]["catalog"]["stale"])

    def test_previous_index_available_while_rebuilding_and_no_mixed_pages(self):
        building, allow = threading.Event(), threading.Event()
        real_build = live.build
        old = self.call("/meta")[1]["catalog"]
        self.store.activate(self.second, 1)

        def delayed(*args):
            building.set()
            self.assertTrue(allow.wait(5))
            return real_build(*args)

        params = {"query": "Java", "snapshot": old["token"]}
        with patch("jobfit_ir.live.build", side_effect=delayed) as builds, ThreadPoolExecutor(2) as pool:
            try:
                pending = pool.submit(self.call, "/meta")
                self.assertTrue(building.wait(3))
                also = pool.submit(self.call, "/meta")
                self.assertEqual(self.call("/search", params)[0], 200)
            finally:
                allow.set()
            self.assertEqual(pending.result(), also.result())
            self.assertEqual(builds.call_count, 1)
        meta = self.call("/meta")[1]["catalog"]
        self.assertEqual((meta["revision"], meta["summary"]["added"]), (2, 1))
        self.assertEqual(self.call("/search", params)[0], 409)
        self.assertEqual(self.call("/search", {**params, "snapshot": meta["token"]})[0], 200)
        self.store.activate(self.first, 2, rollback=True)
        restored = self.call("/meta")[1]["catalog"]
        self.assertEqual(restored["action"], "rollback")
        self.assertNotEqual(old["token"], restored["token"])
        self.assertEqual(self.call("/search", params)[0], 409)

    def test_error_is_local_and_last_good_index_stays_live(self):
        self.store.activate(self.second, 1)
        with patch("jobfit_ir.live.build", side_effect=ValueError("sensitive path")):
            status, info = self.call("/meta")
            self.assertEqual(status, 200)
            self.assertTrue(info["catalog"]["refreshFailed"])
            self.assertNotIn("sensitive", str(info))
            self.assertEqual(info["catalog"]["id"], self.first)
            self.assertEqual(self.call("/search", {"query": "Java"})[0], 200)
        self.assertEqual(self.call("/meta")[1]["catalog"]["id"], self.second)

    def test_unauthorized_clients_cannot_trigger_reload_or_switch(self):
        self.store.activate(self.second, 1)
        with patch("jobfit_ir.live.build", side_effect=AssertionError):
            self.assertEqual(self.call("/meta", origin="https://example.org")[0], 403)
            for path in ("/catalog", "/publish", "/rollback", "/meta"):
                self.assertEqual(self.call(path, {"target": self.first})[0], 404)
        self.assertEqual(self.store.active(), (2, self.second))
        with self.assertRaises(ValueError):
            LabServer(REPLAY_INDEX, self.store, True)

    def test_changes_are_pinned_local_and_never_include_full_bodies(self):
        old = self.call("/meta")[1]["catalog"]
        self.assertFalse(old["canInspect"])
        jobs = {"A": {"title": "Java 测试岗", "apply_end": "2020-03-01"},
                "B": {"cities": '["深圳"]'}, "C": {"miss_count": 1},
                **{str(n): {} for n in range(8)}}
        target = self.store.stage(fixture(self.root, 3, jobs), DAY)
        self.store.activate(target, 1, allow_large_removal=True)
        meta = self.call("/meta")[1]["catalog"]
        self.assertTrue(meta["canInspect"])
        query = {"snapshot": meta["token"], "state": "added"}
        code, page = self.call("/changes", query)
        self.assertEqual((code, page["total"], len(page["items"])), (200, 8, 5))
        self.assertEqual(len(self.call("/changes", {**query, "page": 2})[1]["items"]), 3)
        self.assertEqual(self.call("/changes", {**query, "page": 3})[0], 400)
        self.assertEqual(self.call("/changes", query, origin="https://example.org")[0], 403)
        self.assertEqual(self.call("/changes", {**query, "snapshot": old["token"]})[0], 409)
        self.assertEqual(self.call("/changes", {"state": "removed"})[0], 409)
        updates = {**query, "state": "updated", "query": "虚构 ｊＡva"}
        result = self.call("/changes", updates)[1]
        self.assertEqual(result["total"], 1)
        self.assertIn("截止日 2020-02-29 → 2020-03-01", result["items"][0]["changes"])
        self.assertNotIn("requirements", str(result))
        self.assertNotIn("duties", str(result))
        self.assertEqual(self.call("/changes", {**updates, "query": "开发工程师A"})[1]["total"], 1)
        self.assertEqual(self.call("/changes", {**updates, "query": "深圳"})[1]["total"], 1)
        self.assertEqual(self.call("/changes", {**updates, "query": "北京"})[1]["total"], 0)
        history = {**query, "state": "removed", "reason": "最近采集中缺席"}
        self.assertEqual(self.call("/changes", history)[1]["items"][0]["id"], "C")
        for bad in [{"state": "other"}, {"query": 1}, {"page": True}, {"query": "x" * 81},
                    {"reason": "最近采集中缺席"}, {"file": "/tmp/job"}]:
            self.assertEqual(self.call("/changes", {**query, **bad})[0], 400)

    @patch("jobfit_ir.server.today", return_value=DAY)
    def test_change_scope_precedes_grouping_and_applies_to_all_rankings(self, _):
        jobs = {"A": {"apply_end": DAY.isoformat()}, "B": {"title": "新职位名"},
                "C": {"miss_count": 1}, "D": {"cities": '["深圳"]'},
                "E": {"recruit_type": "intern"}, "F": {"apply_end": DAY.isoformat()}}
        key = self.store.stage(fixture(self.root, 4, jobs), DAY)
        self.store.activate(key, 1, allow_large_removal=True)
        meta = self.call("/meta")[1]["catalog"]
        self.assertEqual(meta["changeFilters"], ["added", "updated"])
        query = {"query": "Java", "snapshot": meta["token"]}
        added = {**query, "change": "added"}
        changed = {**query, "change": "updated"}
        for model in ("cosine", "bm25", "bm25f"):
            with self.subTest(model=model):
                full = self.call("/search", {**query, "model": model})[1]
                result = self.call("/search", {**added, "model": model})[1]
                self.assertEqual((result["candidates"], result["matches"], result["matched_records"]),
                                 (3, 1, 3))
                first = result["hits"][0]
                self.assertEqual((first["job"]["id"], first["group_size"]), ("D", 3))
                # Filtering changes the pool, never corpus IDF or the score for the same job.
                complete = self.call("/openings", {**query, "model": model,
                                                   "jobId": full["hits"][0]["job"]["id"]})[1]
                prior = next(hit for hit in complete["hits"] if hit["job"]["id"] == "D")
                self.assertEqual(first["score"], prior["score"])
                subset = self.call("/openings", {**added, "model": model, "jobId": "D"})[1]
                self.assertEqual([h["job"]["id"] for h in subset["hits"]], ["D", "E", "F"])
        self.assertEqual(self.call("/search", changed)[1]["hits"][0]["job"]["id"], "B")
        self.assertEqual(self.call("/search", {**added, "kind": "实习"})[1]["candidates"], 1)
        self.assertEqual(self.call("/search", {**added, "city": "杭州"})[1]["hits"], [])
        for route in ("/compare", "/openings"):
            self.assertEqual(self.call(route, {**added, "jobId": "B"})[0], 400)
            self.assertEqual(self.call(route, {**changed, "jobId": "B"})[0], 200)
        ranks = self.call("/compare", {**added, "jobId": "D"})[1]["standings"]
        self.assertEqual([s["rank"] for s in ranks], [1, 1, 1])
        with patch("jobfit_ir.server.today", return_value=DAY + timedelta(days=1)):
            self.assertEqual(self.call("/search", added)[0], 409)
            token = self.call("/meta")[1]["catalog"]["token"]
            self.assertEqual(self.call("/search", {**added, "snapshot": token})[1]["candidates"], 2)

    def test_change_scope_requires_a_known_filter_and_current_token(self):
        initial = self.call("/meta")[1]["catalog"]
        self.assertEqual(initial["changeFilters"], [])
        query = {"query": "Java", "change": "added"}
        self.assertEqual(self.call("/search", query)[0], 409)
        self.assertEqual(self.call("/search", {**query, "snapshot": initial["token"]})[0], 400)
        self.store.activate(self.second, 1)
        current = self.call("/meta")[1]["catalog"]
        self.assertEqual(current["changeFilters"], ["added"])
        self.assertEqual(self.call("/search", {**query, "snapshot": initial["token"]})[0], 409)
        for invalid in ("updated", "removed", "observed", 0, None, ["added"]):
            self.assertEqual(self.call("/search", {**query, "change": invalid,
                                                  "snapshot": current["token"]})[0], 400)
        self.assertEqual(self.call("/search", {"query": "Java", "allowed_ids": ["A"]})[0], 400)

    def test_startup_modes_are_explicit(self):
        with patch("jobfit_ir.__main__.Catalog", return_value=self.store), \
                patch("jobfit_ir.__main__.serve") as serve, \
                patch("sys.argv", ["jobfit_ir", "serve", "--daily"]):
            main()
            serve.assert_called_once_with(self.store, False, 8765)
        with patch.object(preview, "Catalog", return_value=self.store), \
                patch.object(preview, "start") as start, patch("sys.argv", ["preview.py"]):
            preview.main()
            start.assert_called_once_with(self.store, False, temporary=False)
        with patch.object(preview, "Catalog", side_effect=AssertionError), \
                patch.object(preview, "start") as start, patch("sys.argv", ["preview.py", "--demo"]):
            preview.main()
            self.assertTrue(start.call_args.args[1])
