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
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

from .prepare import BEIJING, verified_asset

PRIVATE = Path(__file__).resolve().parents[2] / "data/private"
DEFAULT_HOME = PRIVATE / "job-catalog"
REPO = "lijiaqi-AI-Product-Manager/job_radar"
TAG = "data-latest"
RELEASE = f"https://api.github.com/repos/{REPO}/releases/tags/{TAG}"
BASE = f"https://github.com/{REPO}/releases/download/{TAG}/"
HOSTS = {"github.com", "api.github.com", "release-assets.githubusercontent.com",
         "objects.githubusercontent.com"}
MANIFEST = re.compile(r"manifest-([0-9a-f]{20})-([0-9a-f]{20})\.json")
MAX_MANIFEST = 128 * 1024
MAX_ASSET = 512 * 1024**2


@dataclass(frozen=True)
class Release:
    name: str
    published: datetime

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
    return max(choices, key=lambda r: (r.published, r.name))


class ReleaseRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        addr = urlsplit(newurl)
        if addr.scheme != "https" or addr.netloc not in HOSTS:
            raise ValueError("下载跳转地址不受支持")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url: str, dest, limit: int):
    """Bound reads and retry transient failures. Never log signed redirect URLs."""
    opener = urllib.request.build_opener(ReleaseRedirect)
    request = urllib.request.Request(url, headers={"User-Agent": "JobFit-local-catalog/1"})
    for attempt in range(3):
        dest.seek(0)
        dest.truncate(0)
        try:
            with closing(opener.open(request, timeout=60)) as response:
                if response.status != 200:
                    raise ValueError("下载状态异常")
                length = response.headers.get("Content-Length")
                if length and not 0 <= int(length) <= limit:
                    raise ValueError("下载文件超过大小限制")
                while block := response.read(512 * 1024):
                    if dest.tell() + len(block) > limit:
                        raise ValueError("下载文件超过大小限制")
                    dest.write(block)
                if length and dest.tell() != int(length):
                    raise http.client.IncompleteRead(b"")
                return
        except urllib.error.HTTPError as exc:
            exc.close()
            if exc.code < 500 or attempt == 2:
                raise ValueError(f"数据源返回 HTTP {exc.code}，可稍后重试或改用本地清单") from None
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise ValueError("下载中断，请检查网络或改用本地清单") from None
        time.sleep(1 + attempt)


def latest() -> Release:
    with tempfile.TemporaryFile() as dest:
        fetch(RELEASE, dest, 8 * 1024**2)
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
                fetch(BASE + release.name, output, MAX_MANIFEST)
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
                fetch(BASE + item["asset"], output, item["size"])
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
