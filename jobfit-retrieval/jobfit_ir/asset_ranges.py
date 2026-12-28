"""Bounded parallel transfer of an immutable, size-pinned release asset."""

from __future__ import annotations

import http.client
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

THRESHOLD = 8 * 1024**2
BLOCK = 2 * 1024**2
WORKERS = 6
TIMEOUT = 20


class SourceUnavailable(ValueError):
    """Only transport errors may trigger a second official route."""

    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason


class Unsupported(http.client.HTTPException):
    """An endpoint stopped honoring Range. Reopen a single sequential stream."""


def check_deadline(deadline):
    if time.monotonic() >= deadline:
        raise SourceUnavailable("deadline", "下载超时")


def validate(response, start, end, total):
    """end is exclusive. An incorrect interval must never be written."""
    if response.status == 200:
        raise Unsupported()
    expected = f"bytes {start}-{end - 1}/{total}"
    if response.status != 206 or response.headers.get("Content-Range") != expected:
        raise ValueError("断点续传范围与清单不符")
    length = response.headers.get("Content-Length")
    if length is not None and int(length) != end - start:
        raise ValueError("分段长度与清单不符")


class Parts:
    """The one-byte probe supplies byte zero. Reuse progress on a fresh redirect."""

    def __init__(self, size, progress):
        self.size = size
        self.progress = progress
        self.remaining = {start: min(start + BLOCK, size) for start in range(1, size, BLOCK)}
        self.received = 1
        self.quarter = 0

    def transfer(self, url, dest, make_opener, deadline):
        # The URL comes from a checked GitHub redirect and never goes to disk
        # or logs. Workers never contact the release API for individual parts.
        lock = threading.Lock()
        stopped = threading.Event()
        spans = iter(tuple(self.remaining.items()))

        def worker():
            try:
                opener = make_opener()
                while not stopped.is_set():
                    with lock:
                        span = next(spans, None)
                    if span is None:
                        return
                    start, end = span
                    data = self._read(opener, url, start, end, deadline, stopped)
                    if data is None:
                        return
                    with lock:
                        dest.seek(start)
                        dest.write(data)
                        del self.remaining[start]
                        self.received += len(data)
                        quarter = self.received * 4 // self.size
                        if self.progress and quarter > self.quarter:
                            self.quarter = quarter
                            self.progress(f"分段下载 {self.received * 100 // self.size}%")
            except Exception:
                stopped.set()
                raise

        count = min(WORKERS, len(self.remaining))
        with ThreadPoolExecutor(max_workers=count) as pool:
            tasks = [pool.submit(worker) for _ in range(count)]
            for task in tasks:
                task.result()
        if self.remaining or self.received != self.size:
            raise ValueError("分段下载不完整")
        dest.seek(self.size)

    def _read(self, opener, url, start, end, deadline, stopped):
        data = bytearray()
        for attempt in range(4):
            if stopped.is_set():
                return None
            check_deadline(deadline)
            pos = start + len(data)
            req = urllib.request.Request(url, headers={
                "User-Agent": "JobFit-local-catalog/1", "Range": f"bytes={pos}-{end - 1}"})
            try:
                with closing(opener.open(req, timeout=TIMEOUT)) as response:
                    validate(response, pos, end, self.size)
                    while block := response.read1(64 * 1024):
                        if stopped.is_set():
                            return None
                        check_deadline(deadline)
                        if start + len(data) + len(block) > end:
                            raise ValueError("下载超过分段范围")
                        data.extend(block)
                    if start + len(data) == end:
                        return data
            except urllib.error.HTTPError as exc:
                exc.close()
                if exc.code in (401, 403):
                    # The CDN redirect can expire even for an anonymous asset
                    # with no API id. Obtain a fresh URL from its original source.
                    raise http.client.HTTPException("expired redirect") from None
                if exc.code < 500 or attempt == 3:
                    raise
            except Unsupported:
                raise
            except (OSError, http.client.HTTPException):
                if attempt == 3:
                    raise
            if attempt < 3:
                stopped.wait(attempt + 1)
        raise http.client.IncompleteRead(b"")
