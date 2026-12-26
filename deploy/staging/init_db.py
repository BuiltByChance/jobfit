"""One-time staging database provisioning. Do not use this script to rotate credentials."""

import argparse
import os
from pathlib import Path
import re
import secrets
import subprocess

FILES = ("root_password", "app_password")


def docker(*args: str) -> str:
    return subprocess.check_output(["docker", *args], text=True).strip()


def provision(project: str, folder: Path):
    if not re.fullmatch(r"jobfit-(?:staging|(?:qa|refresh)-[a-z0-9-]+)", project):
        raise ValueError("只允许创建 JobFit 测试库")
    if not folder.is_absolute() or folder.is_symlink():
        raise ValueError("请指定专用的绝对路径")
    name = f"{project}_accounts"
    exists = name in docker("volume", "ls", "-q").splitlines()
    if exists or folder.exists():
        if (not exists or not folder.is_dir()
                or os.name == "posix" and folder.stat().st_mode & 0o077
                or any((folder / f).is_symlink() or not (folder / f).is_file()
                       or not re.fullmatch(rb"[a-f0-9]{64}", (folder / f).read_bytes()) for f in FILES)
                or docker("volume", "inspect", "-f", '{{index .Labels "jobfit.accounts"}}', name) != project):
            raise ValueError("数据卷与密钥不完整或归属不符。请先核查备份，禁止重新初始化")
        print("保留已有测试库和密钥", name)
        return

    # The host directory is private. Each container receives a read-only bind
    # of its own file, readable by the different non-root container users.
    folder.mkdir(mode=0o700, parents=True)
    for filename in FILES:
        path = folder / filename
        with path.open("xb") as output:
            output.write(secrets.token_hex(32).encode("ascii"))
        if os.name == "posix":
            path.chmod(0o444)
    docker("volume", "create", "--label", f"jobfit.accounts={project}", name)
    print("已创建独立测试库数据卷", name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="首次部署时创建独立测试库和随机密钥")
    parser.add_argument("--project", default="jobfit-staging")
    parser.add_argument("--secrets", type=Path, required=True)
    args = parser.parse_args()
    provision(args.project, args.secrets)
