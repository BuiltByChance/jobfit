import contextlib
import io
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import verify_release as release


class ReleaseChecks(unittest.TestCase):
    def test_export_uses_committed_build_inputs_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            source = folder / "源码 checkout"
            stage = folder / "测试 build"
            stage.mkdir()
            source.mkdir()

            def git(*args):
                subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                                "-c", "commit.gpgSign=false", "-c", f"core.hooksPath={folder / 'no-hooks'}",
                                *args], check=True, cwd=source)

            git("init", "-q")
            for name in release.INPUTS:
                (source / name).write_text("committed", encoding="utf8")
            (source / "notes.txt").write_text("excluded", encoding="utf8")
            git("add", "--", *release.INPUTS, "notes.txt")
            git("commit", "-qm", "fixture")
            (source / release.INPUTS[0]).write_text("edited", encoding="utf8")
            (source / "not-committed.txt").write_text("ignored", encoding="utf8")
            revision = release.export_commit(source, stage)
            self.assertIn(len(revision), (40, 64))
            self.assertEqual((stage / release.INPUTS[0]).read_text(encoding="utf8"), "committed")
            self.assertEqual((stage / "README.md").read_text(encoding="utf8"), "committed")
            self.assertFalse((stage / "notes.txt").exists())
            self.assertFalse((stage / "not-committed.txt").exists())

            git("add", "--", release.INPUTS[0])
            git("commit", "-qm", "second fixture")
            pinned = folder / "指定版本"
            pinned.mkdir()
            self.assertEqual(revision, release.export_commit(source, pinned, revision))
            self.assertEqual((pinned / release.INPUTS[0]).read_text(encoding="utf8"), "committed")

    def test_export_rejects_options_and_ambiguous_references_before_invoking_git(self):
        with patch.object(release.subprocess, "check_output") as git:
            for ref in ("--help", "HEAD~1", "a" * 7, "main", "f" * 39, "g" * 40):
                with self.subTest(ref=ref), self.assertRaises(ValueError):
                    release.export_commit(Path("."), Path("."), ref)
            git.assert_not_called()

    def test_environment_is_scoped_to_the_build(self):
        with patch.object(os, "environ", {"JOBFIT_IMPORT_FILE": "unrelated", "SPRING_PROFILES_ACTIVE": "mysql",
                                         "SERVER_PORT": "1", "VITE_JOBFIT_LAB_PORT": "8766",
                                         "JOBFIT_E2E_PROXY": "nginx", "JAVA_HOME": "kept",
                                         "DASHSCOPE_API_KEY": "unused", "DEEPSEEK_API_KEY": "unused",
                                         "PROVIDER_API_TOKEN": "unused", "JOBFIT_RUN_MODEL_EVAL": "record"}):
            build = release.build_env()
            for name in ("JOBFIT_IMPORT_FILE", "SPRING_PROFILES_ACTIVE", "SERVER_PORT",
                         "VITE_JOBFIT_LAB_PORT", "JOBFIT_E2E_PROXY", "JOBFIT_RUN_MODEL_EVAL",
                         "DASHSCOPE_API_KEY", "DEEPSEEK_API_KEY", "PROVIDER_API_TOKEN"):
                self.assertNotIn(name, build)
            self.assertEqual(build["JAVA_HOME"], "kept")
            self.assertEqual(build["JOBFIT_E2E_WEB"], "1")
            self.assertEqual(os.environ["SPRING_PROFILES_ACTIVE"], "mysql")

    def test_busy_test_port_stops_before_export_and_leaves_listener_open(self):
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            port = listener.getsockname()[1]
            output = io.StringIO()
            with patch.object(release, "PORTS", (port,)), patch.object(release, "export_commit") as export:
                with patch.object(sys, "argv", ["verify_release.py"]), contextlib.redirect_stderr(output):
                    self.assertEqual(release.main(), 1)
                export.assert_not_called()
            self.assertIn(str(port), output.getvalue())
            with socket.create_connection(listener.getsockname(), timeout=2):
                listener.accept()[0].close()

    def test_failed_build_cleans_only_its_scratch_directory(self):
        with patch.object(release, "PORTS", ()), patch.object(release, "export_commit") as export:
            with patch.object(release, "verify", side_effect=subprocess.CalledProcessError(1, "fixture")):
                with patch.object(sys, "argv", ["verify_release.py"]), contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(release.main(), 1)
            self.assertFalse(export.call_args.args[1].exists())
            self.assertTrue(release.ROOT.is_dir())
