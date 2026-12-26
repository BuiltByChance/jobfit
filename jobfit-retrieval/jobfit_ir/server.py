"""Read-only local search service. It never opens a supplied URL or file name."""

from __future__ import annotations

import json
import os
from collections import Counter
from dataclasses import asdict
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .corpus import load
from .batches import Catalog, today
from .board import board_id
from .live import LiveCatalog
from .prepare import observation
from .search import Index, MODELS

ORIGINS = {f"http://{host}:{port}" for port in (5173, 8080) for host in ("127.0.0.1", "localhost")}
PREVIEW_WEB = 18082
PREVIEW_INDEX = 18765
PREVIEW_ORIGIN = f"http://127.0.0.1:{PREVIEW_WEB}"
REPLAY_WEB = 18083
REPLAY_INDEX = 18766
REPLAY_ORIGIN = f"http://127.0.0.1:{REPLAY_WEB}"
PAGE_SIZE = 8
MAX_REQUEST = 8192
SEARCH_ROUTES = ("/search", "/compare", "/openings")
CHANGE_ROUTE = "/changes"


def metadata(index: Index, sample: bool) -> dict:
    cities = Counter(city for job in index.jobs for city in job.cities)
    seen = [observation(job.seen) for job in index.jobs if job.seen]
    return {
        "version": 1, "total": len(index.jobs),
        "models": list(MODELS), "comparison": True, "openings": True,
        "sample": sample, "cities": [c for c, _ in cities.most_common()],
        "degrees": sorted({job.degree for job in index.jobs if job.degree}),
        "latest": max(seen).isoformat() if seen else None, "pageSize": PAGE_SIZE,
        "interns": sum(job.kind == "实习" for job in index.jobs),
    }


def respond(index: Index, params: dict, *, route: str = "/search",
            not_before: date | None = None, allowed_ids: frozenset[str] | None = None) -> dict:
    if route not in SEARCH_ROUTES:
        raise ValueError("未知检索接口")
    allowed = {"query", "title", "kind", "city", "degree"}
    if route != "/compare":
        allowed.update({"model", "page"})
    if route != "/search":
        allowed.add("jobId")
    if not isinstance(params, dict) or set(params) - allowed:
        raise ValueError("查询参数有误")
    page = params.get("page", 1)
    if type(page) is not int or not 1 <= page <= (len(index.jobs) - 1) // PAGE_SIZE + 1:
        raise ValueError("页数超出范围")
    kwargs = {key: params[key] for key in params if key != "page"}
    if not all(isinstance(v, str) and len(v) <= 500 for v in kwargs.values()):
        raise ValueError("查询条件格式有误")
    if not kwargs.get("query", "").strip() or kwargs.get("kind", "") not in ("", "实习", "校招"):
        raise ValueError("请输入有效的查询词和招聘类型")
    if not_before:
        kwargs["not_before"] = not_before
    if allowed_ids is not None:
        kwargs["allowed_ids"] = allowed_ids
    if route != "/search":
        job_id = kwargs.pop("jobId", "")
        if not job_id.strip():
            raise ValueError("请指定岗位")
        if route == "/compare":
            results = index.standings(job_id=job_id, **kwargs)
            return {"jobId": job_id, "standings": [asdict(row) for row in results]}
        kwargs["group_id"] = job_id
    if kwargs.get("model", "bm25f") not in MODELS:
        raise ValueError("检索模型无效")
    result = index.search(**kwargs, limit=PAGE_SIZE, offset=(page - 1) * PAGE_SIZE)
    if page > 1 and not result.hits:
        raise ValueError("当前搜索没有这一页")
    if route == "/openings":
        return {"jobId": job_id, "model": result.model, "page": page, "total": result.matches,
                "hits": [asdict(hit) for hit in result.hits]}
    return {**asdict(result), "page": page}


class LabServer(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR can bind over another live listener, even on loopback.
    allow_reuse_address = os.name != "nt"

    def __init__(self, port: int, index: Index | Catalog, sample: bool):
        if port == REPLAY_INDEX and (not sample or isinstance(index, Catalog)):
            raise ValueError("回放端口仅用于虚构样本。")
        if isinstance(index, Catalog):
            if sample:
                raise ValueError("日常批次不能标为虚构示例。")
            self.live = LiveCatalog(index)
            self.fixed = None
        else:
            self.live = None
            self.fixed = index, metadata(index, sample)
        if port == PREVIEW_INDEX:
            self.origins = {PREVIEW_ORIGIN}
        elif port == REPLAY_INDEX:
            self.origins = {REPLAY_ORIGIN}
        else:
            self.origins = ORIGINS
        super().__init__(("127.0.0.1", port), LabHandler)

    def describe(self) -> dict:
        if not self.live:
            return self.fixed[1]
        view, ok = self.live.refresh()
        details = {**view.describe(today()), "refreshFailed": not ok}
        return {**metadata(view.index, False), "catalog": details}

    def query(self, params, route):
        if not self.live:
            return respond(self.fixed[0], params, route=route)
        view, day = self.live.current, today()
        allowed_ids = None
        if isinstance(params, dict):
            if route == CHANGE_ROUTE or "snapshot" in params or "change" in params:
                if params.get("snapshot") != view.token(day):
                    return None
                params = {key: val for key, val in params.items() if key != "snapshot"}
            if route == CHANGE_ROUTE:
                if not view.changes:
                    raise ValueError("此批次没有可对照的历史明细")
                return view.changes.page(params)
            if "change" in params:
                kind = params.pop("change")
                if (not isinstance(kind, str) or not view.changes
                        or kind not in view.changes.searchable):
                    raise ValueError("此批次没有对应的岗位变更范围")
                allowed_ids = view.changes.searchable[kind]
        result = respond(view.index, params, route=route, not_before=day, allowed_ids=allowed_ids)
        for hit in result.get("hits", ()):
            if hit["job"]["url"]:
                hit["job"]["boardId"] = board_id(hit["job"]["url"])
        return result


class LabHandler(BaseHTTPRequestHandler):
    server: LabServer
    timeout = 5

    def log_message(self, *args):
        # Queries can contain personal interests. Do not log headers or body.
        pass

    def authorized(self) -> bool:
        return (self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"
                and self.headers.get("Origin") in self.server.origins)

    def reply(self, status, data=None):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8") if data is not None else b""
        self.send_response(status)
        if self.authorized():
            self.send_header("Access-Control-Allow-Origin", self.headers["Origin"])
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if payload:
            self.wfile.write(payload)

    def do_OPTIONS(self):
        self.reply(204 if self.authorized() and (self.path == "/meta" or self.is_query()) else 403)

    def is_query(self):
        return self.path in SEARCH_ROUTES or (self.server.live is not None and self.path == CHANGE_ROUTE)

    def do_GET(self):
        if not self.authorized():
            return self.reply(403)
        if self.path != "/meta":
            return self.reply(404)
        self.reply(200, self.server.describe())

    def do_POST(self):
        size = self.headers.get("Content-Length", "")
        if (self.headers.get("Transfer-Encoding") or not size.isascii() or not size.isdecimal()
                or len(size) > 5 or not 0 < int(size) <= 65536):
            return self.reply(413)
        # Drain small rejected requests before closing. Otherwise Windows may
        # reset the connection before the client can read an error response.
        body = self.rfile.read(int(size))
        if not self.authorized():
            return self.reply(403)
        if not self.is_query():
            return self.reply(404)
        if self.headers.get_content_type() != "application/json":
            return self.reply(415)
        if len(body) != int(size) or len(body) > MAX_REQUEST:
            return self.reply(413)
        try:
            params = json.loads(body)
        except (ValueError, RecursionError):
            return self.reply(400, {"message": "无法读取查询参数"})
        try:
            data = self.server.query(params, self.path)
            if data is None:
                return self.reply(409, {"message": "本机批次或日期已变化，请刷新后重新搜索"})
            self.reply(200, data)
        except ValueError:
            message = "请检查关键词、职位名和页码" if self.path == "/search" else "请重新搜索并选择岗位"
            self.reply(400, {"message": message})


def serve(path: Path | Catalog, sample: bool, port: int = 8765):
    print("正在本机构建索引，完成后即可在 JobFit 中检索。", flush=True)
    index = path if isinstance(path, Catalog) else Index(load(path))
    with LabServer(port, index, sample) as server:
        print(f"已载入 {server.describe()['total']:,} 条记录，监听 127.0.0.1:{server.server_port}。", flush=True)
        if port == 8765:
            print("启动 JobFit 后打开 http://127.0.0.1:8080/#/lab 或开发页面 "
                  "http://127.0.0.1:5173/#/lab 。按 Ctrl+C 停止检索。", flush=True)
        else:
            print("开发时设置 VITE_JOBFIT_LAB_PORT=8766，再启动 http://127.0.0.1:5173/#/lab 。"
                  "按 Ctrl+C 停止检索。", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
