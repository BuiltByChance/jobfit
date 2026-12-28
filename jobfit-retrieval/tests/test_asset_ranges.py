import io
import re
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from jobfit_ir import asset_ranges as ranges, radar


DATA = b"abcdefghijklmnopqrstuvwxyz"
LINK = radar.BASE + "immutable"
API = f"https://api.github.com/repos/{radar.REPO}/releases/assets/21"
CDN = "https://release-assets.githubusercontent.com/asset?signature=private"


def reply(lo, hi, *, body=None, status=206, url=CDN):
    stream = io.BytesIO(DATA[lo:hi] if body is None else body)
    stream.status = status
    stream.headers = {"Content-Length": str(hi - lo)}
    if status == 206:
        stream.headers["Content-Range"] = f"bytes {lo}-{hi - 1}/{len(DATA)}"
    stream.geturl = lambda: url
    return stream


class AssetTransferTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(ranges, "THRESHOLD", 16))
        self.enterContext(patch.object(ranges, "BLOCK", 4))
        self.enterContext(patch.object(ranges, "WORKERS", 3))
        self.enterContext(patch.object(radar.time, "sleep"))
        self.open = self.enterContext(patch.object(radar, "_opener")).return_value.open
        self.messages = []
        self.dest = io.BytesIO()
        self.calls = []

    def fetch(self, serve, *, asset=21):
        def handle(req, timeout):
            self.assertGreater(timeout, 0)
            header = req.get_header("Range")
            if header:
                m = re.fullmatch(r"bytes=(\d+)-(\d+)", header)
                lo, hi = int(m[1]), int(m[2]) + 1
            else:
                lo, hi = 0, len(DATA)
            self.calls.append((req.full_url, lo, hi))
            return serve(req.full_url, lo, hi)

        self.open.side_effect = handle
        radar.fetch(LINK, self.dest, len(DATA), asset=asset, exact=True, progress=self.messages.append)
        self.assertEqual(self.dest.getvalue(), DATA)
        self.assertEqual(self.dest.tell(), len(DATA))
        self.assertNotIn("private", str(self.messages))

    def test_parallel_writes_are_positioned_and_reuse_checked_redirect(self):
        gate = threading.Barrier(3, timeout=3)

        def serve(url, lo, hi):
            if lo in (1, 5, 9):
                gate.wait()
            return reply(lo, hi)

        self.fetch(serve)
        self.assertEqual(self.calls[0], (API, 0, 1))
        self.assertCountEqual(self.calls[1:], [(CDN, i, min(len(DATA), i + 4))
                                              for i in range(1, len(DATA), 4)])
        self.assertTrue(self.messages[-1].endswith("100%"))

    def test_short_body_retries_only_missing_bytes_with_no_asset_id(self):
        def serve(url, lo, hi):
            if lo == 5:
                return reply(lo, hi, body=DATA[5:7])
            return reply(lo, hi)

        self.fetch(serve, asset=None)
        self.assertEqual(self.calls[0], (LINK, 0, 1))
        self.assertEqual(self.calls.count((CDN, 5, 9)), 1)
        self.assertEqual(self.calls.count((CDN, 7, 9)), 1)

    def test_expired_link_refresh_keeps_completed_parts(self):
        self.enterContext(patch.object(ranges, "WORKERS", 1))

        def serve(url, lo, hi):
            if url == LINK:
                return reply(lo, hi, url=CDN + "2")
            if url == CDN and lo == 9:
                raise HTTPError(url, 403, "expired", {}, None)
            return reply(lo, hi)

        self.fetch(serve)
        self.assertEqual([lo for url, lo, hi in self.calls if url == CDN + "2"], [9, 13, 17, 21, 25])

    def test_ignored_probe_reads_normal_body_without_another_request(self):
        self.fetch(lambda *_: reply(0, len(DATA), status=200))
        self.assertEqual(self.calls, [(API, 0, 1)])

    def test_expired_redirect_is_renewed_even_with_only_public_file_links(self):
        def serve(url, lo, hi):
            if url == CDN and lo == 5 and self.calls.count((CDN, 5, 9)) == 1:
                raise HTTPError(url, 403, "expired", {}, None)
            return reply(lo, hi)

        self.fetch(serve, asset=None)
        self.assertEqual(self.calls.count((LINK, 0, 1)), 2)
        self.assertEqual(self.calls.count((CDN, 5, 9)), 2)

    def test_range_support_lost_midway_discards_sparse_file_before_serial_restart(self):
        def serve(url, lo, hi):
            if lo == 9 or url == LINK:
                return reply(0, len(DATA), status=200)
            return reply(lo, hi)

        self.fetch(serve)
        self.assertEqual(self.calls[-1], (LINK, 0, len(DATA)))

    def test_wrong_offsets_lengths_and_redirect_hosts_are_rejected(self):
        def bad(lo, hi, mode):
            res = reply(lo, hi)
            if lo == 0 and mode == "foreign":
                return reply(lo, hi, url="https://example.org/?signature=private")
            if lo == 5:
                if mode == "position":
                    return reply(4, hi - 1)
                if mode == "length":
                    res.headers["Content-Length"] = "99"
                if mode == "overrun":
                    return reply(lo, hi, body=b"12345")
            return res

        for mode in ("foreign", "position", "length", "overrun"):
            with self.subTest(mode=mode), self.assertRaises(ValueError) as ctx:
                self.fetch(lambda url, lo, hi: bad(lo, hi, mode))
            self.assertNotIn("private", str(ctx.exception))
        self.assertFalse(any("example.org" in url for url, _, _ in self.calls))

    def test_quota_on_asset_api_switches_to_direct_release_only(self):
        def serve(url, lo, hi):
            if url == API:
                raise HTTPError(url, 403, "quota", {"X-RateLimit-Remaining": "0"}, None)
            return reply(lo, hi)

        self.fetch(serve)
        self.assertEqual(self.calls[:2], [(API, 0, 1), (LINK, 0, 1)])

    def test_budget_is_shared_by_all_workers(self):
        with self.assertRaises(radar.SourceUnavailable) as ctx:
            ranges.Parts(len(DATA), None).transfer(CDN, self.dest, radar._opener, time.monotonic() - 1)
        self.assertEqual(ctx.exception.reason, "deadline")
        self.open.assert_not_called()
