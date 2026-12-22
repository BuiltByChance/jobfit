import http.client
import json
import os
import runpy
import shutil
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import preview
from jobfit_ir.corpus import load, save
from jobfit_ir.search import Index
from jobfit_ir.server import LabServer, PREVIEW_ORIGIN, PREVIEW_WEB


class LabPreviewTests(unittest.TestCase):
    def test_examples_travel_with_renamed_retrieval_folder(self):
        with tempfile.TemporaryDirectory() as folder:
            package = Path(folder) / "检索 代码"
            examples = package / "examples" / "jobs.jsonl"
            examples.parent.mkdir(parents=True)
            shutil.copyfile(preview.EXAMPLES, examples)
            script = package / "preview.py"
            shutil.copyfile(preview.__file__, script)
            relocated = runpy.run_path(str(script))
            self.assertEqual(relocated["EXAMPLES"], examples.resolve())
            self.assertEqual(relocated["preview_jobs"](True), preview.preview_jobs(True))

    def test_missing_data_or_explicit_demo_adds_examples_without_altering_pool(self):
        originals = list(load(preview.EXAMPLES))
        with tempfile.TemporaryDirectory() as folder:
            snapshot = Path(folder) / "snapshot.jsonl"
            with patch.object(preview, "SNAPSHOT", snapshot):
                samples, demo = preview.preview_jobs(False)
                self.assertTrue(demo)
                self.assertEqual(samples[:24], originals)
                self.assertEqual(len(samples), 27)
                internship = samples[24]
                self.assertEqual(internship.kind, "实习")
                self.assertEqual(internship.cities, ("深圳",))
                self.assertIn("每周到岗 4 天", internship.title)
                self.assertEqual(internship.requirements, originals[23].requirements)
                self.assertNotIn("每周到岗", originals[23].title)
                found = Index(samples).search("Java 后端 Spring Boot")
                self.assertEqual(found.hits[0].group_size, 4)
                self.assertEqual(found.hits[0].job.id, "example-24")
                save(snapshot, originals[:3])
                self.assertEqual(preview.preview_jobs(False), (originals[:3], False))
                self.assertEqual(preview.preview_jobs(True), (samples, True))
                snapshot.write_text("bad record", encoding="utf8")
                with self.assertRaises(ValueError):
                    preview.preview_jobs(False)
                self.assertEqual(preview.preview_jobs(True), (samples, True))
        self.assertEqual(list(load(preview.EXAMPLES)), originals)

    def test_separate_preview_database_session_and_environment(self):
        with patch.dict(os.environ, {"JOBFIT_DB_URL":"unrelated", "SPRING_PROFILES_ACTIVE":"mysql",
                                    "SERVER_ADDRESS":"elsewhere", "JAVA_HOME":"kept"}, clear=True):
            self.assertEqual({k.upper():v for k,v in preview.preview_env().items()},
                             {"JAVA_HOME":"kept"})
        persistent = preview.java_command(False)
        temporary = preview.java_command(True)
        for cmd in (persistent, temporary):
            self.assertIn("--server.address=127.0.0.1", cmd)
            self.assertIn(f"--server.port={PREVIEW_WEB}", cmd)
            self.assertIn("--server.servlet.session.cookie.name=JOBFIT_LAB_SESSION", cmd)
            self.assertIn("--spring.profiles.active=demo", cmd)
            self.assertIn("--spring.config.location=classpath:/", cmd)
        self.assertIn("jdbc:h2:file:./.jobfit/lab-preview;", " ".join(persistent))
        self.assertIn("jdbc:h2:mem:jobfit_lab;", " ".join(temporary))
        self.assertIn(";DB_CLOSE_DELAY=-1", " ".join(temporary))
        self.assertNotIn("DB_CLOSE_DELAY", " ".join(persistent))
        self.assertNotIn("jdbc:h2:file:", " ".join(temporary))

    def test_preview_and_default_do_not_share_browser_origins(self):
        idx = Index(preview.preview_jobs(True)[0])
        ordinary = "http://127.0.0.1:5173"
        for isolated in (True, False):
            with patch("jobfit_ir.server.PREVIEW_INDEX", 0 if isolated else -1):
                server = LabServer(0, idx, True)
            with server:
                worker = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
                worker.start()
                try:
                    for origin in (PREVIEW_ORIGIN, ordinary, "http://localhost:18082"):
                        allow = origin == (PREVIEW_ORIGIN if isolated else ordinary)
                        conn = http.client.HTTPConnection(*server.server_address, timeout=3)
                        try:
                            conn.request("GET", "/meta", headers={"Origin":origin})
                            response = conn.getresponse()
                            self.assertEqual(response.status, 200 if allow else 403)
                            self.assertEqual(response.getheader("Access-Control-Allow-Origin"),
                                             origin if allow else None)
                            payload = response.read()
                            if allow:
                                self.assertTrue(json.loads(payload)["openings"])
                            else:
                                self.assertEqual(payload, b"")
                        finally:
                            conn.close()
                finally:
                    server.shutdown()
                    worker.join(timeout=3)
