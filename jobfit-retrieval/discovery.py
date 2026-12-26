"""Launch ordinary JobFit and the private BM25F ranker in one foreground session."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import sqlite3
import subprocess
import sys

from jobfit_ir.batches import Catalog
from jobfit_ir.board import local_board
from jobfit_ir.ranker import local_ranker

BACKEND = Path(__file__).resolve().parents[1] / "jobfit-backend"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=("demo", "mysql"))
    parser.add_argument("--active", action="store_true", help="载入本机已确认启用的岗位批次")
    args = parser.parse_args()
    jar = BACKEND / "target/web/jobfit.jar"
    if not jar.is_file():
        print("请先运行 Build-JobFit.cmd。", file=sys.stderr)
        return 1
    try:
        configured = os.environ.get("JOBFIT_BOARD_FILE", "")
        fixtures = os.environ.get("JOBFIT_FIXTURES", "").lower() == "true"
        catalog = Catalog() if args.active and not fixtures else None
        with local_board(catalog, configured) as board, local_ranker(board) as url:
            print("已启动本机 BM25F 排序服务，退出应用时一并关闭。", flush=True)
            command = ["java", "-jar", str(jar), "--spring.profiles.active=" + args.profile]
            if board:
                command.append("--jobfit.board.file=" + str(board))
                if not configured:
                    command.append("--server.address=127.0.0.1")
            command.append("--jobfit.ranker.url=" + url)
            return subprocess.run(command, cwd=BACKEND, check=False).returncode
    except KeyboardInterrupt:
        return 0
    except (OSError, ValueError, sqlite3.Error, subprocess.TimeoutExpired):
        print("启动失败，请检查 Java、Node.js 24、本机监听权限和岗位批次。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
