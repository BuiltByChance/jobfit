"""Launch ordinary JobFit and the private BM25F ranker in one foreground session."""

from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import sys

from jobfit_ir.ranker import local_ranker

BACKEND = Path(__file__).resolve().parents[1] / "jobfit-backend"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=("demo", "mysql"))
    args = parser.parse_args()
    jar = BACKEND / "target/web/jobfit.jar"
    if not jar.is_file():
        print("请先运行 Build-JobFit.cmd。", file=sys.stderr)
        return 1
    try:
        with local_ranker() as url:
            print("已启动本机 BM25F 排序服务，退出应用时一并关闭。", flush=True)
            return subprocess.run(["java", "-jar", str(jar), "--spring.profiles.active=" + args.profile,
                                   "--jobfit.ranker.url=" + url], cwd=BACKEND, check=False).returncode
    except KeyboardInterrupt:
        return 0
    except OSError:
        print("启动失败，请检查 Java 和本机监听权限。", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
