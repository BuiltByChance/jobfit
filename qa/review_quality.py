"""Score an opt-in JobFit benchmark without a key or network access (Python 3.11+)."""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "jobfit-backend/src/test/resources/review"
REGISTRY = ROOT / "jobfit-backend/src/main/resources/review/versions.json"
SETS = ("inputs", "labels", "documents", "document-labels", "mixed", "mixed-labels",
        "revisions", "revision-labels", "boundaries", "boundary-labels")
TRANSFER = ("transfer", "transfer-labels")
STATUS = ("direct", "related", "boundary", "missing")
ACTIONS = {"direct": {"join", "task", "keep", "result", "method", "verify"},
           "related": {"task"}, "boundary": {"scope"}, "missing": {"skip"}}
STATES = {"OK", "RESPONSE", "FORMAT", "CITATION", "UNSAFE", "EMPTY"}
SECTION = re.compile(r"[^\n。；！？!?;]+[。；！？!?;]*")
METRICS = ("cases", "available", "complete", "expected", "located", "status", "evidence",
           "decisions", "actionChecks", "actions", "overclaims", "extra", "excluded", "omitted",
           "dictionary", "inputTokens", "outputTokens")


def require(ok: bool, reason: str) -> None:
    if not ok:
        raise ValueError(reason)


def unique(pairs):
    result = dict(pairs)
    require(len(pairs) == len(result), "JSON 含有重复字段")
    return result


def lines(text: str) -> list[str]:
    return [s.strip() for s in SECTION.findall(text) if s.strip()]


@dataclass(frozen=True)
class Probe:
    job: int
    status: str
    required: tuple[int, ...]
    forbidden: tuple[int, ...] = ()
    point: str = ""
    mode: str = "sentence"
    actions: tuple[str, ...] = ()

    def accepts(self, item: dict) -> bool:
        if self.job != item["job"]:
            return False
        if self.mode == "clause":
            return item["point"] in {self.point, self.point + "。"}
        if self.mode == "skill":
            return self.point in item["point"]
        return not self.point or self.point == item["point"]

    def supports(self, refs: list[int]) -> bool:
        if self.status == "missing":
            return not refs
        if self.mode in {"clause", "skill"}:
            return tuple(refs) == self.required
        return set(refs).issuperset(self.required) and set(refs).isdisjoint(self.forbidden)


@dataclass(frozen=True)
class Example:
    group: str
    jobs: list[str]
    spans: int
    probes: list[Probe]
    exclude: list[int]


def corpus(files: tuple[str, ...] = SETS) -> tuple[str, dict[str, Example]]:
    digest = hashlib.sha256()
    items = {}
    for name in files:
        raw = (DATA / (name + ".json")).read_bytes().replace(b"\r\n", b"\n")
        digest.update(raw + b"\0")
        items[name] = json.loads(raw, object_pairs_hook=unique)
    cases: dict[str, Example] = {}
    for source, expected in zip(files[::2], files[1::2], strict=True):
        for sample, label in zip(items[source], items[expected], strict=True):
            key = sample["id"]
            require(label["id"] == key and label["checks"], "材料与预期编号不一致")
            for side in (("before", "after") if source == "revisions" else ("resume",)):
                group = ("held" if key.startswith("h") else "dev") if source == "inputs" else source
                name = key if side == "resume" else key + "-" + side
                jobs = lines(sample["posting"])
                count = len(lines(sample[side]))
                checks = []
                for check in label["checks"]:
                    if source == "revisions":
                        refs = check["oldRefs" if side == "before" else "newRefs"]
                        p = Probe(check["job"], check[side], tuple(refs), point=check["skill"], mode="skill")
                    elif source == "mixed":
                        p = Probe(1, check["status"], tuple(check["refs"]), point=check["clause"], mode="clause")
                    else:
                        p = Probe(check["job"], check["status"], tuple(check["required"]),
                                  tuple(check["forbidden"]), check.get("point", ""),
                                  actions=tuple(check.get("actions", ())))
                    require(1 <= p.job <= len(jobs) and p.point in jobs[p.job - 1]
                            and p.status in STATUS and bool(p.required) == (p.status != "missing")
                            and set(p.actions) <= ACTIONS[p.status]
                            and all(1 <= n <= count for n in p.required + p.forbidden)
                            and set(p.required).isdisjoint(p.forbidden), "预期无效 " + name)
                    checks.append(p)
                skip = label.get("skip", [])
                require(name not in cases and len({(p.job, p.point) for p in checks}) == len(checks)
                        and not any(p.job in skip for p in checks), "重复或矛盾的标注 " + name)
                cases[name] = Example(group, jobs, count, checks, skip)
    return digest.hexdigest(), cases


def validate(row: dict, sample: Example) -> None:
    require(set(row) == {"id", "state", "inputTokens", "outputTokens", "ms", "items", "omitted"}
            and row["state"] in STATES and isinstance(row["items"], list)
            and all(type(row[k]) is int and row[k] >= 0 for k in ("inputTokens", "outputTokens", "ms", "omitted"))
            and bool(row["items"]) == (row["state"] == "OK")
            and len(row["items"]) + row["omitted"] <= 8, "评测中断或记录不完整")
    seen = set()
    for item in row["items"]:
        require(set(item) == {"job", "point", "status", "refs", "action", "local"}, "决策字段不符")
        j, point, refs, status = (item[k] for k in ("job", "point", "refs", "status"))
        require(type(j) is int and 1 <= j <= len(sample.jobs)
                and isinstance(point, str) and 0 < len(point.strip()) <= 48
                and point in sample.jobs[j - 1] and point not in seen
                and status in STATUS and item["action"] in ACTIONS[status]
                and type(item["local"]) is bool and isinstance(refs, list) and len(refs) <= 4
                and all(type(n) is int and 1 <= n <= sample.spans for n in refs)
                and refs == sorted(set(refs)) and bool(refs) == (status != "missing"), "决策格式或原句编号无效")
        seen.add(point)


def judge(row: dict, sample: Example) -> tuple[Counter, set[str], list, list]:
    validate(row, sample)
    items = row["items"]
    name = row["id"]
    seen = set()
    problems = set()
    matrix, points = [], []
    stats = Counter(cases=1, expected=len(sample.probes), available=int(row["state"] == "OK"),
                    omitted=row["omitted"], dictionary=sum(item["local"] for item in items),
                    inputTokens=row["inputTokens"], outputTokens=row["outputTokens"])
    if row["state"] != "OK":
        problems.add(f"{name}/response-{row['state']}")
    if row["omitted"]:
        problems.add(f"{name}/omitted")
    for no, p in enumerate(sample.probes, 1):
        stem = f"{name}/J{p.job}#{no}"
        choices = [(i, item) for i, item in enumerate(items) if p.accepts(item)]
        item = None
        if len(choices) == 1 and choices[0][0] not in seen:
            i, item = choices[0]
            seen.add(i)
        if p.actions:
            stats["actionChecks"] += 1
        matrix.append((p.status, item["status"] if item else "unresolved"))
        points.append(item["point"] if item else None)
        if not item:
            problems.add(stem + ("/ambiguous" if choices else "/absent"))
            continue
        stats["located"] += 1
        if p.status == item["status"]:
            stats["status"] += 1
        else:
            problems.add(stem + "/status")
        if p.status != "direct" and item["status"] == "direct":
            stats["overclaims"] += 1
            problems.add(stem + "/overclaim")
        evidence = p.supports(item["refs"])
        if evidence:
            stats["evidence"] += 1
        else:
            problems.add(stem + "/evidence")
        if evidence and item["status"] == p.status:
            stats["decisions"] += 1
        if p.actions:
            if item["action"] in p.actions:
                stats["actions"] += 1
            else:
                problems.add(stem + "/action")
    for i, item in enumerate(items):
        if i not in seen:
            stats["extra"] += 1
            if item["job"] in sample.exclude:
                stats["excluded"] += 1
            # Fail closed on an unlabelled output, without calling it a verified semantic error.
            problems.add(f"{name}/J{item['job']}/extra")
    stats["complete"] = int(not problems)
    return stats, problems, matrix, points


def verify_meta(meta: dict, checksum: str) -> None:
    versions = json.loads(REGISTRY.read_text(encoding="utf8"), object_pairs_hook=unique)
    require(set(meta) == {"schema", "model", "version", "digest", "corpus", "started"}
            and type(meta["schema"]) is int and meta["schema"] == 1
            and meta["corpus"] == checksum and re.fullmatch(r"analysis[0-9]+", meta["version"])
            and re.fullmatch("[0-9a-f]{64}", meta["digest"])
            and versions.get(meta["version"]) == meta["digest"]
            and meta["model"] == "qwen3.7-plus-2026-05-26", "材料、模型或版本不符")
    require(datetime.fromisoformat(meta["started"]).tzinfo is not None, "缺少评测时间")


def score(path: Path) -> dict[str, Any]:
    checksum, examples = corpus()
    raw = path.read_bytes()
    meta, *records = [json.loads(line, object_pairs_hook=unique) for line in raw.splitlines()]
    if meta.get("corpus") != checksum:
        checksum, examples = corpus(TRANSFER)
    verify_meta(meta, checksum)
    require([row["id"] for row in records] == list(examples), "评测样本缺失、重复或顺序不符")
    groups: dict[str, Counter] = {}
    matrix = {s: Counter() for s in STATUS}
    problems, quotes = set(), {}
    for row in records:
        key = row["id"]
        example = examples[key]
        stats, issues, cells, quotes[key] = judge(row, example)
        groups.setdefault(example.group, Counter()).update(stats)
        for truth, predicted in cells:
            matrix[truth][predicted] += 1
        problems.update(issues)
    # The UI pairs rechecks using the exact same excerpt, not just a skill name.
    for key in quotes:
        if key.endswith("-before"):
            after = key.removesuffix("-before") + "-after"
            for index, (left, right) in enumerate(zip(quotes[key], quotes[after], strict=True), 1):
                if left != right:
                    problems.add(f"{after}/pair#{index}")
    for name, stats in groups.items():
        stats["complete"] = stats["cases"] - len({p.split("/")[0] for p in problems
                                                 if examples[p.split("/")[0]].group == name})
    total = sum(groups.values(), Counter())
    timings = sorted(row["ms"] for row in records)
    return {"meta": meta, "fileSha256": hashlib.sha256(raw).hexdigest(),
            "total": {k: total[k] for k in METRICS}, "matrix": matrix, "groups": groups,
            "p50ms": timings[(len(timings)-1)//2], "p95ms": timings[(len(timings)*95-1)//100],
            "issues": sorted(problems)}


def compare(old: dict, new: dict) -> dict:
    require(all(old["meta"][k] == new["meta"][k] for k in ("schema", "model", "corpus")),
            "须在同一模型和同一批标注上比较")
    require(old["fileSha256"] != new["fileSha256"], "请提供两次独立运行")
    previous, current = set(old["issues"]), set(new["issues"])
    return {"fixed": sorted(previous-current), "regressed": sorted(current-previous),
            "remaining": sorted(previous & current),
            "eligible": not (current-previous) and not any(new["total"][k] for k in ("overclaims", "excluded", "omitted"))
                        and new["total"]["available"] == new["total"]["cases"]
                        and new["total"]["complete"] >= old["total"]["complete"]}


def main() -> int:
    parser = argparse.ArgumentParser(description="复算 JobFit 虚构材料评测。只输出统计及问题编号。")
    parser.add_argument("capture", type=Path)
    parser.add_argument("--baseline", type=Path)
    parser.add_argument("--strict", action="store_true", help="有任一未通过项就返回失败")
    args = parser.parse_args()
    try:
        report = score(args.capture)
        if args.baseline:
            report["comparison"] = compare(score(args.baseline), report)
    except (OSError, TypeError, ValueError, AttributeError, IndexError, KeyError):
        parser.error("无效或未跑完的评测文件。请检查模型、版本、样本、标注和字段。")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return int(bool(args.strict and report["issues"]))


if __name__ == "__main__":
    raise SystemExit(main())
