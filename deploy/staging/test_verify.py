"""Offline tests for the staging verifier's read-only HTTP transport."""
from contextlib import redirect_stderr, redirect_stdout
from http.client import IncompleteRead
from io import StringIO
from pathlib import Path
import ssl
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import MagicMock, call, patch
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit

if __package__:
    from . import verify
else:
    import verify


class TransportTests(unittest.TestCase):
    url = "https://example.invalid/staging/api/jobs?q=private-query"

    def setUp(self):
        self.client = MagicMock()
        self.response = self.client.open.return_value.__enter__.return_value
        self.response.status = 200
        self.response.headers = {"Content-Type": "application/json"}
        self.response.read.return_value = b"{}"
        self.output = StringIO()
        self.enterContext(redirect_stderr(self.output))
        self.wait = self.enterContext(patch.object(verify.time, "sleep"))

    def test_connection_interrupted_then_body_truncated(self):
        self.client.open.side_effect = [URLError(ssl.SSLEOFError()), self.client.open.return_value,
                                        self.client.open.return_value]
        self.response.read.side_effect = [IncompleteRead(b"{", 1), b"{}"]
        self.assertEqual(verify.read_https(self.client, self.url), (self.response.headers, b"{}"))
        self.assertEqual(self.client.open.call_args_list, [call(self.url, timeout=20)] * 3)
        self.assertEqual(self.wait.call_args_list, [call(1), call(2)])
        self.assertIn("SSLEOFError", self.output.getvalue())
        self.assertNotIn("private-query", self.output.getvalue())

    def test_timeout_stops_after_two_retries(self):
        self.client.open.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            verify.read_https(self.client, self.url)
        self.assertEqual(self.client.open.call_count, 3)
        self.assertEqual(self.wait.call_count, 2)

    def test_http_certificate_and_unexpected_tls_errors_fail_immediately(self):
        for error in (HTTPError(self.url, 429, "rate limit", {}, None),
                      URLError(ssl.SSLCertVerificationError()), ssl.SSLError("TLS")):
            with self.subTest(error=error):
                self.client.open.reset_mock()
                self.client.open.side_effect = error
                with self.assertRaises(type(error)):
                    verify.read_https(self.client, self.url)
                self.client.open.assert_called_once()
                self.wait.assert_not_called()

    def test_invalid_response_is_not_retried(self):
        self.response.status = 204
        with self.assertRaises(RuntimeError):
            verify.read_https(self.client, self.url)
        self.response.read.assert_not_called()
        self.client.open.assert_called_once()
        self.wait.assert_not_called()


class AssetConnectionTests(unittest.TestCase):
    def setUp(self):
        self.new = self.enterContext(patch.object(verify, "HTTPSConnection"))
        self.wait = self.enterContext(patch.object(verify.time, "sleep"))
        self.enterContext(redirect_stderr(StringIO()))
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        self.client = verify.AssetConnection(urlsplit("https://example.invalid:10443"), self.tls)
        self.addCleanup(self.client.close)
        self.conn = self.new.return_value
        self.res = self.conn.getresponse.return_value.__enter__.return_value
        self.res.status = 200
        self.res.read.return_value = b"asset"

    def test_reuses_authenticated_transport_not_cookies_then_rotates(self):
        for n in range(64):
            self.assertEqual(verify.read_https(self.client, f"/staging/assets/{n}")[1], b"asset")
        self.new.assert_called_once_with("example.invalid", 10443, context=self.tls, timeout=20)
        self.conn.close.assert_not_called()
        verify.read_https(self.client, "/staging/")
        self.assertEqual(self.new.call_count, 2)
        self.conn.close.assert_called_once()
        self.assertEqual(self.conn.request.call_args_list, [
            *(call("GET", f"/staging/assets/{n}") for n in range(64)), call("GET", "/staging/")])

    def test_truncated_response_is_retried_on_a_fresh_socket(self):
        self.res.read.side_effect = [IncompleteRead(b"a", 4), b"asset"]
        self.assertEqual(verify.read_https(self.client, "/jobfit.svg")[1], b"asset")
        self.assertEqual(self.new.call_count, 2)
        self.conn.close.assert_called_once()
        self.wait.assert_called_once_with(1)

    def test_connection_reset_while_reusing_keeps_the_next_path(self):
        self.conn.request.side_effect = [None, ConnectionResetError(), None]
        verify.read_https(self.client, "/a")
        verify.read_https(self.client, "/b")
        self.assertEqual(self.conn.request.call_args_list,
                         [call("GET", "/a"), call("GET", "/b"), call("GET", "/b")])
        self.assertEqual(self.new.call_count, 2)

    def test_rejects_external_paths_redirects_and_bad_certificates(self):
        for path in ("//elsewhere.invalid/file", "https://elsewhere.invalid/"):
            with self.assertRaises(RuntimeError):
                verify.read_https(self.client, path)
        self.new.assert_not_called()
        self.res.status = 302
        with self.assertRaisesRegex(RuntimeError, "HTTP 302"):
            verify.read_https(self.client, "/")
        self.res.read.assert_not_called()
        self.conn.request.side_effect = ssl.SSLCertVerificationError()
        with self.assertRaises(ssl.SSLCertVerificationError):
            verify.read_https(self.client, "/")
        self.wait.assert_not_called()


class BuildTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.wait = self.enterContext(patch.object(verify.time, "sleep"))
        self.assets = {
            "index.html": b'<script src="/staging/assets/index-12345678.js"></script>',
            "jobfit.svg": b"<svg/>",
            "assets/index-12345678.js": b"main",
            "assets/ReviewDesk-abc_2345.js": b"lazy",
            "assets/pdfdata/cmaps/UniGB-UCS2-H.bcmap": b"pdf",
        }
        for name, content in self.assets.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        self.html = self.assets["index.html"]
        self.paths = verify.build_inventory(self.root)

    def test_release_paths_are_not_interchangeable(self):
        with self.assertRaises(RuntimeError):
            verify.build_inventory(self.root, live=True)
        (self.root / "index.html").write_bytes(self.html.replace(b"/staging/", b"/"))
        self.assertEqual(set(verify.build_inventory(self.root, live=True)), set(self.paths))
        with self.assertRaises(RuntimeError):
            verify.build_inventory(self.root)

    def test_includes_lazy_and_pdf_assets_then_rechecks_entry(self):
        read = MagicMock(side_effect=lambda path: (None, self.assets[path or "index.html"]))
        with redirect_stdout(StringIO()):
            verify.verify_build(read, self.html, self.paths)
        self.assertEqual(read.call_args_list,
                         [call(p) for p in sorted(self.assets) if p != "index.html"] + [call("")])
        self.assertEqual(self.wait.call_args_list, [call(0.2)] * len(self.assets))

    def test_explicit_https_proxy_keeps_the_original_opener(self):
        with patch.object(verify, "getproxies", return_value={"https": "http://proxy.invalid"}), \
                patch.object(verify, "read_https", return_value=({"X-Robots-Tag": "noindex"}, self.html)), \
                patch.object(verify, "verify_build", side_effect=RuntimeError("checked")) as run, \
                patch.object(verify, "AssetConnection") as direct:
            with self.assertRaisesRegex(RuntimeError, "checked"):
                verify.verify("https://example.invalid/", dist=self.root)
            run.assert_called_once()
            direct.assert_not_called()

    def test_wrong_entry_stops_before_asset_download(self):
        read = MagicMock()
        with self.assertRaisesRegex(RuntimeError, "首页与指定构建不符"):
            verify.verify_build(read, b"other", self.paths)
        read.assert_not_called()
        self.wait.assert_not_called()

    def test_same_size_different_content_or_switch_fails(self):
        for bad in ("assets/ReviewDesk-abc_2345.js", "index.html"):
            with self.subTest(path=bad):
                changed = {**self.assets, bad: b"!" * len(self.assets[bad])}
                with self.assertRaisesRegex(RuntimeError, "与本地构建不符|首页发生变化"):
                    verify.verify_build(lambda name: (None, changed[name or "index.html"]),
                                        self.html, self.paths)

    def test_unexpected_local_files_rejected_before_connecting(self):
        for name in (".env", "api/jobs", "assets/notes.txt", "assets/old.js.map", "assets/.private"):
            with self.subTest(path=name), patch.object(verify, "build_opener") as opener:
                local = self.root / name
                local.parent.mkdir(exist_ok=True)
                local.write_text("not a public asset", encoding="utf-8")
                with self.assertRaisesRegex(RuntimeError, "发现非"):
                    verify.verify("https://example.invalid", dist=str(self.root))
                opener.assert_not_called()
                local.unlink()
                if name == "api/jobs":
                    local.parent.rmdir()

    def test_wrong_base_or_missing_entry_chunk_fails(self):
        for url in ("/assets/index-12345678.js", "/staging/assets/missing-12345678.js",
                    "https://example.invalid/staging/assets/index-12345678.js"):
            with self.subTest(url=url):
                (self.root / "index.html").write_text(f'<script src="{url}"></script>', encoding="utf-8")
                with self.assertRaisesRegex(RuntimeError, "--base=/staging/"):
                    verify.build_inventory(self.root)

    def test_link_rejected(self):
        path = self.root / "assets" / "shortcut-12345678.js"
        with patch.object(Path, "is_symlink", lambda p: p.name == path.name):
            path.write_bytes(b"ignored")
            with self.assertRaisesRegex(RuntimeError, "包含链接"):
                verify.build_inventory(self.root)


if __name__ == "__main__":
    unittest.main()
