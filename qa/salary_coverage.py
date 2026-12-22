"""Run independent JUnit subsets and compare method coverage with the filter's control flow."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "jobfit-backend"
SOURCE = BACKEND / "src/main/java/com/jobfit/jobs/JobSearch.java"
TEST = BACKEND / "src/test/java/com/jobfit/jobs/SalaryUnitTest.java"
REPORT = BACKEND / "target/site/jacoco/jacoco.xml"
BYTECODE = BACKEND / "target/classes/com/jobfit/jobs/JobSearch.class"

# Inputs, in order: has a lower bound, has an upper bound, orders by salary.
SUITES = {
    "statements": ("100", "101", "110"),
    "decisions": ("100", "101", "110", "000"),
    "conditions": ("000", "001", "010", "100", "110"),
    "combinations": tuple(f"{n:03b}" for n in range(8)),
    "basis": ("100", "101", "110", "010", "001", "000"),
}
# Start, conditions A through E, three exits (month, error, original) and common end.
EDGES = frozenset("SA AD AB BD BC CD CR DM DE EX ER MZ XZ RZ".split())
COMPLEXITY = len(EDGES) - len(set("".join(EDGES))) + 2


def describe(line: str) -> dict:
    """Reconstruct Java short-circuit evaluation. None means skipped, never false."""
    tag, low, high, sort, unit, expected, actual = line.split("|")
    if tag != "JOBFIT_UNIT" or actual != expected:
        raise ValueError("缺少测试标记或预期与实际不一致")
    a, b, c = low != "null", high != "null", sort == "salary"
    label = "".join(str(int(v)) for v in (a, b, c))
    needs_price = a or b or c
    d = (unit == "null") if needs_price else None
    e = (unit not in ("DAY", "MONTH")) if d is False else None
    path = "SA" + ("" if a else "B" if b else "BC")
    if needs_price:
        path += "DM" if d else "DEX" if e else "DER"
    else:
        path += "R"
    result = "MONTH" if d else "400" if e else unit
    if actual != result:
        raise ValueError(f"u{label} 的返回值与控制流不一致")
    return {
        "case": label,
        "inputs": {"minSalary": None if not a else int(low),
                   "maxSalary": None if not b else int(high), "sort": sort,
                   "unit": None if unit == "null" else unit},
        "expected": expected, "actual": actual, "path": path + "Z",
        "conditions": [a, None if a else b, None if a or b else c, d, e],
        "decisions": [needs_price, d, e],
    }


def parse_cases(log: str, selected: tuple[str, ...]) -> list[dict]:
    rows = [describe(line.strip()) for line in log.splitlines() if line.startswith("JOBFIT_UNIT|")]
    by_case = {row["case"]: row for row in rows}
    if len(by_case) != len(rows) or set(by_case) != set(selected):
        raise ValueError("用例缺失、重复或与本组选择不符")
    return [by_case[key] for key in selected]


def outcomes(rows: list[dict], field: str) -> int:
    return len({(n, value) for row in rows for n, value in enumerate(row[field])
                if value is not None})


def analyze(rows: list[dict], *, basis: bool = False) -> dict:
    seen = set()
    additions = {}
    for row in rows:
        path = row["path"]
        edges = [a + b for a, b in zip(path, path[1:])]
        additions[row["case"]] = [edge for edge in edges if edge not in seen]
        seen.update(edges)
    if not seen <= EDGES:
        raise ValueError("用例包含控制流图外的边")
    if basis and (len(rows) != COMPLEXITY or seen != EDGES or not all(additions.values())):
        raise ValueError("基本路径数量、覆盖范围或独立性异常")
    return {
        "exits": len({row["path"][-2] for row in rows}),
        "decisions": outcomes(rows, "decisions"),
        "conditions": outcomes(rows, "conditions"),
        "input_combinations": len({row["case"] for row in rows}),
        "new_edges": additions,
    }


def read_method(report: Path, predicted: int) -> tuple[ET.Element, dict]:
    selector = (".//class[@name='com/jobfit/jobs/JobSearch']"
                "/method[@name='effectiveUnit'][@desc='()Ljava/lang/String;']")
    root = ET.parse(report).getroot()
    method = root if root.tag == "method" else root.find(selector)
    if (method is None or method.get("name") != "effectiveUnit"
            or method.get("desc") != "()Ljava/lang/String;"):
        raise ValueError("JaCoCo 报告缺少 JobSearch.effectiveUnit()")
    counts = {}
    for counter in method.findall("counter"):
        covered, missed = int(counter.attrib["covered"]), int(counter.attrib["missed"])
        counts[counter.attrib["type"]] = {"covered": covered, "total": covered + missed}
    if (counts["BRANCH"] != {"covered": predicted, "total": 10}
            or counts["COMPLEXITY"]["total"] != COMPLEXITY):
        raise ValueError("JaCoCo 分支或复杂度与控制流推导不一致，请检查方法和字节码是否变更")
    return method, counts


def run_suite(maven: str, name: str, output: Path, repo: Path | None) -> dict:
    selected = SUITES[name]
    tests = "+".join("u" + label for label in selected)
    command = [maven, "-B", "-ntp", "-Pcoverage", "-Djobfit.test.trace=true",
               "-Dtest=SalaryUnitTest#" + tests]
    if repo is not None:
        command.append("-Dmaven.repo.local=" + str(repo.resolve()))
    before = REPORT.stat().st_mtime_ns if REPORT.exists() else None
    proc = subprocess.run([*command, "test"], cwd=BACKEND, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, timeout=300)
    log = proc.stdout.decode("utf-8", errors="replace")
    if proc.returncode != 0:
        raise RuntimeError(f"Maven 执行失败\n{log[-2500:]}")
    if not REPORT.is_file() or REPORT.stat().st_mtime_ns == before:
        raise RuntimeError("缺少本次新生成的 JaCoCo 报告")
    rows = parse_cases(log, selected)
    model = analyze(rows, basis=name == "basis")
    method, counts = read_method(REPORT, model["conditions"])
    # Export only this method. A full build log may contain machine-specific settings.
    ET.ElementTree(method).write(output / f"{name}.xml", encoding="utf-8", xml_declaration=True)
    print(f"{name:14} {len(rows)} cases   "
          f"{counts['BRANCH']['covered']}/10 JVM branches   "
          f"{model['decisions']}/6 decision outcomes   {model['input_combinations']}/8 inputs",
          flush=True)
    return {"cases": rows, "model": model, "jacoco": counts,
            "job_search_sha256": hashlib.sha256(BYTECODE.read_bytes()).hexdigest()}


def main():
    parser = argparse.ArgumentParser(description="分别运行五组计薪单位测试并核对 JaCoCo 方法报告")
    parser.add_argument("--output", type=Path, help="全新的结果目录")
    parser.add_argument("--maven-repo", type=Path, help="可选的本地 Maven 依赖目录")
    args = parser.parse_args()
    mvn = shutil.which("mvn")
    if not mvn:
        parser.error("请安装 Maven 并加入 PATH")
    out = (args.output or ROOT / "work/qa" / datetime.now().strftime("salary-%Y%m%d-%H%M%S-%f")).resolve()
    out.mkdir(parents=True, exist_ok=False)
    print(f"结果目录 {out}", flush=True)
    data = {
        "started": datetime.now(timezone.utc).isoformat(),
        "sha256": {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in (SOURCE, TEST)},
        "method": "com.jobfit.jobs.JobSearch.effectiveUnit()",
        "edges": sorted(EDGES), "complexity": COMPLEXITY,
        "suites": {name: run_suite(mvn, name, out, args.maven_repo) for name in SUITES},
        "finished": datetime.now(timezone.utc).isoformat(),
    }
    if len({s["job_search_sha256"] for s in data["suites"].values()}) != 1:
        raise ValueError("五次测试期间 JobSearch 字节码发生变化，请重新测试")
    (out / "coverage.json").write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
