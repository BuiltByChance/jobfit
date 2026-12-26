import http.client
import json
import io
import socket
import tempfile
import unittest
from contextlib import redirect_stdout
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

import discovery
from jobfit_ir.corpus import load
from jobfit_ir.ranker import CLIENT, Ranker, local_ranker
from jobfit_ir.search import Index

EXAMPLE = Path(__file__).resolve().parents[1] / "examples/jobs.jsonl"


def row(job):
    return {"id": int(job.id.split("-")[-1]), "title": job.title, "company": job.company,
            "kind": job.kind, "skills": list(job.skills), "duties": job.duties,
            "requirements": job.requirements}


class RankTests(unittest.TestCase):
    def setUp(self):
        self.jobs = list(load(EXAMPLE))
        self.rows = [row(job) for job in self.jobs]
        self.data = {"q": "云帆 Java", "documents": self.rows, "page": 1, "size": 50,
                     "eligible": [doc["id"] for doc in self.rows]}
        self.ranker = Ranker()

    def test_matches_existing_research_index_including_contributions_and_aliases(self):
        index = Index(self.jobs)
        for q in ("云帆 Java", "Java 后端 Spring Boot", "Vue.js TS", "Ｃ＋＋ Python", "未知词abcxyz"):
            with self.subTest(q=q):
                expected = index.search(q, collapse=False, limit=50)
                data = self.ranker.rank({**self.data, "q": q})
                self.assertEqual(data["total"], expected.matches)
                self.assertEqual(data["unknown"], expected.unknown)
                self.assertEqual(data["terms"], expected.terms)
                for actual, hit in zip(data["items"], expected.hits, strict=True):
                    self.assertEqual(actual["id"], row(hit.job)["id"])
                    self.assertAlmostEqual(actual["score"], hit.score)
                    self.assertAlmostEqual(sum(t["contribution"] for t in actual["evidence"]), hit.score)
                    self.assertEqual([t["fields"] for t in actual["evidence"]],
                                     [t.fields for t in hit.evidence])
        self.assertEqual(self.ranker.rank(self.data)["total"], 9)

    def test_sql_scope_does_not_change_weights_and_no_collapse_before_paging(self):
        duplicated = [row(replace(self.jobs[-1], id="site-" + str(n))) for n in (2, 3, 11, 12)]
        query = {**self.data, "documents": duplicated, "eligible": [12, 3, 11], "size": 2}
        first = self.ranker.rank(query)
        self.assertEqual((first["total"], first["candidates"], first["corpus"]), (3, 3, 4))
        self.assertEqual([x["id"] for x in first["items"]], [3, 11])
        last = self.ranker.rank({**query, "page": 2})
        self.assertEqual([x["id"] for x in last["items"]], [12])
        self.assertEqual(self.ranker.rank({**query, "page": 3})["items"], [])
        self.assertEqual(self.ranker.rank({**query, "eligible": []})["total"], 0)
        for item in self.ranker.rank(self.data)["items"]:
            single = self.ranker.rank({**self.data, "eligible": [item["id"]]})
            self.assertEqual(single["items"], [item])

    def test_cache_by_full_documents_never_by_query_or_ids_alone(self):
        with patch("jobfit_ir.ranker.Index", wraps=Index) as index:
            self.ranker.rank(self.data)
            self.ranker.rank({**self.data, "q": "Python", "eligible": [2]})
            self.assertEqual(index.call_count, 1)
            edit = {**self.rows[0], "requirements": "熟悉 JobFitTestTerm"}
            new = {**self.data, "documents": [edit, *self.rows[1:]], "q": "JobFitTestTerm"}
            self.assertEqual(self.ranker.rank(new)["items"][0]["id"], edit["id"])
            self.assertEqual(index.call_count, 2)
            self.assertEqual(self.ranker.rank({**self.data, "q": new["q"]})["total"], 0)

    def test_ordering_by_application_fields_never_changes_recall_or_scores(self):
        baseline = self.ranker.rank(self.data)
        sequence = list(reversed(self.data["eligible"]))
        positions = {key: i for i, key in enumerate(sequence)}
        result = []
        for page in range(1, 5):
            view = self.ranker.rank({**self.data, "keepOrder": True, "eligible": sequence,
                                     "page": page, "size": 3})
            self.assertEqual(view["total"], baseline["total"])
            result.extend(view["items"])
        self.assertEqual(result, sorted(baseline["items"], key=lambda item: positions[item["id"]]))
        with self.assertRaises(ValueError):
            self.ranker.rank({**self.data, "keepOrder": "true"})

    def test_concurrent_requests_keep_their_own_jobs(self):
        def request(n):
            updated = {**self.rows[0], "id": n, "title": "Term" + str(n)}
            data = {**self.data, "documents": [updated], "eligible": [n], "q": updated["title"]}
            return self.ranker.rank(data)["items"][0]["id"]
        with ThreadPoolExecutor(4) as pool:
            self.assertEqual(list(pool.map(request, range(1, 31))), list(range(1, 31)))

    def test_refuses_extra_fields_bad_scopes_and_invalid_limits(self):
        for change in ({"resume": "private"}, {"page": True}, {"size": 0}, {"size": 51},
                       {"q": "a" * 81}, {"q": "!!!"}, {"documents": []},
                       {"eligible": [True]}, {"eligible": [99]}, {"eligible": [1, 1]},
                       {"documents": [self.rows[0], self.rows[0]], "eligible": [1]},
                       {"documents": [{**self.rows[0], "url": "x"}], "eligible": [1]},
                       {"documents": [{**self.rows[0], "skills": "bad"}], "eligible": [1]}):
            with self.subTest(keys=list(change)), self.assertRaises(ValueError):
                self.ranker.rank({**self.data, **change})

    def test_header_rejection_delivers_error_with_inflight_body(self):
        with local_ranker() as url, patch.object(Ranker, "rank") as rank:
            with socket.create_connection(("127.0.0.1", urlsplit(url).port), timeout=4) as sock:
                sock.sendall(b"POST /v1/bm25f HTTP/1.1\r\nHost: localhost\r\nCookie: ignored=1\r\n"
                             b"Content-Type: application/json\r\nContent-Length: 2\r\n\r\n")
                # The error starts immediately, before the last two bytes arrive.
                self.assertTrue(sock.recv(1, socket.MSG_PEEK))
                sock.sendall(b"{}")
                with http.client.HTTPResponse(sock) as response:
                    response.begin()
                    self.assertEqual((response.status, response.read()), (403, b"{}"))
                    self.assertEqual(sock.recv(1), b"")
            rank.assert_not_called()

    def test_private_http_contract_never_returns_documents(self):
        with local_ranker() as url:
            def call(path, data=None, **headers):
                conn = http.client.HTTPConnection("127.0.0.1", urlsplit(url).port, timeout=4)
                try:
                    conn.request("POST" if data is not None else "GET", path,
                                 None if data is None else json.dumps(data),
                                 {"Content-Type": "application/json", "X-JobFit-Client": CLIENT,
                                  **headers})
                    res = conn.getresponse()
                    self.assertIsNone(res.getheader("Access-Control-Allow-Origin"))
                    return res.status, json.loads(res.read())
                finally:
                    conn.close()
            path = "/v1/bm25f"
            self.assertEqual(call("/health"), (200, {"service": CLIENT}))
            status, result = call(path, self.data)
            self.assertEqual((status, result["model"], result["items"][0]["id"]), (200, "bm25f", 24))
            self.assertNotIn("duties", str(result))
            self.assertNotIn("job", result["items"][0])
            self.assertEqual(call(path, {}, Origin="https://example.org")[0], 403)
            self.assertEqual(call(path, {}, Cookie="test=1")[0], 403)
            self.assertEqual(call(path, {}, **{"X-JobFit-Client": "unknown"})[0], 403)
            self.assertEqual(call(path, {}, **{"Content-Type": "text/plain"})[0], 415)
            self.assertEqual(call(path, {"q": "x"})[0], 400)
            self.assertEqual(call("/search", {})[0], 404)

    def test_standard_launch_keeps_the_database_profile_and_owns_a_loopback_port(self):
        ports = []

        def java(command, *, cwd, check):
            self.assertEqual(command[0:2], ["java", "-jar"])
            self.assertIn("--spring.profiles.active=mysql", command)
            address = urlsplit(command[-1].split("=", 1)[1])
            self.assertEqual(address.hostname, "127.0.0.1")
            conn = http.client.HTTPConnection(address.hostname, address.port, timeout=3)
            ports.append(address.port)
            try:
                conn.request("GET", "/health")
                self.assertEqual(conn.getresponse().status, 200)
            finally:
                conn.close()
            return discovery.subprocess.CompletedProcess(command, 0)

        with (tempfile.TemporaryDirectory() as folder,
              patch.object(discovery, "BACKEND", Path(folder)),
              patch("sys.argv", ["discovery.py", "mysql"]),
              patch.object(discovery.subprocess, "run", side_effect=java),
              redirect_stdout(io.StringIO())):
            jar = Path(folder) / "target/web/jobfit.jar"
            jar.parent.mkdir(parents=True)
            jar.touch()
            self.assertEqual(discovery.main(), 0)
        conn = http.client.HTTPConnection("127.0.0.1", ports[0], timeout=1)
        try:
            with self.assertRaises(OSError):
                conn.request("GET", "/health")
        finally:
            conn.close()
