"""Exercise a new, isolated JobFit demo JAR. Never target an existing service."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import ProxyHandler, build_opener
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_JAR = ROOT / "jobfit-backend/target/web/jobfit.jar"
HTTP = build_opener(ProxyHandler({}))


def base_url(port):
    return f"http://127.0.0.1:{port}"


def sample_data(port):
    with HTTP.open(base_url(port) + "/api/jobs?source=sample&size=24", timeout=3) as response:
        payload = json.load(response)
    if (payload["total"] != 24 or len(payload["items"]) != 24
            or not all(i["job"]["sample"] and not i["job"]["sourceUrl"] for i in payload["items"])):
        raise RuntimeError("预期 24 个虚构岗位，已停止测试")
    with HTTP.open(base_url(port) + "/api/jobs/options", timeout=3) as response:
        if json.load(response)["publicCount"] != 0:
            raise RuntimeError("测试环境中不应出现来源岗位")


@contextmanager
def isolated_app(jar: Path, output: Path):
    if not jar.is_file():
        raise FileNotFoundError("请先在项目根目录运行 Build-JobFit.cmd")
    java = shutil.which("java")
    if not java:
        raise RuntimeError("需要可用的 Java 21 或更高版本")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = {k: v for k, v in os.environ.items()
           if not k.upper().startswith(("JOBFIT_", "SPRING_"))}
    with tempfile.TemporaryDirectory(prefix="jobfit-qa-") as home, (output / "app.log").open("wb") as log:
        proc = subprocess.Popen([
            java, "-jar", str(jar.resolve()), "--spring.profiles.active=demo",
            "--jobfit.fixtures=true",
            "--server.address=127.0.0.1", f"--server.port={port}",
            "--spring.config.location=classpath:/", "--spring.main.banner-mode=off",
        ], cwd=home, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 60
            while proc.poll() is None and time.monotonic() < deadline:
                if b"Started JobFitApplication" in (output / "app.log").read_bytes():
                    sample_data(port)
                    print(f"临时 H2 演示库已就绪，端口 {port}，24 个示例岗位。", flush=True)
                    yield port
                    return
                time.sleep(0.25)
            raise RuntimeError(f"启动失败，请检查 {output / 'app.log'}")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def main():
    parser = argparse.ArgumentParser(description="用临时演示库验证 JobFit")
    parser.add_argument("--jar", type=Path, default=DEFAULT_JAR)
    parser.add_argument("--driver", type=Path, help="已有的 msedgedriver 路径，缺省用 Selenium Manager")
    parser.add_argument("--suite", choices=["browser", "filters", "load", "all"], default="browser")
    parser.add_argument("--jmeter-home", type=Path, help="Apache JMeter 目录")
    parser.add_argument("--users", type=int, nargs="+", default=[1,4,8])
    parser.add_argument("--loops", type=int, default=25)
    parser.add_argument("--output", type=Path, help="全新的结果目录，默认在 work/qa 下")
    args = parser.parse_args()
    if args.suite in ("load", "all"):
        if not args.jmeter_home:
            parser.error("性能测试需要指定 --jmeter-home")
        if (len(set(args.users)) != len(args.users) or not all(1 <= n <= 8 for n in args.users)
                or not 1 <= args.loops <= 100):
            parser.error("使用不重复的 1–8 个用户及 1–100 轮循环")
    out = (args.output or ROOT / "work/qa" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")).resolve()
    out.mkdir(exist_ok=False, parents=True)
    print(f"结果目录 {out}", flush=True)
    with isolated_app(args.jar, out) as port:
        with args.jar.open("rb") as jar:
            digest = hashlib.file_digest(jar, "sha256").hexdigest()
        run = {"jar_sha256": digest, "started": datetime.now(timezone.utc).isoformat(),
               "database": "temporary H2", "sample_jobs": 24}
        if args.suite in ("filters", "all"):
            from filters import exercise_filters
            with ZipFile(args.jar) as archive:
                bytecode = archive.read("BOOT-INF/classes/com/jobfit/jobs/JobSearch.class")
                run["job_search_sha256"] = hashlib.sha256(bytecode).hexdigest()
            checks = exercise_filters(port)
            (out / "filters.json").write_text(json.dumps(checks, ensure_ascii=False, indent=2) + "\n",
                                               encoding="utf-8")
            total = len(checks["cases"])
            print(f"岗位筛选接口通过 {total - len(checks['failed'])}/{total} 项。", flush=True)
            if checks["failed"]:
                raise RuntimeError(f"岗位筛选用例失败 {checks['failed']}，详见 filters.json")
            run["filters"] = {"passed": total, "details": "filters.json"}
        if args.suite in ("browser", "all"):
            from browser import exercise
            run["selenium"] = exercise(base_url(port), out, args.driver)
        if args.suite in ("load", "all"):
            from load import run_trials
            run["jmeter"] = run_trials(
                base_url(port), out, args.jmeter_home, args.users, args.loops
            )
        run["finished"] = datetime.now(timezone.utc).isoformat()
        (out / "results.json").write_text(json.dumps(run, ensure_ascii=False, indent=2) + "\n",
                                           encoding="utf-8")


if __name__ == "__main__":
    main()
