"""The portable, line-delimited record used by the retrieval experiments."""

from __future__ import annotations

import json
import os
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterable, Iterator
from urllib.parse import urlsplit


@dataclass(frozen=True, slots=True)
class Job:
    id: str
    title: str
    company: str
    kind: str
    cities: tuple[str, ...]
    duties: str
    requirements: str = ""
    skills: tuple[str, ...] = ()
    family: str = ""
    degree: str = ""
    url: str = ""
    seen: str = ""
    deadline: str = ""
    text_seen: str = ""

    def __post_init__(self):
        if not self.id or not self.title or not self.company:
            raise ValueError("岗位 ID、标题和公司不能为空")
        if self.kind not in ("实习", "校招"):
            raise ValueError("仅支持实习和校招")
        for name in self.__slots__:
            val = getattr(self, name)
            if name in ("cities", "skills"):
                if not isinstance(val, (tuple, list)) or not all(isinstance(x, str) for x in val):
                    raise ValueError(f"{name} 必须是字符串列表")
                object.__setattr__(self, name, tuple(val))
            elif not isinstance(val, str):
                raise ValueError(f"{name} 必须是字符串")
        if self.url and not safe_link(self.url):
            raise ValueError("来源链接必须是有效的 HTTPS 地址")


def safe_link(url: str) -> bool:
    try:
        parsed = urlsplit(url)
        return bool(
            parsed.scheme == "https" and parsed.hostname and parsed.username is None
            and "\\" not in url and not any(c.isspace() or ord(c) < 32 for c in url)
        )
    except ValueError:
        return False


def load(path: Path) -> Iterator[Job]:
    with path.open(encoding="utf-8-sig") as lines:
        yield from records(lines, path.name)


def records(lines: Iterable[str | bytes], label: str) -> Iterator[Job]:
    known = set()
    for n, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            job = Job(**json.loads(line))
            if job.id in known:
                raise ValueError("重复 ID")
            known.add(job.id)
            yield job
        except (ValueError, TypeError) as exc:
            raise ValueError(f"{label} 第 {n} 行数据无效：{exc}") from exc
    if not known:
        raise ValueError("没有可用的岗位记录")


def save(path: Path, jobs: Iterable[Job]) -> None:
    if path.suffix.lower() != ".jsonl":
        raise ValueError("输出请指定 .jsonl 文件")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(
        dir=path.parent, mode="w", encoding="utf-8", delete=False, newline="\n"
    )
    try:
        with tmp:
            seen = set()
            for job in jobs:
                if job.id in seen:
                    raise ValueError("岗位 ID 重复")
                seen.add(job.id)
                tmp.write(json.dumps(asdict(job), ensure_ascii=False, separators=(",", ":")) + "\n")
            if not seen:
                raise ValueError("筛选后没有记录，请核对快照日期和筛选条件")
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)
