"""Private BM25F adapter. Pin each query to one immutable, verified index."""

from __future__ import annotations

import argparse
import json
import os
import threading
import time
from contextlib import contextmanager
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .corpus import Job
from .catalog_io import board_path, references
from .search import Index

MAX_BYTES = 4 * 1024 * 1024
MAX_RECORDS = 2000
CLIENT = "jobfit-discovery-v1"


def key_for(value: int) -> str:
    # The research index breaks ties by lexical ID. Preserve numeric database order.
    return f"{value:019d}"


def document(row: dict) -> Job:
    if not isinstance(row, dict) or set(row) != {
            "id", "title", "company", "kind", "skills", "duties", "requirements"}:
        raise ValueError("unexpected document")
    key = row["id"]
    if type(key) is not int or not 0 < key < 2**63 or not isinstance(row["skills"], list):
        raise ValueError("invalid job id or skills")
    return Job(key_for(key), row["title"], row["company"], row["kind"], (), row["duties"],
               row["requirements"], tuple(row["skills"]))


class Ranker:
    """Keep the read-only board independent of the small mutable site catalog."""

    def __init__(self, board: Path | None = None, *, catalog: Path | None = None):
        self._index: Index | None = None
        self._lock = threading.Lock()
        self._load = threading.Lock()
        self._boards: dict[str, tuple[Index, frozenset[str]]] = {}
        self._fixed = None
        self._catalog = catalog
        if catalog and board:
            raise ValueError("只能指定固定文件或动态目录中的一种")
        if board:
            from .board import read_board
            self._fixed, jobs = read_board(board)
            self._boards[self._fixed] = (Index(jobs), frozenset(job.id for job in jobs))
        elif catalog:
            self._projection(self.version)

    @property
    def version(self):
        return references(self._catalog / "state/active")[0] if self._catalog else self._fixed

    def _projection(self, digest):
        if not isinstance(digest, str):
            raise BoardChanged()
        cached = self._boards.get(digest)
        if cached is not None:
            return cached
        if not self._catalog:
            raise BoardChanged()
        # The Java publisher warms a candidate while active queries continue
        # without taking this lock. Only local pointers authorize a disk read.
        with self._load:
            if digest in self._boards:
                return self._boards[digest]
            from .board import read_board
            try:
                current, *previous = references(self._catalog / "state/active")
                if digest != current and digest not in previous:
                    proposed = references(self._catalog / "files/candidate")
                    if proposed != (current, digest):
                        raise BoardChanged()
                actual, jobs = read_board(board_path(self._catalog, digest))
                if actual != digest:
                    raise BoardChanged()
                entry = (Index(jobs), frozenset(job.id for job in jobs))
            except (OSError, ValueError, KeyError, TypeError) as exc:
                raise BoardChanged() from exc
            # Bounded copy-on-write. A running request still owns its old index.
            self._boards = {k: v for k, v in self._boards.items() if k == current or k in previous} | {
                digest: entry}
            return entry

    def _get(self, jobs: tuple[Job, ...]) -> Index:
        with self._lock:
            if self._index is None or self._index.jobs != jobs:
                self._index = Index(jobs)
            return self._index

    def rank(self, data: dict) -> dict:
        use_board = isinstance(data, dict) and "board" in data
        if (not isinstance(data, dict) or set(data) - {"keepOrder"} !=
                {"q", "board" if use_board else "documents", "eligible", "page", "size"}
                or not isinstance(data.get("keepOrder", False), bool)):
            raise ValueError("unexpected request")
        rows, eligible = data.get("documents"), data["eligible"]
        q, page, size = data["q"], data["page"], data["size"]
        if (not isinstance(q, str) or not 0 < len(q) <= 80
                or type(page) is not int or not 1 <= page <= 1_000_000
                or type(size) is not int or not 1 <= size <= 50
                or not isinstance(eligible, list)
                or not all(type(key) is int for key in eligible)):
            raise ValueError("invalid query or limits")
        if use_board:
            index, ids = self._projection(data["board"])
        else:
            if not isinstance(rows, list) or not 0 < len(rows) <= MAX_RECORDS:
                raise ValueError("invalid site documents")
            jobs = tuple(document(row) for row in rows)
            ids = frozenset(job.id for job in jobs)
        if len(eligible) > len(ids):
            raise ValueError("too many candidates")
        allowed = frozenset(key_for(key) for key in eligible)
        if len(allowed) != len(eligible) or not allowed.issubset(ids):
            raise ValueError("invalid candidates")
        if not use_board:
            index = self._get(jobs)
        # Apply SQL filters before paging. Distinct database rows have their own
        # pay, location, bookmarks and applications, so never merge equal text.
        order = {key_for(key): n for n, key in enumerate(eligible)} if data.get("keepOrder") else None
        result = index.search(q, model="bm25f", collapse=False, allowed_ids=allowed, display_order=order,
                              limit=size, offset=(page - 1) * size)
        def explain(term):
            evidence = asdict(term)
            if use_board:
                names = {"要求": "方向与条件", "职责": "城市"}
                evidence["fields"] = {names.get(k, k): v for k, v in term.fields.items()}
            return evidence

        return {
            "model": result.model, "page": page, "size": size,
            "corpus": len(index.jobs), "candidates": result.candidates,
            "total": result.matches, "terms": result.terms, "unknown": result.unknown,
            "items": [{"id": int(h.job.id), "score": h.score,
                       "evidence": [explain(term) for term in h.evidence]} for h in result.hits],
        }


class BoardChanged(Exception):
    """Never combine a new app release with old index weights."""


class RankServer(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"
    request_queue_size = 16

    def __init__(self, port: int, *, container=False, board=None, catalog=None):
        self.ranker = Ranker(board, catalog=catalog)
        self.capacity = threading.BoundedSemaphore(3)
        super().__init__(("0.0.0.0" if container else "127.0.0.1", port), Handler)


class Handler(BaseHTTPRequestHandler):
    server: RankServer
    timeout = 4

    def log_message(self, *args):
        pass

    def send_json(self, status, data):
        content = json.dumps(data, ensure_ascii=False, allow_nan=False,
                             separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path != "/health" or "Origin" in self.headers:
            return self.send_json(404, {})
        status = {"service": CLIENT}
        try:
            version = self.server.ranker.version
        except (OSError, ValueError):
            return self.send_json(503, {})
        if version:
            status["board"] = version
        self.send_json(200, status)

    def body_size(self):
        size = self.headers.get("Content-Length", "")
        if (len(self.headers.get_all("Content-Length", [])) != 1 or "Transfer-Encoding" in self.headers
                or len(size) > 8 or not size.isascii() or not size.isdecimal()):
            return 0
        return int(size)

    def reject(self, status):
        # Headers may arrive before the body. Abruptly closing a socket with
        # unread data can reset the connection and hide the error on Windows.
        self.send_json(status, {})
        remaining = min(self.body_size(), MAX_BYTES)
        deadline = time.monotonic() + 0.25
        try:
            while remaining:
                wait = deadline - time.monotonic()
                if wait <= 0:
                    break
                self.connection.settimeout(wait)
                block = self.rfile.read1(min(remaining, 65536))
                if not block:
                    break
                remaining -= len(block)
        except OSError:
            pass  # The client already closed or stopped sending the rejected body.

    def do_POST(self):
        if self.path != "/v1/bm25f":
            return self.reject(404)
        if ("Origin" in self.headers or "Cookie" in self.headers
                or self.headers.get("X-JobFit-Client") != CLIENT):
            return self.reject(403)
        if self.headers.get_content_type() != "application/json":
            return self.reject(415)
        size = self.body_size()
        if not 0 < size <= MAX_BYTES:
            return self.reject(413)
        if not self.server.capacity.acquire(blocking=False):
            return self.reject(503)
        try:
            raw = self.rfile.read(size)
            if len(raw) != size:
                return self.send_json(400, {})
            result = self.server.ranker.rank(json.loads(raw))
            self.send_json(200, result)
        except BoardChanged:
            self.send_json(409, {})
        except (ValueError, TypeError, RecursionError):
            self.send_json(400, {})
        finally:
            self.server.capacity.release()


@contextmanager
def local_ranker(board=None):
    """A free loopback port owned by this launch, closed with the Java process."""
    with RankServer(0, board=board) as server:
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            worker.join()


def main():
    parser = argparse.ArgumentParser(description="Internal JobFit BM25F ranker")
    parser.add_argument("--container", action="store_true",
                        help="Listen on an isolated container network without publishing a port")
    parser.add_argument("--port", type=int, default=8767)
    args = parser.parse_args()
    board = os.environ.get("JOBFIT_BOARD_FILE")
    catalog = os.environ.get("JOBFIT_BOARD_DIR")
    with RankServer(args.port, container=args.container, board=Path(board) if board else None,
                    catalog=Path(catalog) if catalog else None) as server:
        print(f"JobFit BM25F ready on {server.server_address}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
