"""Run a local, isolated JobFit Web demo and its index in one foreground session."""

from __future__ import annotations

import argparse
import os
import socket
import sqlite3
import subprocess
import sys
import threading
from dataclasses import replace
from pathlib import Path

from jobfit_ir.batches import Catalog
from jobfit_ir.board import local_board
from jobfit_ir.corpus import Job, load
from jobfit_ir.ranker import local_ranker
from jobfit_ir.search import Index
from jobfit_ir.server import LabServer, PREVIEW_INDEX, PREVIEW_WEB, REPLAY_INDEX, REPLAY_WEB


MODULE_DIR = Path(__file__).resolve().parent
ROOT = MODULE_DIR.parent
BACKEND = ROOT / "jobfit-backend"
EXAMPLES = MODULE_DIR / "examples/jobs.jsonl"
SNAPSHOT = ROOT / "data/private/tech.jsonl"


def preview_jobs(demo: bool) -> tuple[list[Job], bool]:
    """Only an explicit demo or an absent private snapshot selects fictitious jobs."""
    if not demo and SNAPSHOT.is_file():
        return list(load(SNAPSHOT)), False
    jobs = list(load(EXAMPLES))
    template = next(j for j in jobs if j.id == "example-24")
    # Keep the canonical example corpus and all assessment pools unchanged.
    for city, kind in (("深圳", "实习"), ("杭州", "校招"), ("成都", "校招")):
        # Two openings may share the same body but differ in the title's attendance terms.
        title = template.title + ("（2028届，实习 3 个月，每周到岗 4 天）" if kind == "实习" else "")
        jobs.append(replace(template, id=f"preview-{len(jobs)}", title=title,
                            cities=(city,), kind=kind))
    return jobs, True


def java_command(temporary: bool, *, replay: bool = False) -> list[str]:
    if replay and not temporary:
        raise ValueError("自动回放仅允许内存库。")
    web = REPLAY_WEB if replay else PREVIEW_WEB
    cookie = "JOBFIT_LAB_TEST_SESSION" if replay else "JOBFIT_LAB_SESSION"
    database = "mem:jobfit_lab" if temporary else "file:./.jobfit/lab-preview"
    # Pool rotation can close every connection while the Java process is still running.
    lifetime = ";DB_CLOSE_DELAY=-1" if temporary else ""
    return [
        "java", "-jar", "target/web/jobfit.jar",
        "--spring.config.location=classpath:/", "--spring.profiles.active=demo",
        "--server.address=127.0.0.1", f"--server.port={web}",
        f"--server.servlet.session.cookie.name={cookie}",
        "--server.servlet.session.cookie.secure=false",
        f"--spring.datasource.url=jdbc:h2:{database};MODE=MySQL;DATABASE_TO_LOWER=TRUE;"
        f"DEFAULT_NULL_ORDERING=HIGH{lifetime}",
        "--spring.datasource.username=sa", "--spring.datasource.password=",
    ]


def preview_env() -> dict[str, str]:
    # Do not inherit the working profile, database, imports or administrator bootstrap.
    return {k: v for k, v in os.environ.items()
            if not k.upper().startswith(("JOBFIT_", "SPRING_", "SERVER_"))}


def start(jobs: list[Job] | Catalog, sample: bool, *, temporary: bool = False, replay: bool = False) -> int:
    web, port = (REPLAY_WEB, REPLAY_INDEX) if replay else (PREVIEW_WEB, PREVIEW_INDEX)
    # Never persist training data into a database reused by the real board.
    temporary = temporary or sample
    command = java_command(temporary, replay=replay)
    if sample:
        command.append("--jobfit.fixtures=true")
    if not (BACKEND / "target/web/jobfit.jar").is_file():
        raise ValueError("找不到打包后的程序。请在项目根目录运行 Build-JobFit.cmd。")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", web))
    print("正在建立独立的本机索引…", flush=True)
    index = jobs if isinstance(jobs, Catalog) else Index(jobs)
    catalog = jobs if isinstance(jobs, Catalog) and not sample else None
    with (local_board(catalog) as board, LabServer(port, index, sample) as server,
          local_ranker(board) as rank_url):
        if board:
            command.append("--jobfit.board.file=" + str(board))
        command.append("--jobfit.ranker.url=" + rank_url)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            label = "虚构示例" if sample else "本机快照"
            print(f"已载入 {server.describe()['total']:,} 条{label}。", flush=True)
            print("本次运行结束后清空演示库。" if temporary else
                  "仅使用独立的本机演示库 .jobfit/lab-preview。", flush=True)
            print(f"看到 Started JobFitApplication 后打开 http://127.0.0.1:{web}/#/lab", flush=True)
            print("按 Ctrl+C 退出预览。", flush=True)
            # Java stays attached to this terminal. No services are installed.
            return subprocess.run(command, cwd=BACKEND, env=preview_env(), check=False).returncode
        finally:
            server.shutdown()
            thread.join()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--demo", action="store_true", help="仅加载带多城市样例的虚构岗位")
    parser.add_argument("--memory", action="store_true", help="使用一次性的 H2 演示库")
    parser.add_argument("--replay", action="store_true", help="在测试端口用虚构岗位和内存库自动回放")
    args = parser.parse_args()
    try:
        if not args.demo and not args.replay and Catalog().active()[1]:
            return start(Catalog(), False, temporary=args.memory)
        return start(*preview_jobs(args.demo or args.replay),
                     temporary=args.memory or args.replay, replay=args.replay)
    except KeyboardInterrupt:
        return 0
    except (ValueError, OSError, sqlite3.Error, subprocess.TimeoutExpired) as exc:
        print(f"无法启动独立预览。{exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
