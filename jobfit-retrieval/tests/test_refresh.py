import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from jobfit_ir import publisher as pub, refresh, radar
from jobfit_ir.catalog_io import references
from test_batches import DAY, fixture

NOW = datetime(2020, 2, 29, 13, 30, tzinfo=refresh.BEIJING)


class RefreshTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.scratch = base = Path(temp.name)
        self.root = base / "catalog"
        self.files = self.root / "files"
        self.pointer = self.root / "state/active"
        self.release = fixture(base, 1, {str(i): {} for i in range(4)})
        with patch("jobfit_ir.board.labels", return_value=[[["Java"], [], []]] * 4):
            path, self.old = pub.build(self.release, base, DAY)
        self.remote = radar.Release(self.release.name, NOW - timedelta(hours=2))
        pub.seed(self.root, path, self.old.digest, self.remote)
        self.assertEqual(pub.active(self.root)[0], self.old)
        now = patch.object(refresh, "clock", return_value=NOW)
        now.start()
        self.addCleanup(now.stop)

    def cycle(self):
        with redirect_stdout(io.StringIO()):
            return refresh.cycle(self.root)

    def test_repeating_a_manifest_skips_both_large_downloads(self):
        with patch.object(radar, "latest", return_value=self.remote), patch.object(radar, "download") as dl:
            self.assertTrue(self.cycle())
            dl.assert_not_called()
        result = refresh.status(self.root)
        self.assertEqual(result["state"], "unchanged")
        self.assertEqual(result["nextCheck"], "2020-02-29T21:30:00+08:00")
        self.assertTrue(refresh.health(self.root))
        with self.assertRaises(FileExistsError):
            pub.seed(self.root, self.scratch / "result.board.jsonl", self.old.digest, self.remote)

    def test_new_release_crosses_boundary_only_after_acknowledgement(self):
        source = fixture(self.scratch, 2, {str(i): {} for i in range(1, 6)})
        release = radar.Release(source.name, NOW)
        acknowledged = []

        def accept(seconds):
            self.assertEqual(seconds, 1)
            old, new = references(self.files / "candidate")
            self.assertEqual(old, self.old.digest)
            self.assertEqual(references(self.pointer), (old,))
            self.assertTrue((self.files / f"{new}.board.jsonl").exists())
            pub.atomic(self.pointer, f"{new} {old}\n".encode())
            acknowledged.append(new)

        with patch.object(radar, "latest", return_value=release), \
             patch.object(radar, "download", return_value=source), \
             patch("jobfit_ir.board.labels", return_value=[[["Java"], [], []]] * 5), \
             patch.object(pub.time, "sleep", side_effect=accept):
            self.assertTrue(self.cycle())
        actual, saved = pub.active(self.root)
        self.assertEqual([actual.digest], acknowledged)
        self.assertEqual(saved, release)
        self.assertEqual(len(actual.ids), 5)
        report = refresh.status(self.root)
        self.assertEqual((report["state"], report["removed"], report["added"]), ("activated", 1, 2))
        self.assertFalse((self.files / "candidate").exists())
        self.assertEqual(list(self.root.rglob("*.db*")), [])
        self.assertEqual(list(self.root.rglob("*.xz")), [])
        self.assertNotIn("维护服务", "".join(p.read_text(encoding="utf8") for p in self.files.iterdir()))

    def test_offline_error_does_not_leak_a_signed_url_and_schedules_retry(self):
        with patch.object(radar, "latest", side_effect=OSError("token=secret&address=private")):
            for minutes in (30, 90, 180, 180):
                self.assertFalse(self.cycle())
                record = refresh.status(self.root)
                self.assertEqual(record["state"], "failed")
                self.assertEqual(record["nextCheck"], (NOW + timedelta(minutes=minutes)).isoformat())
                self.assertNotIn("secret", json.dumps(record))
        self.assertFalse(refresh.health(self.root))
        self.assertEqual(references(self.pointer), (self.old.digest,))
        self.assertFalse((self.files / "candidate").exists())

    def test_temporary_source_failure_exposes_only_a_short_reason_and_keeps_last_success(self):
        with patch.object(radar, "latest", return_value=self.remote):
            self.assertTrue(self.cycle())
        previous = refresh.status(self.root)["lastSuccess"]
        with patch.object(radar, "latest", side_effect=radar.SourceUnavailable("deadline", "token=private")):
            self.assertFalse(self.cycle())
        status = refresh.status(self.root)
        self.assertEqual((status["phase"], status["reason"], status["lastSuccess"]),
                         ("release", "deadline", previous))
        self.assertNotIn("private", json.dumps(status))
        self.assertEqual(references(self.pointer), (self.old.digest,))

    def test_bad_release_never_advances_and_audit_never_proposes(self):
        for published in [NOW - timedelta(days=7), NOW + timedelta(hours=1), NOW - timedelta(hours=3)]:
            with patch.object(radar, "latest", return_value=replace(self.remote, published=published)):
                self.assertFalse(self.cycle())
                self.assertEqual(refresh.status(self.root)["state"], "blocked")
        with patch.object(radar, "latest", return_value=self.remote), \
             patch.object(radar, "download", return_value=self.release), \
             patch("jobfit_ir.board.labels", return_value=[[["Java"], [], []]] * 4):
            result = refresh.sync(self.root, audit=True, progress=lambda **_: None)
            self.assertEqual(result["state"], "verified")
            self.assertEqual(result["sha256"], self.old.digest)
        with patch.object(radar, "latest", return_value=self.remote), \
             patch.object(radar, "download", return_value=self.release), \
             patch("jobfit_ir.board.labels", return_value=[[["Go"], [], []]] * 4):
            result = refresh.sync(self.root, audit=True, progress=lambda **_: None)
            self.assertEqual(result["reason"], "replay-mismatch")
        self.assertFalse((self.files / "candidate").exists())

    def test_large_disappearance_cannot_be_hidden_by_net_growth(self):
        ids = list(self.old.ids)
        same = self.old
        boundary = replace(same, ids=frozenset([*ids[1:], "new"]))
        self.assertEqual(pub.compare(same, boundary, DAY), {"removed": 1, "added": 1})
        for bad in [replace(same, ids=frozenset([*ids[2:], "x", "y", "z"])),
                    replace(same, latest=DAY - timedelta(days=9)),
                    replace(same, as_of=DAY + timedelta(days=1)),
                    replace(same, tagged=0), replace(same, interns=4)]:
            with self.assertRaises(pub.Hold):
                pub.compare(self.old, bad, DAY)

    def test_rejected_or_timed_out_proposal_leaves_active_unchanged(self):
        new = replace(self.old, digest="a" * 64)
        with self.assertRaises(TimeoutError):
            pub.propose(self.root, self.old, new, seconds=0)
        self.assertFalse((self.files / "candidate").exists())
        self.assertEqual(references(self.pointer), (self.old.digest,))
        with self.assertRaisesRegex(pub.Hold, "concurrent-change"):
            pub.propose(self.root, new, self.old)
        with refresh.lock(self.root), self.assertRaisesRegex(pub.Hold, "busy"):
            with refresh.lock(self.root):
                self.fail("concurrent writer acquired the lock")

    def test_status_and_catalog_reject_corruption_and_bound_retention(self):
        keep = "9" * 64
        pub.atomic(self.pointer, f"{self.old.digest} {keep}\n".encode())
        for i in range(9, 0, -1):
            (self.files / (str(i) * 64 + ".board.jsonl")).write_bytes(b"qa")
        other = self.files / "manual.board.jsonl"
        other.write_bytes(b"other")
        pub.prune(self.root)
        self.assertTrue(other.exists())
        self.assertTrue((self.files / (keep + ".board.jsonl")).exists())
        self.assertEqual(pub.active(self.root)[0], self.old)
        self.assertLessEqual(len(list(self.files.glob("*.board.jsonl"))), 6)
        pub.atomic(self.pointer, b"../../escape\n")
        with self.assertRaises(ValueError):
            references(self.pointer)

    def test_schedule_is_in_beijing_and_catches_the_next_slot_after_failure(self):
        self.assertEqual(refresh.schedule(NOW.astimezone(timezone.utc)), NOW + timedelta(hours=8))
        self.assertEqual(refresh.schedule(NOW.replace(hour=21)), NOW + timedelta(days=1))
        self.assertEqual(refresh.schedule(NOW - timedelta(minutes=3), failures=1), NOW)
        self.assertEqual(refresh.schedule(NOW.replace(hour=3)), NOW)

    def test_boot_skips_a_completed_slot_and_recovers_missing_interrupted_or_late_checks(self):
        class EndLoop(Exception):
            pass

        path = self.files / "status.json"
        with patch.object(radar, "latest", return_value=self.remote):
            self.assertTrue(self.cycle())
        previous = refresh.status(self.root)
        with patch.object(refresh, "cycle") as run, patch.object(refresh.time, "sleep", side_effect=EndLoop):
            with self.assertRaises(EndLoop):
                refresh.serve(self.root)
            run.assert_not_called()
        for value in [b"{", b"{}", b'{"state":"checking"}',
                      json.dumps(dict(previous, state="checking", nextCheck=None)).encode(),
                      json.dumps(dict(previous, nextCheck=NOW.isoformat())).encode(),
                      json.dumps(dict(previous, nextCheck=(NOW + timedelta(days=7)).isoformat())).encode()]:
            pub.atomic(path, value)
            with patch.object(refresh, "cycle", side_effect=EndLoop) as run, \
                 patch.object(refresh.time, "sleep", side_effect=EndLoop):
                with self.assertRaises(EndLoop):
                    refresh.serve(self.root)
                run.assert_called_once_with(self.root)

    def test_invalid_asset_fails_before_candidate_without_writing_raw_files(self):
        bad = fixture(self.scratch, 3, {"j": {}})
        spec = json.loads(bad.read_bytes())
        (self.scratch / spec["files"]["jobs.db.gz"]["asset"]).write_bytes(b"incomplete")
        with patch.object(radar, "latest", return_value=radar.Release(bad.name, NOW)), \
             patch.object(radar, "download", return_value=bad):
            self.assertFalse(self.cycle())
        self.assertEqual(refresh.status(self.root)["phase"], "prepare")
        self.assertFalse((self.files / "candidate").exists())
        self.assertEqual(references(self.pointer), (self.old.digest,))
        self.assertEqual(len(list(self.files.glob("*.board.jsonl"))), 1)
