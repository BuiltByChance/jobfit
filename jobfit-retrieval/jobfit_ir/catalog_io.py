"""Content-addressed compact files shared across the staging containers."""

from __future__ import annotations

import re
from pathlib import Path

DIGEST = re.compile(r"[0-9a-f]{64}")


def references(path: Path) -> tuple[str, ...]:
    if path.is_symlink() or path.stat().st_size > 132:
        raise ValueError("批次指针格式错误")
    parts = tuple(path.read_text(encoding="ascii").split())
    if not 1 <= len(parts) <= 2 or not all(DIGEST.fullmatch(s) for s in parts):
        raise ValueError("批次指针格式错误")
    return parts


def board_path(root: Path, digest: str) -> Path:
    if not DIGEST.fullmatch(digest):
        raise ValueError("精简包摘要无效")
    path = root / "files" / f"{digest}.board.jsonl"
    if path.is_symlink() or not path.is_file():
        raise ValueError("精简包不存在或不是普通文件")
    return path
