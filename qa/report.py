"""Build one offline review page from measured JobFit test results."""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from xml.etree import ElementTree as ET

import filters
import salary_coverage as coverage
from load import PLAN, summarize

TEMPLATE = Path(__file__).with_name("report.html")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def read_coverage(folder, class_digest):
    data = read_json(folder / "coverage.json")
    if set(data["edges"]) != coverage.EDGES or data["complexity"] != coverage.COMPLEXITY:
        raise ValueError("控制流图与本版测试不一致")
    for name, selected in coverage.SUITES.items():
        suite = data["suites"][name]
        if suite["job_search_sha256"] != class_digest:
            raise ValueError(f"{name} 测试的 JobSearch 字节码和打包版本不一致")
        rows = suite["cases"]
        if [row["case"] for row in rows] != list(selected):
            raise ValueError(f"{name} 缺少用例或顺序有误")
        for row in rows:
            values = [row["inputs"][key] for key in ("minSalary", "maxSalary", "sort", "unit")]
            trace = "|".join("null" if v is None else str(v)
                             for v in ["JOBFIT_UNIT", *values, row["expected"], row["actual"]])
            if coverage.describe(trace) != row:
                raise ValueError(f"{name} 的用例记录不一致")
        model = coverage.analyze(rows, basis=name == "basis")
        _, measured = coverage.read_method(folder / f"{name}.xml", model["conditions"])
        if suite["jacoco"] != measured or suite["model"] != model:
            raise ValueError(f"{name} 的汇总与用例或 XML 不一致")
    return data


def read_filters(folder):
    data = read_json(folder / "filters.json")
    if data["job"] != filters.JOB or data["failed"]:
        raise ValueError("请使用指定的示例岗位和通过验证的筛选结果")
    for row, (code, label, fields, outcome) in zip(data["cases"], filters.cases(), strict=True):
        expected = filters.expected_response(outcome)
        if row != {"id": code, "label": label, "params": filters.BASE | fields,
                   "expected": expected, "actual": expected, "passed": True}:
            raise ValueError(f"{code} 不符合本版筛选测试预期")
    return data["cases"]


def read_load(folder, run):
    meter = run["jmeter"]
    labels = [s.attrib["testname"] for s in ET.parse(PLAN).findall(".//HTTPSamplerProxy")]
    for trial in meter["trials"]:
        users = int(trial["users"])
        raw = folder / f"users-{users}/results.jtl"
        if summarize(raw, labels, users, trial["loops"]) != trial:
            raise ValueError("JMeter 汇总与原始请求记录不一致")
    return meter


def collect(white, first, second=None):
    run = read_json(first / "results.json")
    rows = read_filters(first)
    if (run["database"] != "temporary H2" or run["sample_jobs"] != 24
            or run["filters"]["passed"] != len(rows)
            or not re.fullmatch("[0-9a-f]{64}", run["jar_sha256"])):
        raise ValueError("请核对隔离环境与筛选测试记录")
    result = {"white": read_coverage(white, run["job_search_sha256"]), "rows": rows,
              "sha": run["jar_sha256"], "started": run["started"]}
    if second is not None:
        repeat = read_json(second / "results.json")
        if any(run[k] != repeat[k] for k in ("jar_sha256", "database", "sample_jobs")):
            raise ValueError("两轮性能测试需要相同的 JAR 和演示库设置")
        a, b = read_load(first, run), read_load(second, repeat)
        if (any(a[k] != b[k] for k in ("warmup_requests", "gap_ms", "ramp_s", "version"))
                or [(r["users"], r["loops"]) for r in a["trials"]] !=
                [(r["users"], r["loops"]) for r in reversed(b["trials"])]
                or [r["users"] for r in a["trials"]] != [1, 4, 8]):
            raise ValueError("需要参数相同且按 1、4、8 和 8、4、1 执行的两轮测试")
        result["load"] = [a, b]
    return result


def render(data):
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    payload = payload.replace("<", r"\u003c").replace(">", r"\u003e").replace("&", r"\u0026")
    return TEMPLATE.read_text(encoding="utf-8").replace("@@REPORT@@", payload)


def main():
    parser = argparse.ArgumentParser(description="合并计薪逻辑、接口与可选的两轮性能记录")
    parser.add_argument("--coverage", type=Path, required=True, help="salary_coverage.py 生成的目录")
    parser.add_argument("--run", type=Path, required=True, help="run.py 的 filters 或 all 测试目录")
    parser.add_argument("--repeat", type=Path, help="可选的 8、4、1 用户反向复测目录")
    parser.add_argument("--output", type=Path, required=True, help="新的 HTML 文件名")
    args = parser.parse_args()
    page = render(collect(args.coverage, args.run, args.repeat))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as dst:
        dst.write(page)
    print(args.output)


if __name__ == "__main__":
    main()
