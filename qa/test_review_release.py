from pathlib import Path
import json
import shutil
import tempfile
import unittest

from review_release import render, release, SAMPLES, SUMMARY
from review_quality import compare, score


class ReleaseTests(unittest.TestCase):
    def test_archives_agree_with_the_ui_for_both_runs_and_extra_cases(self):
        self.assertEqual(render(), SUMMARY.read_text(encoding="utf8"))
        summary = release()
        self.assertEqual((summary["cases"], summary["checks"], summary["actions"], summary["additional"]),
                         (61, 106, 12, 12))
        self.assertEqual(len({item["digest"] for item in summary["versions"]}), 5)
        self.assertEqual([item["both"] for item in summary["versions"][:3]], [57, 60, 59])
        for key in ("posting", "resume", "point", "refs", "user", "request", "secret"):
            self.assertNotIn('"' + key + '"', render())

    def test_regressions_cannot_be_averaged_away_or_compared_across_corpora(self):
        old = score(SAMPLES / "v7-1.jsonl")
        bad = score(SAMPLES / "v8-1.jsonl")
        result = compare(old, bad)
        self.assertIn("t13/J2#2/status", result["regressed"])
        self.assertFalse(result["eligible"])
        with self.assertRaises(ValueError):
            compare(old, score(SAMPLES / "v8-transfer.jsonl"))

    def test_substituting_one_capture_or_selecting_an_unregistered_pair_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            shutil.copytree(SAMPLES, root, dirs_exist_ok=True)
            self.assertEqual(release(), release(root))
            path = root / "v6-2.jsonl"
            path.write_bytes((root / "v6-1.jsonl").read_bytes())
            with self.assertRaises(ValueError):
                release(root)
            manifest = root / "manifest.json"
            wrong = json.loads(manifest.read_text(encoding="utf8"))
            wrong["published"] = 8
            manifest.write_text(json.dumps(wrong), encoding="utf8")
            with self.assertRaisesRegex(ValueError, "未登记"):
                release(root)
