"""Build staging assets from Git and check the Spring Boot JAR before a switch."""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZipFile

from .verify import build_inventory, check


def manifest(files: dict[str, bytes]) -> str:
    """The same paths and bytes must match, including lazy chunks and PDF assets."""
    check("index.html" in files and "jobfit.svg" in files, "缺少测试站首页或图标")
    digest = hashlib.sha256()
    for name, value in sorted(files.items()):
        check(not any(c in name for c in "\r\n\\"), "静态文件路径格式错误")
        digest.update(f"{name} {value.hex()}\n".encode())
    return digest.hexdigest()


def describe(files: dict[str, bytes]) -> str:
    signature = manifest(files)
    print(f"前端文件数 {len(files)}")
    print(f"首页 SHA-256  {files['index.html'].hex()}")
    print(f"清单 SHA-256  {signature}")
    return signature


def build(commit: str, output: Path, *, live=False) -> None:
    # Only a build needs the local repository, Git, Node and pnpm. JAR verification
    # can run on the deployment host without installing any of these.
    from qa.verify_release import ROOT, build_env, export_commit

    check(not output.exists() and not output.is_symlink(), "请指定尚不存在的输出目录")
    pnpm = shutil.which("pnpm.cmd" if os.name == "nt" else "pnpm")
    check(pnpm, "请先安装 pnpm")
    with TemporaryDirectory(prefix="jobfit-staging-") as temp:
        folder = Path(temp)
        export_commit(ROOT, folder, commit)
        frontend = folder / "jobfit-frontend"
        env = build_env()
        imports = ["--package-import-method", "copy"] if os.name == "nt" else []
        for args in (
            ["install", "--frozen-lockfile", *imports],
            ["exec", "vue-tsc", "--noEmit"],
            ["exec", "vite", "build", "--base=/" if live else "--base=/staging/"],
        ):
            subprocess.run([pnpm, *args], cwd=frontend, env=env, check=True)
        dist = frontend / "dist"
        files = build_inventory(dist, live=live)
        shutil.copytree(dist, output)
        check(build_inventory(output, live=live) == files, "输出目录与本次构建不一致")
    describe(files)
    print(f"核对目录  {output}")


def check_jar(jar: Path, expected: str) -> None:
    check(re.fullmatch(r"[0-9a-fA-F]{64}", expected), "请提供构建输出的完整清单 SHA-256")
    prefix = "BOOT-INF/classes/static/"
    files = {}
    with ZipFile(jar) as bundle:
        for item in bundle.infolist():
            if item.is_dir() or not item.filename.startswith(prefix):
                continue
            name = item.filename[len(prefix):]
            check(name not in files, "JAR 包含重复静态路径")
            with bundle.open(item) as stream:
                files[name] = hashlib.file_digest(stream, "sha256").digest()
    check(describe(files) == expected.lower(), "JAR 静态资源与指定构建不一致，请保留当前服务并检查版本")
    print("通过  JAR 内全部前端路径与文件内容符合构建清单")


def main() -> int:
    parser = argparse.ArgumentParser(description="构建测试站前端，或在本机核对 JAR 内的静态文件。")
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("build", help="从 Git 提交构建 /staging/，需准备 pnpm 依赖")
    prepare.add_argument("commit", help="完整 Git 提交编号或 HEAD")
    prepare.add_argument("output", type=Path, help="新的前端输出目录")
    prepare.add_argument("--live", action="store_true", help="改用正式站根目录构建")
    verify = commands.add_parser("check-jar", help="按构建清单核对候选 JAR")
    verify.add_argument("jar", type=Path)
    verify.add_argument("manifest", help="build 输出的清单 SHA-256")
    args = parser.parse_args()
    try:
        if args.command == "build":
            build(args.commit, args.output, live=args.live)
        else:
            check_jar(args.jar, args.manifest)
    except (OSError, RuntimeError, ValueError, subprocess.CalledProcessError, BadZipFile) as exc:
        print(f"未通过。{exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
