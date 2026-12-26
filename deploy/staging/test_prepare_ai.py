import contextlib
import io
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import prepare_ai as ai


class ReviewSetupTest(unittest.TestCase):
    def test_no_shell_command_or_username_without_a_matching_staging_account(self):
        with patch.object(ai, "run") as run:
            for bad in ["", "x", "x y", "x' OR 1", "a; b", "账户", "abc\n"]:
                with self.assertRaises(ValueError):
                    ai.account_id(bad)
            run.assert_not_called()
        with patch.object(ai, "run", return_value=""):
            with self.assertRaises(ValueError):
                ai.account_id("student")
        with patch.object(ai, "run", side_effect=["a" * 64, ""]):
            with self.assertRaises(ValueError):
                ai.account_id("student")

    def test_looks_up_only_eligible_id_on_local_test_database(self):
        with patch.object(ai, "run", side_effect=["a" * 64, "71"]) as run:
            self.assertEqual(71, ai.account_id("Student_123"))
            ps, sql = run.call_args_list
            self.assertIn("label=com.docker.compose.project=jobfit-staging", ps.args)
            self.assertIn("label=com.docker.compose.service=db", ps.args)
            self.assertNotIn("student_123", " ".join(sql.args))
            self.assertEqual(sql.kwargs["stdin"], "SELECT id FROM account WHERE username = 'student_123' LIMIT 1;\n")
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "ok")) as run:
            self.assertEqual("ok", ai.run("ps"))
            self.assertEqual(run.call_args.args[0][:3], ["docker", "--host", "unix:///var/run/docker.sock"])

    def test_refuses_arguments_and_noninteractive_passwords(self):
        with patch.object(ai.getpass, "getpass") as prompt, contextlib.redirect_stderr(io.StringIO()) as errors:
            with patch.object(ai.sys, "argv", ["setup", "test-only-placeholder"]):
                self.assertEqual(2, ai.main())
            self.assertNotIn("test-only-placeholder", errors.getvalue())
            with patch.object(ai.sys, "argv", ["setup"]), patch.object(ai.sys.stdin, "isatty", return_value=False):
                self.assertEqual(2, ai.main())
            prompt.assert_not_called()

    @unittest.skipUnless(os.name == "posix" and hasattr(os, "geteuid") and os.geteuid() == 0,
                         "Use a disposable Linux container as root to test Unix modes")
    def test_private_mount_permissions_ownership_and_rotation(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp).resolve()
            folder.chmod(0o700)
            dest = folder / "coach"
            for invalid in ["", "x", "t e s t" * 4, "invalid\nvalue", "a" * 513]:
                with self.assertRaises(ValueError):
                    ai.save(folder, 7, invalid, rotate=False)
            self.assertFalse(dest.exists())
            ai.save(folder, 7, "fixture-test-first", rotate=False)
            access = dest / "access.env"
            key = dest / "key"
            self.assertEqual("JOBFIT_AI_ACCOUNT_IDS=7\n", access.read_text())
            self.assertEqual(0o700, stat.S_IMODE(dest.stat().st_mode))
            self.assertEqual(0o600, stat.S_IMODE(access.stat().st_mode))
            self.assertEqual(0o440, stat.S_IMODE(key.stat().st_mode))
            self.assertEqual(10001, key.stat().st_gid)
            self.assertEqual(0, key.stat().st_uid)
            self.assertEqual("fixture-test-first", key.read_text())
            with self.assertRaises(ValueError):
                ai.save(folder, 7, "fixture-test-second", rotate=False)
            with self.assertRaises(ValueError):
                ai.save(folder, 8, "fixture-test-second", rotate=True)
            self.assertEqual("fixture-test-first", key.read_text())
            ai.save(folder, 7, "fixture-test-second", rotate=True)
            self.assertEqual("fixture-test-second", key.read_text())
            self.assertEqual([dest], list(folder.iterdir()))
            folder.chmod(0o750)
            with self.assertRaises(ValueError):
                ai.save(folder, 7, "fixture-test-third", rotate=True)
            self.assertEqual("fixture-test-second", key.read_text())


if __name__ == "__main__":
    unittest.main()
