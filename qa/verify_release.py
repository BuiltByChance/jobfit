"""Build and exercise the committed JobFit release without replacing running JARs."""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
INPUTS = ("jobfit-backend", "jobfit-frontend", "jobfit-retrieval", "demo", "qa",
          "Build-JobFit.cmd", "Start-JobFit.cmd", "Start-JobFitTour.cmd", "README.md")
PORTS = (18081, 18083, 18766, 18085)


def require_free(port: int) -> None:
    with socket.socket() as probe:
        try:
            probe.bind(("127.0.0.1", port))
        except OSError as exc:
            raise RuntimeError(f"测试端口 {port} 不可用，请稍后重试。") from exc


def build_env() -> dict[str, str]:
    env = {k: v for k, v in os.environ.items()
           if not k.upper().startswith(("JOBFIT_", "SPRING_", "SERVER_", "VITE_"))
           and not k.upper().endswith(("_API_KEY", "_API_TOKEN"))}
    env.update(CI="true", JOBFIT_E2E_WEB="1", JOBFIT_PYTHON=sys.executable)
    if (ROOT / "work/store").is_dir():
        env.setdefault("PNPM_CONFIG_STORE_DIR", str(ROOT / "work/store"))
    return env


def export_commit(root: Path, folder: Path, ref: str = "HEAD") -> str:
    if ref != "HEAD" and not re.fullmatch(r"[0-9a-fA-F]{40}(?:[0-9a-fA-F]{24})?", ref):
        raise ValueError("请指定 HEAD 或完整的 Git 提交编号")
    revision = subprocess.check_output(
        ["git", "rev-parse", "--verify", ref + "^{commit}"], cwd=root, text=True
    ).strip()
    print(f"验证 Git 提交 {revision}。未提交的修改不会进入本轮验证。", flush=True)
    archive = folder / "release.zip"
    subprocess.run(["git", "archive", "--format=zip", "--output", str(archive),
                    revision, "--", *INPUTS], cwd=root, check=True)
    with ZipFile(archive) as bundle:
        bundle.extractall(folder)
    return revision


def verify(folder: Path) -> str:
    env = build_env()
    frontend = folder / "jobfit-frontend"
    backend = folder / "jobfit-backend"
    retrieval = folder / "jobfit-retrieval"
    pnpm = "pnpm.cmd" if os.name == "nt" else "pnpm"
    maven = "mvn.cmd" if os.name == "nt" else "mvn"

    def run(at: Path, program: str, *args: str) -> None:
        exe = shutil.which(program)
        if not exe:
            raise RuntimeError(f"未找到 {program}，请检查本机环境。")
        print(f"\n[{at.name}] {Path(program).name} {' '.join(args)}", flush=True)
        subprocess.run([exe, *args], cwd=at, env=env, check=True)

    run(folder, sys.executable, "-B", "-X", "utf8", "-m", "unittest", "discover", "-s", "qa", "-p", "test_review*.py")
    run(folder, sys.executable, "-B", "-X", "utf8", "qa/review_release.py")
    run(retrieval, sys.executable, "-B", "-X", "utf8", "-m", "unittest", "discover", "-s", "tests")
    # On Windows the dev server can lock native modules shared by pnpm hard links.
    # Use copies in this disposable build so cleanup never needs the live modules.
    imports = ["--package-import-method", "copy"] if os.name == "nt" else []
    run(frontend, pnpm, "install", "--frozen-lockfile", *imports)
    run(frontend, "node", "--test", "scripts/component-coverage.test.mjs")
    run(frontend, pnpm, "coverage:components")
    run(frontend, pnpm, "build")
    opts = []
    cache = ROOT / "work/m2"
    if cache.is_dir() and "-Dmaven.repo.local=" not in env.get("MAVEN_OPTS", ""):
        opts.append(f"-Dmaven.repo.local={cache}")
    run(backend, maven, "-B", "-ntp", "-Pweb", *opts, "clean", "package")
    jar = backend / "target/web/jobfit.jar"
    digest = hashlib.sha256(jar.read_bytes()).hexdigest()
    for suite in ("test:e2e", "test:lab", "test:review", "test:tour", "test:tour:idle"):
        run(frontend, pnpm, suite)
    return digest


def main() -> int:
    argparse.ArgumentParser(description="在临时目录构建并验证当前 Git 提交，保留正在运行的演示。").parse_args()
    started = time.monotonic()
    try:
        for port in PORTS:
            require_free(port)
        with tempfile.TemporaryDirectory(prefix="jobfit-check-") as temp:
            folder = Path(temp)
            revision = export_commit(ROOT, folder)
            digest = verify(folder)
    except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"验证未完成。{exc}", file=sys.stderr)
        return 1
    print(f"\n{revision[:12]} 通过本机验证，用时 {time.monotonic() - started:.0f} 秒。")
    print(f"Web JAR SHA-256  {digest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
