"""Summarize bounded, local-only Apache JMeter search trials."""

import csv
import json
import math
import re
import shutil
import statistics
import subprocess
from pathlib import Path
from urllib.request import ProxyHandler, build_opener
from xml.etree.ElementTree import parse
from zipfile import ZipFile

PLAN = Path(__file__).with_name("search.jmx").resolve()


def measurements(rows):
    if not rows:
        raise ValueError("结果文件为空")
    times = sorted(int(row["elapsed"]) for row in rows)
    start = min(int(row["timeStamp"]) for row in rows)
    end = max(int(row["timeStamp"]) + int(row["elapsed"]) for row in rows)
    seconds = (end - start) / 1000
    errors = sum(row["success"].lower() != "true" or row["responseCode"] != "200" for row in rows)
    return {
        "requests": len(rows), "errors": errors,
        "error_rate": round(errors / len(rows), 6),
        "mean_ms": round(statistics.mean(times), 3),
        "median_ms": statistics.median(times),
        "p95_ms": times[math.ceil(len(times) * .95) - 1],
        "p99_ms": times[math.ceil(len(times) * .99) - 1],
        "max_ms": times[-1],
        "duration_s": round(seconds, 3),
        "requests_per_second": round(len(rows) / seconds, 2) if seconds > 0 else None,
    }


def summarize(path, labels, users, loops):
    with path.open(encoding="utf-8-sig", newline="") as results:
        rows = list(csv.DictReader(results))
    summary = {}
    if len(rows) != len(labels) * users * loops:
        raise RuntimeError("JMeter 记录数不完整")
    for label in labels:
        batch = [row for row in rows if row["label"] == label]
        if len(batch) != users * loops:
            raise RuntimeError(f"缺少场景的记录 {label}")
        summary[label] = measurements(batch)
    return {"users": users, "loops": loops, "all": measurements(rows), "scenarios": summary}


def run_trials(url, out: Path, home: Path, users: list[int], loops: int):
    runner = home.resolve() / "bin/ApacheJMeter.jar"
    if not runner.is_file():
        raise FileNotFoundError("请通过 --jmeter-home 指向已解压的 Apache JMeter 目录")
    plan = parse(PLAN)
    samplers = plan.findall(".//HTTPSamplerProxy")
    labels = [s.attrib["testname"] for s in samplers]
    paths = [s.findtext("stringProp[@name='HTTPSampler.path']") for s in samplers]
    opener = build_opener(ProxyHandler({}))
    for _ in range(5):
        for path in paths:
            with opener.open(url + path, timeout=5) as response:
                if not isinstance(json.load(response).get("items"), list):
                    raise RuntimeError("预热请求响应不符合预期")

    trials = []
    for group in users:
        work = out / f"users-{group}"
        work.mkdir()
        csv_file = work / "results.jtl"
        with (work / "cli.log").open("wb") as log:
            proc = subprocess.run([
                shutil.which("java"), "-Xms128m", "-Xmx512m", "-jar", str(runner), "-n",
                "-t", str(PLAN), "-l", str(csv_file), "-j", str(work / "jmeter.log"),
                "-e", "-o", str(work / "dashboard"), "-Jjmeter.save.saveservice.output_format=csv",
                "-Jjmeter.save.saveservice.print_field_names=true",
                "-Jjmeter.save.saveservice.timestamp_format=ms", "-Jsampleresult.timestamp.start=true",
                f"-Jjobfit.port={url.rsplit(':', 1)[-1]}", f"-Jjobfit.users={group}",
                f"-Jjobfit.loops={loops}",
            ], cwd=work, stdout=log, stderr=subprocess.STDOUT, timeout=240)
        if proc.returncode:
            raise RuntimeError(f"JMeter 运行失败，请检查 {work / 'cli.log'}")
        result = summarize(csv_file, labels, group, loops)
        (work / "metrics.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(f'{group} 用户  {result["all"]}', flush=True)
        if result["all"]["errors"] or not (work / "dashboard/index.html").is_file():
            raise RuntimeError(f"存在失败的请求或缺少仪表板，请检查 {work}")
        trials.append(result)
    with ZipFile(runner) as archive:
        manifest = archive.read("META-INF/MANIFEST.MF").decode("utf-8")
        version = re.search(r"Implementation-Version: (\S+)", manifest)
    return {"version": version.group(1) if version else "unknown", "trials": trials,
            "warmup_requests": len(paths)*5, "gap_ms": 50, "ramp_s": 2}
