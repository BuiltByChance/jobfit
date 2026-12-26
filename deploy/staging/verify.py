"""Read-only HTTPS checks for a disposable JobFit staging site, using only the standard library."""
from __future__ import annotations

import argparse
from http.cookies import SimpleCookie
from html.parser import HTMLParser
import json
import math
import ssl
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener, HTTPSHandler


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


def verify(origin: str, ca: str | None = None):
    parsed = urlsplit(origin)
    check(parsed.scheme == "https" and parsed.hostname and not parsed.username
          and not parsed.password and not parsed.query and not parsed.fragment
          and parsed.path in ("", "/"), "请使用不含路径和账号的 HTTPS 站点地址")
    client = build_opener(NoRedirects(), HTTPSHandler(context=ssl.create_default_context(cafile=ca)))
    root = origin.rstrip("/") + "/staging/"

    def read(path):
        with client.open(root + path, timeout=20) as res:
            check(res.status == 200, "测试站请求未成功")
            return res.headers, res.read()

    def api(path):
        headers, body = read("api/" + path)
        check(headers.get_content_type() == "application/json", "API 类型不符")
        return json.loads(body)

    headers, html = read("")
    check("noindex" in headers.get("X-Robots-Tag", ""), "测试站缺少索引限制")
    assets = Assets()
    assets.feed(html.decode("utf-8"))
    check(assets.urls and any(u.endswith(".js") for u in assets.urls), "找不到前端入口")
    for url in assets.urls:
        check(url.startswith("/staging/") and ".." not in url and "\\" not in url, "静态资源越出测试路径")
        check(read(url[len("/staging/"):])[1], "静态资源为空")
    print("通过  HTTPS、页面和静态资源路径")
    headers, body = read("api/session")
    cookies = SimpleCookie()
    for value in headers.get_all("Set-Cookie", []):
        cookies.load(value)
    check(set(cookies) == {"JOBFIT_STAGING_SESSION"}, "会话 Cookie 名称不符")
    c = cookies["JOBFIT_STAGING_SESSION"]
    check(c["secure"] and c["httponly"] and c["path"] == "/staging"
          and c["samesite"].lower() == "lax" and not c["domain"], "会话 Cookie 作用域不符")
    session = json.loads(body)
    check(session["user"] is None and session["csrfToken"], "访客会话不符")
    options = api("jobs/options")
    check(options["bm25f"] and options["publicCount"] == 0 and api("jobs?source=all")["total"] == 24,
          "请核对检索服务与测试样本")
    print("通过  独立访客会话和 24 条示例岗位")
    query = {"source": "sample", "q": "云帆 Java", "sort": "relevance", "size": 6}

    def search(**params):
        return api("jobs?" + urlencode({**query, **params}))

    basic = search()
    check(basic["total"] == 1 and not basic.get("ranking"), "关键词全匹配结果异常")
    first = search(retrieval="bm25f")
    second = search(retrieval="bm25f", page=2)
    combined = first["items"] + second["items"]
    check(first["ranking"]["model"] == "bm25f" and first["ranking"]["corpus"] == 24
          and first["total"] == second["total"] == len(combined) == 9
          and len({e["job"]["id"] for e in combined}) == 9, "BM25F 结果或分页异常")
    top = combined[0]
    check(top["job"]["title"] == "Java 后端开发工程师" and top["match"]["total"] == 90
          and math.isclose(top["relevance"], 4.832069474532115, abs_tol=1e-8), "首条相关度或匹配度异常")
    check(all(math.isclose(sum(t["contribution"] for t in e["evidence"]), e["relevance"])
              for e in combined), "逐词贡献之和与总分不符")
    check(search(retrieval="bm25f", city="广州")["total"] == 4, "广州筛选异常")
    ordered = search(retrieval="bm25f", sort="match", size=12)["items"]
    check(sorted(ordered, key=lambda e: e["job"]["id"]) == sorted(combined, key=lambda e: e["job"]["id"])
          and all(a["match"]["total"] >= b["match"]["total"] for a, b in zip(ordered, ordered[1:])),
          "按匹配度重排异常")
    print("通过  关键词 1 条、BM25F 9 条、广州 4 条、分页与重排、首条 4.8321 和 90% 匹配")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="只读验证 /staging/，不注册账号或提交数据")
    parser.add_argument("origin", help="HTTPS 站点根地址，不含 /staging/")
    parser.add_argument("--ca", help="本机测试证书文件，默认使用系统证书库")
    args = parser.parse_args()
    verify(args.origin, args.ca)
