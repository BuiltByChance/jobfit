"""Read-only HTTPS checks for JobFit staging and production sites."""
from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
from http.client import HTTPException, HTTPSConnection, IncompleteRead
from http.cookies import SimpleCookie
from html.parser import HTMLParser
import json
import math
from pathlib import Path
import re
import ssl
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener, getproxies, HTTPSHandler


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        if tag in ("link", "script"):
            self.urls.extend(value for key, value in attrs if key in ("href", "src"))


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


def read_https(client, url):
    """Retry interrupted, idempotent GETs only. Never retry HTTP or validation failures."""
    for attempt in range(3):
        try:
            with client.open(url, timeout=20) as res:
                check(res.status == 200, f"站点响应异常，HTTP {res.status}")
                return res.headers, res.read()
        except (OSError, IncompleteRead) as error:
            cause = error.reason if isinstance(error, URLError) else error
            interrupted = isinstance(cause, (ssl.SSLEOFError, ConnectionResetError, ConnectionAbortedError,
                                             BrokenPipeError, TimeoutError, IncompleteRead))
            if isinstance(error, HTTPError) or not interrupted or attempt == 2:
                raise
            print(f"重试  只读连接中断（{type(cause).__name__}），第 {attempt + 1}/2 次", file=sys.stderr)
            time.sleep(attempt + 1)


class AssetConnection:
    """Read only the validated build paths on one origin, without cookies or redirects."""

    def __init__(self, origin, context):
        self.origin = origin
        self.context = context
        self.conn = None
        self.requests = 0

    def close(self):
        if self.conn is not None:
            self.conn.close()
            self.conn = None
        self.requests = 0

    @contextmanager
    def open(self, path, timeout):
        # The caller supplies the site prefix and a name from build_inventory.
        check(path.startswith("/") and not path.startswith("//"), "需要站内文件路径")
        if self.requests == 64:
            self.close()
        if self.conn is None:
            self.conn = HTTPSConnection(self.origin.hostname, self.origin.port,
                                        context=self.context, timeout=timeout)
        try:
            self.conn.request("GET", path)
            with self.conn.getresponse() as result:
                self.requests += 1
                yield result
        except (OSError, HTTPException):
            # A truncated body or a stale socket must not carry into the next GET.
            self.close()
            raise


def build_inventory(folder, *, live=False):
    """Only request paths from a clean JobFit Vite build, never arbitrary local filenames."""
    base = Path(folder)
    check(base.is_dir() and not base.is_symlink(), "请提供独立的前端构建目录")
    base = base.resolve()
    paths = {}
    remaining = list(base.iterdir())
    while remaining:
        path = remaining.pop()
        name = path.relative_to(base).as_posix()
        check(not path.is_symlink() and path.resolve() == path, "构建目录中不能包含链接")
        if path.is_dir():
            check(name in ("assets", "assets/pdfdata", "assets/pdfdata/cmaps",
                           "assets/pdfdata/standard_fonts"), "发现非构建目录，请使用全新输出路径")
            remaining.extend(path.iterdir())
            continue
        allowed = re.fullmatch(
            r"index\.html|jobfit\.svg|assets/[\w.-]+-[\w-]{8}\.(?:m?js|css)|"
            r"assets/pdfdata/(?:fflate|pdfjs-dist)-LICENSE\.txt|"
            r"assets/pdfdata/cmaps/(?:LICENSE|[\w-]+\.bcmap)|"
            r"assets/pdfdata/standard_fonts/(?:LICENSE_[A-Z]+|[\w-]+\.(?:ttf|pfb))",
            name, re.ASCII)
        check(allowed and ".." not in name and path.is_file() and path.stat().st_size,
              "发现非公开构建文件或空文件，请使用全新的 JobFit 前端输出目录")
        paths[name] = hashlib.sha256(path.read_bytes()).digest()
    check("index.html" in paths and "jobfit.svg" in paths, "前端入口或站点图标缺失")
    assets = Assets()
    assets.feed((base / "index.html").read_text(encoding="utf-8"))
    prefix = "/" if live else "/staging/"
    check(any(u.endswith(".js") for u in assets.urls) and
          all(u.startswith(prefix) and u[len(prefix):] in paths for u in assets.urls),
          f"请用 --base={prefix} 构建并确认入口引用的文件齐全")
    return dict(sorted(paths.items()))


def verify_build(read, html, paths):
    """Compare the entry first, then lazy chunks and PDF data at a bounded rate."""
    check(hashlib.sha256(html).digest() == paths["index.html"], "首页与指定构建不符，已停止检查")
    checked = 1
    for name, digest in paths.items():
        if name == "index.html":
            continue
        time.sleep(0.2)
        check(hashlib.sha256(read(name)[1]).digest() == digest, f"资源 {name} 与本地构建不符")
        checked += 1
        if checked % 50 == 0:
            print(f"进度  已核对 {checked}/{len(paths)} 个前端文件", flush=True)
    time.sleep(0.2)
    check(read("")[1] == html, "核对期间首页发生变化，请重新验证")
    print(f"通过  {len(paths)} 个前端文件与指定构建逐字节一致")


def verify(origin: str, ca: str | None = None, expected: int | None = None, batch: str | None = None,
           persistent: bool = False, auto: bool = False, dist: str | None = None, *, live=False):
    parsed = urlsplit(origin)
    check(parsed.scheme == "https" and parsed.hostname and not parsed.username
          and not parsed.password and not parsed.query and not parsed.fragment
          and parsed.path in ("", "/"), "请使用不含路径和账号的 HTTPS 站点地址")
    prefix = "/" if live else "/staging/"
    inventory = build_inventory(dist, live=live) if dist is not None else None
    context = ssl.create_default_context(cafile=ca)
    client = build_opener(NoRedirects(), HTTPSHandler(context=context))
    root = origin.rstrip("/") + prefix

    def read(path):
        return read_https(client, root + path)

    def api(path):
        headers, body = read("api/" + path)
        check(headers.get_content_type() == "application/json", "API 类型不符")
        return json.loads(body)

    headers, html = read("")
    check("noindex" in headers.get("X-Robots-Tag", ""), "公开岗位摘要页缺少索引限制")
    assets = Assets()
    assets.feed(html.decode("utf-8"))
    check(assets.urls and any(u.endswith(".js") for u in assets.urls), "找不到前端入口")
    if inventory:
        if getproxies().get("https"):
            # Keep the system's proxy selection and bypass rules intact.
            verify_build(read, html, inventory)
        else:
            with closing(AssetConnection(parsed, context)) as assets_client:
                verify_build(lambda name: read_https(assets_client, prefix + name), html, inventory)
    else:
        for url in assets.urls:
            check(url.startswith(prefix) and ".." not in url and
                  re.fullmatch(r"jobfit\.svg|assets/[\w.-]+\.(?:js|css|woff2)", url[len(prefix):], re.ASCII),
                  "静态资源越出本站构建路径")
            check(read(url[len(prefix):])[1], "静态资源为空")
    print("通过  HTTPS、页面和静态资源路径")
    headers, body = read("api/session")
    cookies = SimpleCookie()
    for value in headers.get_all("Set-Cookie", []):
        cookies.load(value)
    session_name = "JOBFIT_LIVE_SESSION" if live else "JOBFIT_STAGING_SESSION"
    check(set(cookies) == {session_name}, "会话 Cookie 名称不符")
    c = cookies[session_name]
    check(c["secure"] and c["httponly"] and c["path"] == ("/" if live else "/staging")
          and c["samesite"].lower() == "lax" and not c["domain"], "会话 Cookie 作用域不符")
    session = json.loads(body)
    check(session["user"] is None and session["csrfToken"], "访客会话不符")
    if persistent:
        check(session.get("persistent") is True and session.get("guidedDemo") is False,
              "未连接持久化数据库")
        print("通过  持久化存储与独立会话", prefix)
    options = api("jobs/options")
    board = options.get("board")
    check(options["bm25f"] and options["publicCount"] == 0 and board and board["count"] > 0,
          "请检查排序服务和两个容器的精简文件挂载")
    total = board["count"]
    if auto:
        update = options.get("boardUpdate") or {}
        check(set(update) == {"state", "lastSuccess", "nextCheck"}
              and update["state"] in ("activated", "unchanged"), "没有成功的自动更新检查")
        last = datetime.fromisoformat(update["lastSuccess"])
        upcoming = datetime.fromisoformat(update["nextCheck"])
        now = datetime.now(timezone.utc)
        check(last.tzinfo is not None and upcoming.tzinfo is not None
              and last - timedelta(minutes=2) <= now <= upcoming + timedelta(minutes=2)
              and timedelta(0) < upcoming - last <= timedelta(hours=24), "自动更新检查已过期")
        print(f"通过  上次检查 {last.isoformat()}，下次检查 {upcoming.isoformat()}")
    check((expected is None or total == expected) and (batch is None or batch == board["batch"]),
          "线上岗位数量或批次与预期不一致")
    check(api("jobs?source=sample")["total"] == 0 and not options["bySource"]["sample"]["cities"]
          and api("jobs?source=all&size=1")["total"] == api("jobs?size=1")["total"] == total,
          "检查默认岗位来源，测试站不应存在示例岗位")
    tagged = api("jobs?source=board&tagged=true&size=1")
    untagged = api("jobs?source=board&tagged=false&size=1")
    check(tagged["total"] == board["tagged"] and tagged["total"] + untagged["total"] == total,
          "技能标签计数不符")
    if untagged["items"]:
        check(untagged["items"][0]["match"].get("total") is None, "未识别技能的岗位不应计算百分比")
    print(f"通过  独立访客会话，{total:,} 条真实岗位，示例 0 条，识别到技能 {tagged['total']:,} 条")
    query = {"source": "board", "q": "Java", "sort": "relevance", "size": 6}

    def search(**params):
        return api("jobs?" + urlencode({**query, **params}))

    basic = search()
    check(basic["total"] > 0 and not basic.get("ranking"), "关键词全匹配结果异常")
    first = search(retrieval="bm25f")
    second = search(retrieval="bm25f", page=2)
    if auto:
        check(all(r.get("boardBatch") == board["batch"] for r in (basic, first, second, tagged, untagged)),
              "检索响应的批次不同，请核对是否刚好切换了批次")
    combined = first["items"] + second["items"]
    check(first["ranking"]["model"] == "bm25f" and first["ranking"]["corpus"] == total
          and first["total"] == second["total"] and first["total"] > 6
          and len({e["job"]["id"] for e in combined}) == len(combined) == min(12, first["total"]),
          "BM25F 结果或分页异常")
    top = combined[0]
    for item in combined + untagged["items"]:
        job = item["job"]
        link = urlsplit(job["sourceUrl"])
        digest = hashlib.sha256(job["sourceUrl"].encode()).digest()
        check(link.scheme == "https" and link.hostname and not link.username and not link.password
              and job["board"] and not job["sample"] and job["checkedOn"] and job["sourceName"] == "Job Radar"
              and job["id"] == (1 << 52) + (int.from_bytes(digest[:7], "big") >> 4), "来源或稳定标识异常")
        check(not {"requirements", "duties", "raw"}.intersection(job), "接口不应包含原文")
        if job["skills"]:
            seen = set()
            for line in job["description"].splitlines():
                origin_name, sep, labels = line.partition("提到　")
                check(sep and origin_name in ("职位名称", "岗位职责", "任职要求"), "技能出处异常")
                seen.update(labels.split("、"))
            check(seen == set(job["skills"]), "技能与出处不符")
        else:
            check(job["description"] == "未识别出词表中的技能，请查看招聘原文。", "未标记岗位含未知内容")
    same = api("jobs/" + str(top["job"]["id"]) + "/match?resumeId=0")
    check(same["job"] == top["job"] and same["match"] == top["match"], "匹配详情与搜索结果不符")
    check(all(math.isclose(sum(t["contribution"] for t in e["evidence"]), e["relevance"])
              for e in combined), "逐词贡献之和与总分不符")
    city = search(retrieval="bm25f", city="广州")
    check(0 < city["total"] <= first["total"] and
          all("广州" in x["job"]["city"].split("、") for x in city["items"]), "广州筛选异常")
    ordered = search(retrieval="bm25f", sort="match", size=12)["items"]
    scores = [-1 if x["match"]["total"] is None else x["match"]["total"] for x in ordered]
    check(len(scores) == len(combined) and sorted(scores, reverse=True) == scores, "按匹配度重排异常")
    print(f"通过  Java 关键词 {basic['total']:,} 条、BM25F {first['total']:,} 条、广州 {city['total']} 条")
    print("通过  分页、重排、技能来源、招聘链接、匹配结果与逐词得分")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="只读验证 JobFit，不注册账号或提交数据")
    parser.add_argument("--live", action="store_true", help="验证正式站根路径及独立 Cookie")
    parser.add_argument("origin", help="HTTPS 站点根地址，不含 /staging/")
    parser.add_argument("--ca", help="本机测试证书文件，默认使用系统证书库")
    parser.add_argument("--expect-board", type=int, help="预期公开的岗位条数")
    parser.add_argument("--expect-batch", help="预期的岗位批次编号")
    parser.add_argument("--persistent", action="store_true", help="确认后端报告持久化存储")
    parser.add_argument("--auto", action="store_true", help="核对上次成功检查、下次时间和检索批次")
    parser.add_argument("--dist", help="逐个比对本机构建目录中的前端文件")
    args = parser.parse_args()
    verify(args.origin, args.ca, args.expect_board, args.expect_batch, args.persistent, args.auto, args.dist,
           live=args.live)
