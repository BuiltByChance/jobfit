"""Offline checks for preparing and comparing the pre-deployment asset manifest."""
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile

from deploy.staging import artifacts
from qa import verify_release


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(self.enterContext(TemporaryDirectory()))
        self.jar = self.temp / "candidate.jar"
        self.output = self.temp / "核对目录"
        self.files = {
            "index.html": b'<script src="/staging/assets/index-12345678.js"></script>',
            "jobfit.svg": b"<svg/>",
            "assets/index-12345678.js": b"main",
            "assets/ReviewDesk-abc_2345.js": b"first\nsecond\n",
        }
        self.known = artifacts.manifest({k: sha256(v).digest() for k, v in self.files.items()})
        self.log = self.enterContext(redirect_stdout(StringIO()))
        self.err = self.enterContext(redirect_stderr(StringIO()))

    def package(self, entries):
        with ZipFile(self.jar, "w") as jar:
            jar.writestr("BOOT-INF/classes/application.yml", "outside the front end")
            for name, value in entries:
                jar.writestr("BOOT-INF/classes/static/" + name, value)

    def run_check(self, expected=None):
        with patch.object(sys, "argv", ["artifacts", "check-jar", str(self.jar), expected or self.known]):
            return artifacts.main()

    def test_order_does_not_change_signature_and_nothing_is_extracted(self):
        self.package(reversed(self.files.items()))
        before = self.jar.read_bytes()
        self.assertEqual(self.run_check(), 0)
        self.assertIn(self.known, self.log.getvalue())
        self.assertEqual(list(self.temp.iterdir()), [self.jar])
        self.assertEqual(before, self.jar.read_bytes())

    def test_unchanged_home_does_not_hide_modified_missing_or_extra_chunks(self):
        key = "assets/ReviewDesk-abc_2345.js"
        for replacement in (b"first\r\nsecond\r\n", b"other\nsecond\n", None, "extra"):
            with self.subTest(change=replacement):
                content = dict(self.files)
                if replacement is None:
                    del content[key]
                elif replacement == "extra":
                    content["assets/new-12345678.js"] = b"unexpected"
                else:
                    content[key] = replacement
                self.package(content.items())
                self.assertEqual(self.run_check(), 1)
        self.assertIn("与指定构建不一致", self.err.getvalue())

    def test_invalid_archive_invalid_signature_and_duplicate_paths_fail(self):
        self.jar.write_bytes(b"truncated")
        self.assertEqual(self.run_check(), 1)
        self.package(self.files.items())
        self.assertEqual(self.run_check("123"), 1)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            self.package([*self.files.items(), ("jobfit.svg", b"other")])
        self.assertEqual(self.run_check(), 1)
        self.assertIn("重复静态路径", self.err.getvalue())

    def test_build_reads_export_only_and_leaves_existing_output_untouched(self):
        seen = []
        revision = "b" * 40

        def export(root, folder, ref):
            self.assertEqual(ref, revision)
            (folder / "jobfit-frontend").mkdir()
            return ref

        def run(command, *, cwd, env, check):
            self.assertNotEqual(cwd, verify_release.ROOT / "jobfit-frontend")
            self.assertTrue(check)
            seen.append(command)
            if "build" in command:
                self.assertIn("--base=/staging/", command)
                for name, value in self.files.items():
                    path = cwd / "dist" / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(value)

        with patch.object(verify_release, "export_commit", side_effect=export) as source, \
                patch.object(artifacts.shutil, "which", return_value="pnpm"), \
                patch.object(artifacts.subprocess, "run", side_effect=run):
            artifacts.build(revision, self.output)
            self.assertIn("--frozen-lockfile", seen[0])
            self.assertIn(self.known, self.log.getvalue())
            self.assertFalse(source.call_args.args[1].exists())
            with self.assertRaisesRegex(RuntimeError, "尚不存在"):
                artifacts.build(revision, self.output)
            self.assertEqual(source.call_count, 1)
            self.assertEqual((self.output / "index.html").read_bytes(), self.files["index.html"])
