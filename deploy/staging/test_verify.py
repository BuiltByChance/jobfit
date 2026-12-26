"""Offline tests for the staging verifier's read-only HTTP transport."""
from contextlib import redirect_stderr
from http.client import IncompleteRead
from io import StringIO
import ssl
import unittest
from unittest.mock import MagicMock, call, patch
from urllib.error import HTTPError, URLError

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


if __name__ == "__main__":
    unittest.main()
