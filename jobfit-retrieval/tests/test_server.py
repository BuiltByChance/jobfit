import http.client
import json
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from jobfit_ir.__main__ import EXAMPLES, main
from jobfit_ir.corpus import load
from jobfit_ir.search import Index
from jobfit_ir.server import LabServer, respond


class LocalSearchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = Index(load(Path(__file__).resolve().parents[1] / "examples/jobs.jsonl"))
        cls.server = LabServer(0, cls.index, True)
        cls.worker = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.worker.join(timeout=3)
        cls.server.server_close()

    def call(self, method, path, body=None, **headers):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        self.addCleanup(conn.close)
        defaults = {"Origin": "http://127.0.0.1:5173", "Content-Type": "application/json"}
        conn.request(method, path, body, {**defaults, **headers})
        response = conn.getresponse()
        return response.status, response.headers, json.loads(response.read() or "null")

    def test_local_frontend_can_read_counts_and_search(self):
        code, headers, data = self.call("GET", "/meta")
        self.assertEqual(code, 200)
        self.assertEqual(data["total"], 24)
        self.assertEqual(data["models"], ["cosine", "bm25", "bm25f"])
        self.assertTrue(data["sample"])
        self.assertIn("广州", data["cities"])
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(headers["Access-Control-Allow-Origin"], "http://127.0.0.1:5173")
        self.assertIsNone(headers.get("Access-Control-Allow-Credentials"))
        code, _, _ = self.call("OPTIONS", "/search", Origin="http://localhost:8080")
        self.assertEqual(code, 204)
        code, _, data = self.call("POST", "/search", json.dumps({"query": "Java", "city": "广州"}))
        self.assertEqual(code, 200)
        self.assertGreater(data["matches"], 0)
        self.assertEqual(data["hits"][0]["evidence"][0]["token"], "java")

    def test_parallel_development_port_is_explicit_and_never_changes_the_default(self):
        for args, port in (([], 8765), (["--port", "8766"], 8766)):
            with patch("sys.argv", ["jobfit_ir", "serve", *args]), \
                    patch("jobfit_ir.__main__.serve") as start:
                main()
                start.assert_called_once_with(EXAMPLES, True, port)

    def test_flat_bm25_endpoint_keeps_the_same_filters(self):
        args = {"query": "Java JavaScript", "model": "bm25", "city": "广州"}
        code, _, data = self.call("POST", "/search", json.dumps(args))
        self.assertEqual(code, 200)
        self.assertEqual(data["model"], "bm25")
        self.assertTrue(data["hits"])
        for hit in data["hits"]:
            self.assertIn("广州", hit["job"]["cities"])
            self.assertAlmostEqual(sum(t["contribution"] for t in hit["evidence"]), hit["score"])

    def test_foreign_sites_and_unknown_hosts_cannot_query(self):
        for bad in ({"Origin": "https://example.org"}, {"Origin": "null"},
                    {"Origin": "http://localhost:8173"}, {"Host": "other.invalid"},
                    {"Origin": "http://127.0.0.1:5173.invalid"}):
            for method, path in [("GET", "/meta"), ("OPTIONS", "/search"), ("POST", "/search"),
                                 ("OPTIONS", "/compare"), ("POST", "/compare"),
                                 ("OPTIONS", "/openings"), ("POST", "/openings")]:
                with self.subTest(method=method, params=bad):
                    body = "{}" if method == "POST" else None
                    code, headers, payload = self.call(method, path, body, **bad)
                    self.assertEqual(code, 403)
                    self.assertIsNone(headers.get("Access-Control-Allow-Origin"))
                    self.assertIsNone(payload)

    def test_compare_returns_only_the_requested_jobs_scores_and_positions(self):
        self.assertTrue(self.call("GET", "/meta")[2]["comparison"])
        self.assertEqual(self.call("OPTIONS", "/compare")[0], 204)
        args = {"query": "Java", "city": "广州", "jobId": "example-24"}
        status, _, result = self.call("POST", "/compare", json.dumps(args))
        self.assertEqual(status, 200)
        self.assertEqual(result.keys(), {"jobId", "standings"})
        self.assertEqual(result["jobId"], "example-24")
        self.assertEqual(len(result["standings"]), 3)
        for item in result["standings"]:
            self.assertEqual(item.keys(), {"model", "score", "rank", "group_rank", "evidence"})
            query = {"query": "Java", "city": "广州", "model": item["model"]}
            hit = respond(self.index, query)["hits"][item["rank"] - 1]
            self.assertEqual(hit["job"]["id"], "example-24")
            self.assertEqual(hit["score"], item["score"])
        for diff in ({"jobId": ""}, {"jobId": "missing"}, {"jobId": False},
                     {"city": "北京"}, {"model": "bm25"}, {"page": 3}, {"resume": "x"}):
            self.assertEqual(self.call("POST", "/compare", json.dumps(args | diff))[0], 400)
        self.assertEqual(self.call("POST", "/search", json.dumps(args))[0], 400)
        self.assertEqual(self.call("GET", "/compare")[0], 404)

    def test_openings_http_contract_and_rejected_requests(self):
        self.assertTrue(self.call("GET", "/meta")[2]["openings"])
        self.assertEqual(self.call("OPTIONS", "/openings")[0], 204)
        self.assertEqual(self.call("GET", "/openings")[0], 404)
        args = {"query": "Java", "city": "广州", "model": "bm25f", "jobId": "example-24"}
        code, headers, group = self.call("POST", "/openings", json.dumps(args))
        self.assertEqual(code, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(group.keys(), {"jobId", "model", "total", "hits", "page"})
        self.assertEqual(group["total"], 1)
        self.assertEqual(group["hits"][0]["job"]["id"], args["jobId"])
        for diff in ({"jobId": ""}, {"jobId": False}, {"jobId": "missing"},
                     {"city": "北京"}, {"model": "other"}, {"page": False}, {"page": 2},
                     {"query": " "}, {"resume": {}}, {"group_id": args["jobId"]}):
            self.assertEqual(self.call("POST", "/openings", json.dumps(args | diff))[0], 400)
        self.assertEqual(self.call("POST", "/openings", '{"query":"Java"}')[0], 400)

    def test_reject_non_queries_and_large_inputs(self):
        self.assertEqual(self.call("GET", "/search?q=hello")[0], 404)
        self.assertEqual(self.call("POST", "/search", "x" * 8200)[0], 413)
        self.assertEqual(self.call("POST", "/search", "{}", **{"Content-Type": "text/plain"})[0], 415)
        for params in ({"query": ""}, {"query": "Go", "page": False},
                       {"query": "Java", "file": "other"}, {"query": "Go", "page": 2},
                       {"query": "Java", "model": 5}, ["a", "b"], None):
            self.assertEqual(self.call("POST", "/search", json.dumps(params))[0], 400)
        self.assertEqual(self.call("POST", "/search", "{")[0], 400)

    def test_paging_no_duplicates(self):
        args = {"query": "Java Python Vue SQL"}
        a = respond(self.index, args)
        b = respond(self.index, {**args, "page": 2})
        ids_a = {x["job"]["id"] for x in a["hits"]}
        ids_b = {x["job"]["id"] for x in b["hits"]}
        self.assertEqual(len(ids_a), 8)
        self.assertTrue(ids_b)
        self.assertFalse(ids_a & ids_b)
