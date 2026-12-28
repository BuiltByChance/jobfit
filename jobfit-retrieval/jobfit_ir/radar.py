"""Fetch one verified Job Radar release into a private local cache. No credentials."""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import re
import tempfile
import time
import urllib.error
import urllib.request
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

from . import asset_ranges
from .asset_ranges import SourceUnavailable
from .prepare import BEIJING, verified_asset

PRIVATE = Path(__file__).resolve().parents[2] / "data/private"
DEFAULT_HOME = PRIVATE / "job-catalog"
REPO = "lijiaqi-AI-Product-Manager/job_radar"
TAG = "data-latest"
RELEASE = f"https://api.github.com/repos/{REPO}/releases/tags/{TAG}"
ASSET_LIST = f"https://github.com/{REPO}/releases/expanded_assets/{TAG}"
BASE = f"https://github.com/{REPO}/releases/download/{TAG}/"
CDN = {"release-assets.githubusercontent.com", "objects.githubusercontent.com"}
HOSTS = {"github.com", "api.github.com"} | CDN
MANIFEST = re.compile(r"manifest-([0-9a-f]{20})-([0-9a-f]{20})\.json")
MAX_MANIFEST = 128 * 1024
MAX_ASSET = 512 * 1024**2
MAX_LISTING = 8 * 1024**2


@dataclass(frozen=True)
class Release:
    name: str
    published: datetime
    assets: dict[str, int] = field(default_factory=dict, compare=False, repr=False)

    @property
    def generation(self) -> str:
        return self.name.split("-")[1]


def select_release(data: dict) -> Release:
    if data.get("tag_name") != TAG or data.get("draft") or data.get("prerelease"):
        raise ValueError("不是预期的正式数据发布")
    choices = []
    for asset in data["assets"]:
        name = asset["name"]
        if asset["state"] != "uploaded" or not MANIFEST.fullmatch(name):
            continue
        published = datetime.fromisoformat(asset["updated_at"])
        if published.tzinfo is None:
            raise ValueError("清单发布时间缺少时区")
        choices.append(Release(name, published.astimezone(BEIJING)))
    if not choices:
        raise ValueError("发布页没有可用的 v1 清单")
    picked = max(choices, key=lambda r: (r.published, r.name))
    # Construct a second official route from numeric IDs only. Never follow
    # arbitrary asset URLs supplied in a release listing.
    ids = {a["name"]: a["id"] for a in data["assets"] if a["state"] == "uploaded"
           and type(a.get("id")) is int and a["id"] > 0}
    return Release(picked.name, picked.published, ids)


class _AssetList(HTMLParser):
    """Read GitHub's public asset rows. Never request a URL taken from HTML."""

    def __init__(self):
        super().__init__()
        self.assets = []
        self.row = None
        self.complete = False

    def handle_starttag(self, tag, attrs):
        if tag == "li":
            if self.row is not None or self.complete:
                raise ValueError("发布文件列表结构异常")
            self.row = {}
        elif self.row is not None:
            fields = dict(attrs)
            if tag == "a":
                path = fields.get("href") or ""
                prefix = f"/{REPO}/releases/download/{TAG}/"
                if path.startswith(prefix) and MANIFEST.fullmatch(path[len(prefix):]):
                    self.row["name"] = path[len(prefix):]
            elif tag == "relative-time":
                self.row["time"] = fields.get("datetime")
            elif tag == "clipboard-copy":
                self.row["digest"] = fields.get("value")

    def handle_endtag(self, tag):
        if tag == "li" and self.row is not None:
            row, self.row = self.row, None
            if "name" in row:
                digest = row.get("digest") or ""
                if (not re.fullmatch("sha256:[0-9a-f]{64}", digest)
                        or digest[7:27] != MANIFEST.fullmatch(row["name"])[2] or not row.get("time")):
                    raise ValueError("发布文件列表中的清单摘要或时间异常")
                self.assets.append(dict(name=row["name"], updated_at=row["time"], state="uploaded"))
        elif tag == "ul" and self.row is None:
            self.complete = True

    def release(self) -> Release:
        self.close()
        if not self.complete or self.row is not None:
            raise ValueError("发布文件列表不完整")
        return select_release({"tag_name": TAG, "assets": self.assets})


class ReleaseRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        addr = urlsplit(newurl)
        if addr.scheme != "https" or addr.netloc not in HOSTS:
            raise ValueError("下载跳转地址不受支持")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _opener():
    return urllib.request.build_opener(ReleaseRedirect)


def _copy(response, dest, limit, exact, deadline):
    offset = dest.tell() if exact else 0
    if response.status == 200:
        # The origin may ignore Range and send the whole object.
        dest.seek(0)
        dest.truncate(0)
        offset = 0
    elif response.status == 206 and offset:
        asset_ranges.validate(response, offset, limit, limit)
    else:
        raise ValueError("下载状态异常")
    length = response.headers.get("Content-Length")
    if length and not 0 <= int(length) <= limit - offset:
        raise ValueError("下载文件超过大小限制")
    while block := response.read1(64 * 1024):
        asset_ranges.check_deadline(deadline)
        if dest.tell() + len(block) > limit:
            raise ValueError("下载文件超过大小限制")
        dest.write(block)
    if (length and dest.tell() != offset + int(length)) or (exact and dest.tell() != limit):
        raise http.client.IncompleteRead(b"")


def fetch(url: str, dest, limit: int, *, asset: int | None = None, exact: bool = False, progress=None):
    """Bound reads and retry transient failures. Never log signed redirect URLs."""
    opener = _opener()
    parts = asset_ranges.Parts(limit, progress) if exact and limit >= asset_ranges.THRESHOLD else None
    urls = [url]
    if asset is not None:
        if type(asset) is not int or asset < 1:
            raise ValueError("无效的文件编号")
        urls.append(f"https://api.github.com/repos/{REPO}/releases/assets/{asset}")
        if parts or not exact:
            # One API redirect per file. Keep the direct link for quota exhaustion.
            urls.reverse()
    dest.seek(0)
    dest.truncate(0)
    deadline = time.monotonic() + (1200 if exact else 180)
    attempts = 5 if exact else 3
    for attempt in range(attempts):
        offset = dest.tell() if exact else 0
        headers = {"User-Agent": "JobFit-local-catalog/1"}
        if asset is not None:
            headers["Accept"] = "application/octet-stream"
        if parts:
            headers["Range"] = "bytes=0-0"
        elif offset:
            headers["Range"] = f"bytes={offset}-"
        request = urllib.request.Request(urls[attempt % len(urls)], headers=headers)
        try:
            asset_ranges.check_deadline(deadline)
            with closing(opener.open(request, timeout=asset_ranges.TIMEOUT)) as response:
                if not parts or response.status == 200:
                    parts = None
                    _copy(response, dest, limit, exact, deadline)
                    return
                asset_ranges.validate(response, 0, 1, limit)
                endpoint = response.geturl()
                location = urlsplit(endpoint)
                if location.scheme != "https" or location.netloc not in HOSTS:
                    raise ValueError("下载跳转地址不受支持")
                if location.netloc not in CDN:
                    raise asset_ranges.Unsupported()
                first = response.read(2)
                if len(first) != 1:
                    raise http.client.IncompleteRead(b"")
                dest.seek(0)
                dest.write(first)
            parts.transfer(endpoint, dest, _opener, deadline)
            return
        except asset_ranges.Unsupported:
            # Never use a sparse file's current position as a resume offset.
            parts = None
            dest.seek(0)
            dest.truncate(0)
            if attempt + 1 == attempts:
                raise SourceUnavailable("range", "文件源不再支持分段下载") from None
        except urllib.error.HTTPError as exc:
            exc.close()
            limited = exc.code == 429 or (exc.code == 403 and (exc.headers or {}).get("X-RateLimit-Remaining") == "0")
            if limited and request.full_url == RELEASE:
                raise SourceUnavailable("rate-limit", "发布接口暂时限流") from None
            if limited and request.full_url != url:
                urls = [url]
            if (exc.code < 500 and not asset) or attempt + 1 == attempts:
                if exc.code >= 500:
                    raise SourceUnavailable(f"http-{exc.code}", f"数据源返回 HTTP {exc.code}") from None
                raise ValueError(f"数据源返回 HTTP {exc.code}，可稍后重试或改用本地清单") from None
        except (OSError, http.client.HTTPException):
            if attempt + 1 == attempts:
                raise SourceUnavailable("network", "下载中断，请检查网络或改用本地清单") from None
        asset_ranges.check_deadline(deadline)
        time.sleep(1 + attempt)


def latest() -> Release:
    with tempfile.TemporaryFile() as dest:
        try:
            fetch(RELEASE, dest, MAX_LISTING)
        except SourceUnavailable:
            # Only fall back on transport failure. A malformed or unexpected
            # release must fail closed, even if an older listing is available.
            fetch(ASSET_LIST, dest, MAX_LISTING)
            dest.seek(0)
            listing = _AssetList()
            listing.feed(dest.read().decode("utf-8"))
            return listing.release()
        dest.seek(0)
        return select_release(json.load(dest))


def parse(raw: bytes, name: str) -> tuple[dict, dict]:
    """Only immutable v1 names can supply URL path components."""
    match = MANIFEST.fullmatch(name)
    if (not match or len(raw) > MAX_MANIFEST
            or hashlib.sha256(raw).hexdigest()[:20] != match[2]):
        raise ValueError("清单文件名或 SHA-256 不匹配")
    spec = json.loads(raw)
    files = spec["files"]
    jobs, stream = files["jobs.db.gz"], spec["variants"]["text_stream"]
    source = files["jd_text.db.gz"]["sha256"]
    if (spec["generation"] != match[1] or spec["version"] != 1 or stream["version"] != 1
            or not re.fullmatch("[0-9a-f]{64}", source) or stream["source_sha256"] != source):
        raise ValueError("清单版本、批次或正文来源不一致")
    for item, suffix in ((jobs, "jobs.db.gz"), (stream, "jd_text.rows.jsonl.xz")):
        if (not re.fullmatch("[0-9a-f]{64}", item["sha256"])
                or item["asset"] != item["sha256"][:20] + "-" + suffix
                or type(item["size"]) is not int or not 0 < item["size"] <= MAX_ASSET):
            raise ValueError("清单内的文件名、大小或摘要异常")
    return jobs, stream


def download(release: Release, folder: Path, progress=print) -> Path:
    if not MANIFEST.fullmatch(release.name):
        raise ValueError("清单文件名不匹配")
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / release.name

    def get(name, output, limit):
        fetch(BASE + name, output, limit, asset=release.assets.get(name),
              exact=name != release.name, progress=progress)

    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        stage = Path(tmp)
        manifest = stage / release.name
        try:
            if target.is_symlink() or target.stat().st_size > MAX_MANIFEST:
                raise ValueError("本地清单异常")
            items = parse(target.read_bytes(), release.name)
            progress("复用已验证清单 " + release.name)
        except (FileNotFoundError, ValueError):
            with manifest.open("xb") as output:
                get(release.name, output, MAX_MANIFEST)
            items = parse(manifest.read_bytes(), release.name)
        for item in items:
            try:
                verified_asset(folder, item)
                progress("复用已验证文件 " + item["asset"])
                continue
            except (FileNotFoundError, ValueError):
                pass
            progress(f"下载 {item['asset']}（{item['size'] / 1024**2:.1f} MiB）")
            asset = stage / item["asset"]
            with asset.open("xb") as output:
                get(item["asset"], output, item["size"])
            verified_asset(stage, item)
            os.replace(asset, folder / item["asset"])
        if manifest.exists():
            os.replace(manifest, target)
    return target


def main():
    parser = argparse.ArgumentParser(description="检查 Job Radar 官方发布页，默认仅查询版本")
    parser.add_argument("--download", action="store_true", help="下载并校验，不改变当前检索版本")
    parser.add_argument("--cache", type=Path, default=DEFAULT_HOME / "downloads")
    args = parser.parse_args()
    try:
        release = latest()
        print("Job Radar", release.generation, release.published.isoformat(), flush=True)
        if args.download:
            print(download(release, args.cache))
    except (KeyError, ValueError, OSError, TypeError, AttributeError) as exc:
        parser.error(str(exc) if isinstance(exc, (ValueError, OSError)) else "无法读取数据源清单")


if __name__ == "__main__":
    main()
