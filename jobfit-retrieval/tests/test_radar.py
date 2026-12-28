import hashlib
import io
import json
import tempfile
import unittest
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from jobfit_ir import radar


def example():
    def item(tag, data):
        digest = hashlib.sha256(data).hexdigest()
        return {"asset": digest[:20] + "-" + tag, "sha256": digest, "size": len(data)}

    source = "a" * 64
    return {"version": 1, "generation": "0" * 20,
            "files": {"jobs.db.gz": item("jobs.db.gz", b"jobs"),
                      "jd_text.db.gz": {"sha256": source}},
            "variants": {"text_stream": {**item("jd_text.rows.jsonl.xz", b"text"),
                                         "version": 1, "source_sha256": source}}}


def encode(spec):
    raw = json.dumps(spec).encode()
    return f"manifest-{spec['generation']}-{hashlib.sha256(raw).hexdigest()[:20]}.json", raw


class RadarTest(unittest.TestCase):
    def listing_row(self, tag, published):
        spec = example()
        spec["generation"] = tag * 20
        name, raw = encode(spec)
        digest = hashlib.sha256(raw).hexdigest()
        row = (f'<li><a href="/{radar.REPO}/releases/download/{radar.TAG}/{name}">asset</a>'
               f'<clipboard-copy value="sha256:{digest}"></clipboard-copy>'
               f'<relative-time datetime="{published}"></relative-time></li>')
        return name, row

    @patch("jobfit_ir.radar.urllib.request.build_opener")
    def test_rate_limit_uses_same_public_release_verified_rows_only(self, build):
        name, new = self.listing_row("a", "2026-12-26T23:00:00Z")
        _, old = self.listing_row("b", "2026-12-26T05:00:00+08:00")
        foreign = new.replace(radar.REPO, "another/project").replace("23:00:00", "23:59:59")
        reply = io.BytesIO(f"<ul>{new}{foreign}{old}</ul>".encode())
        reply.headers, reply.status = {}, 200
        fetch = build.return_value.open
        fetch.side_effect = [urllib.error.HTTPError(radar.RELEASE, 403, "test",
                                                    {"X-RateLimit-Remaining": "0"}, None), reply]
        result = radar.latest()
        self.assertEqual((result.name, result.published.isoformat(), result.assets),
                         (name, "2026-12-27T07:00:00+08:00", {}))
        self.assertEqual([call.args[0].full_url for call in fetch.call_args_list],
                         [radar.RELEASE, radar.ASSET_LIST])

    def test_untrusted_or_truncated_html_cannot_select_an_older_release(self):
        _, row = self.listing_row("a", "2026-12-26T23:00:00Z")
        _, old = self.listing_row("b", "2026-12-26T05:00:00Z")
        for bad in ["<ul>" + old, "<ul>" + row.replace(radar.REPO, "elsewhere") + "</ul>",
                    "<ul>" + old + row.replace("sha256:", "sha256:00") + "</ul>",
                    "<ul>" + old + row.replace("datetime=", "hidden=") + "</ul>",
                    "<ul>" + old + row.replace("00Z", "00") + "</ul>"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                listing = radar._AssetList()
                listing.feed(bad)
                listing.release()

    @patch("jobfit_ir.radar.urllib.request.build_opener")
    def test_do_not_switch_on_non_quota_denial_or_invalid_api_data(self, build):
        reply = io.BytesIO(b'{"tag_name":"other"}')
        reply.headers, reply.status = {}, 200
        fetch = build.return_value.open
        fetch.side_effect = [urllib.error.HTTPError(radar.RELEASE, 403, "test", {}, None), reply]
        for _ in range(2):
            with self.assertRaises(ValueError):
                radar.latest()
        self.assertEqual([call.args[0].full_url for call in fetch.call_args_list],
                         [radar.RELEASE, radar.RELEASE])

    @patch("jobfit_ir.radar.time.sleep")
    @patch("jobfit_ir.radar.urllib.request.build_opener")
    def test_interrupted_asset_resumes_through_api_or_restarts_if_range_ignored(self, build, sleep):
        def chunk(data, length, part=None):
            response = io.BytesIO(data)
            response.headers = {"Content-Length": str(length)}
            if part:
                response.headers["Content-Range"] = part
            response.status = 206 if part else 200
            return response

        for reply in (chunk(b"llo", 3, "bytes 2-4/5"), chunk(b"hello", 5)):
            sequence = build.return_value.open
            sequence.side_effect = [chunk(b"he", 5), reply]
            out = io.BytesIO()
            radar.fetch(radar.BASE + "example", out, 5, asset=17, exact=True)
            self.assertEqual(out.getvalue(), b"hello")
            resume = sequence.call_args.args[0]
            self.assertEqual(resume.full_url, f"https://api.github.com/repos/{radar.REPO}/releases/assets/17")
            self.assertEqual(resume.get_header("Accept"), "application/octet-stream")
            self.assertEqual(resume.get_header("Range"), "bytes=2-")
        sequence.side_effect = [chunk(b"he", 5), chunk(b"oops", 4, "bytes 1-4/5")]
        with self.assertRaisesRegex(ValueError, "范围"):
            radar.fetch(radar.BASE + "example", io.BytesIO(), 5, asset=17, exact=True)
        for invalid in [True, 0, -1, "https://example.org"]:
            with self.assertRaisesRegex(ValueError, "编号"):
                radar.fetch(radar.BASE + "example", io.BytesIO(), 5, asset=invalid)

    def test_only_uploaded_numeric_asset_ids_are_eligible_for_fallback(self):
        name, _ = encode(example())
        items = [{"state": "uploaded", "name": name, "updated_at": "2026-12-26T00:00:00Z",
                  "url": "https://example.org/ignored", "id": 7},
                 {"state": "uploaded", "name": "data", "id": True},
                 {"state": "new", "name": "unfinished", "id": 26}]
        release = radar.select_release({"tag_name": radar.TAG, "assets": items})
        self.assertEqual(release.assets, {name: 7})

    def test_latest_is_by_time_not_listing_order_or_hash(self):
        name, _ = encode(example())
        assets = [{"state": state, "name": key, "updated_at": time}
                  for key, state, time in (
                      (name, "uploaded", "2026-12-25T18:00:00Z"),
                      (name.replace("0" * 20, "f" * 20), "uploaded", "2026-12-26T00:00:00+08:00"),
                      ("manifest.json", "uploaded", "2026-12-27T00:00:00Z"),
                      (name, "open", "2026-12-28T00:00:00Z"))]
        release = radar.select_release({"tag_name": radar.TAG, "assets": assets})
        self.assertEqual(release.name, name)
        self.assertEqual(release.published.isoformat(), "2026-12-26T02:00:00+08:00")
        with self.assertRaises(ValueError):
            radar.select_release({"tag_name": radar.TAG, "assets": assets[2:]})

    def test_release_integrity_and_path_limits(self):
        good = example()
        name, raw = encode(good)
        self.assertEqual(radar.parse(raw, name)[0]["size"], 4)
        for key, value in [("asset", "../../local"), ("size", -1),
                           ("size", radar.MAX_ASSET + 1), ("sha256", "1" * 64),
                           ("version", 2), ("source_sha256", "f" * 64)]:
            curr = example()
            curr["variants"]["text_stream"][key] = value
            label, data = encode(curr)
            with self.subTest(key=key), self.assertRaises(ValueError):
                radar.parse(data, label)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            radar.parse(raw + b" ", name)
        with self.assertRaises(ValueError):
            radar.parse(raw, name.replace("0" * 20, "1" * 20))

    def test_redirect_is_limited_to_download_hosts(self):
        handler = radar.ReleaseRedirect()
        request = urllib.request.Request(radar.RELEASE)
        for bad in ["http://github.com/a", "https://example.org/", "https://github.com@bad.org",
                    "https://github.com.bad.org/", "file:///local"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                handler.redirect_request(request, None, 302, "", {}, bad)
        link = "https://release-assets.githubusercontent.com/assets"
        self.assertEqual(handler.redirect_request(request, None, 302, "", {}, link).full_url, link)

    @patch("jobfit_ir.radar.time.sleep")
    @patch("jobfit_ir.radar.urllib.request.build_opener")
    def test_short_response_retry_restarts_at_zero_and_size_limit(self, build, sleep):
        def reply(data):
            response = io.BytesIO(data)
            response.headers = {"Content-Length": "5"}
            response.status = 200
            return response

        out = io.BytesIO()
        build.return_value.open.side_effect = [reply(b"xx"), reply(b"hello"), reply(b"hello")]
        radar.fetch(radar.RELEASE, out, 5)
        self.assertEqual(out.getvalue(), b"hello")
        sleep.assert_called_once()
        with self.assertRaisesRegex(ValueError, "大小"):
            radar.fetch(radar.RELEASE, out, 4)

    def test_bad_stream_never_publishes_manifest_and_good_cache_is_reused(self):
        name, raw = encode(example())
        release = radar.Release(name, datetime.now(radar.BEIJING))
        stream = b"oops"
        urls = []

        def emulate(url, dest, limit, *, asset, exact, progress):
            urls.append(url)
            self.assertTrue(url.startswith(radar.BASE))
            self.assertIsNone(asset)
            self.assertEqual(exact, not url.endswith(name))
            dest.write(raw if url.endswith(name) else b"jobs" if url.endswith(".gz") else stream)

        with tempfile.TemporaryDirectory() as tmp, patch("jobfit_ir.radar.fetch", emulate):
            root = Path(tmp)
            with self.assertRaisesRegex(ValueError, "校验失败"):
                radar.download(release, root, lambda _: None)
            self.assertFalse((root / name).exists())
            self.assertEqual(len(list(root.iterdir())), 1)
            stream = b"text"
            output = radar.download(release, root, lambda _: None)
            self.assertEqual(output.read_bytes(), raw)
            before = len(urls)
            radar.download(release, root, lambda _: None)
            self.assertEqual(len(urls), before)
            output.write_bytes(b"bad")
            radar.download(release, root, lambda _: None)
            self.assertEqual(len(urls), before + 1)
            self.assertEqual(output.read_bytes(), raw)
            self.assertEqual(sum(url.endswith(".gz") for url in urls), 1)
            self.assertEqual(sum(url.endswith(".xz") for url in urls), 2)
            self.assertEqual(len(list(root.iterdir())), 3)
