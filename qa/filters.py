"""Read-only black-box checks against the isolated 24-job demo database."""

from __future__ import annotations

import json
from contextlib import closing
from http.client import HTTPConnection
from itertools import product
from urllib.parse import urlencode

BASE = {"source": "sample", "q": "云帆 Java"}
JOB = {"id": 24, "title": "Java 后端开发工程师", "company": "云帆科技", "city": "广州",
       "jobType": "校招", "salaryUnit": "MONTH", "salaryMin": 12000, "salaryMax": 18000}
FORMAT = "薪资请输入 0 到 200000 之间的整数"
PRICED = "薪资区间和排序需要明确日薪或月薪"


def cases():
    # 0 or 1 is the expected count. A text value is the expected HTTP 400 message.
    yield from [
        ("E01", "不限制计薪单位", {}, 1),
        ("E02", "按薪资排序时默认月薪", {"sort": "salary"}, 1),
        ("E03", "仅看日薪", {"unit": "DAY"}, 0),
        ("E04", "仅看面议", {"unit": "NEGOTIABLE"}, 0),
        ("E05", "仅看未披露", {"unit": "UNKNOWN"}, 0),
        ("E06", "面议与数值冲突", {"unit": "NEGOTIABLE", "minSalary": 1}, PRICED),
        ("E07", "未披露与薪资排序冲突", {"unit": "UNKNOWN", "sort": "salary"}, PRICED),
        ("E08", "不支持的计薪单位", {"unit": "HOUR"}, "计薪单位请选择月薪、日薪、面议或未披露"),
        ("E09", "最低薪资大于最高薪资", {"minSalary": 15001, "maxSalary": 15000},
         "薪资区间有误，请调整筛选条件"),
        ("E10", "非数字", {"maxSalary": "一万"}, FORMAT),
        ("E11", "小数", {"minSalary": "1.5"}, FORMAT),
        ("E12", "超出整数范围", {"minSalary": "2147483648"}, FORMAT),
        ("E13", "区间完全错开", {"minSalary": 19000, "maxSalary": 20000}, 0),
        ("E14", "区间被岗位包含", {"minSalary": 13000, "maxSalary": 14000}, 1),
        ("E15", "区间与岗位相等", {"minSalary": 12000, "maxSalary": 18000}, 1),
        ("E16", "只选一个薪资值", {"minSalary": 15000, "maxSalary": 15000}, 1),
        ("E17", "数字相同但单位不同", {"unit": "DAY", "minSalary": 12000, "maxSalary": 18000}, 0),
        ("E18", "空值按未填写处理", {"maxSalary": ""}, 1),
    ]
    # Values immediately outside and inside each domain limit, then intersection endpoints.
    boundaries = [
        ("minSalary", "最低薪资", (-1, 0, 1, 199999, 200000, 200001),
         ("最低薪资不能低于 0 元", 1, 1, 0, 0, "最低薪资不能超过 200000 元")),
        ("maxSalary", "最高薪资", (-1, 0, 1, 199999, 200000, 200001),
         ("最高薪资不能低于 0 元", 0, 0, 1, 1, "最高薪资不能超过 200000 元")),
        ("maxSalary", "最高薪资", (11999, 12000, 12001), (0, 1, 1)),
        ("minSalary", "最低薪资", (17999, 18000, 18001), (1, 1, 0)),
    ]
    n = 0
    for field, label, values, outcomes in boundaries:
        for value, expected in zip(values, outcomes, strict=True):
            n += 1
            yield f"B{n:02}", f"{label} {value} 元", {field: value}, expected
    # Decision table. All three independent causes must hold to include the reference job.
    for city, kind, pay in product((0, 1), repeat=3):
        code = f"D{city}{kind}{pay}"
        fields = {"city": "广州" if city else "深圳", "type": "校招" if kind else "实习",
                  "minSalary": 18000 if pay else 18001, "unit": "MONTH"}
        label = f"{fields['city']} · {fields['type']} · 最低 {fields['minSalary']} 元"
        yield code, label, fields, int(code == "D111")


def expected_response(outcome):
    if isinstance(outcome, str):
        return {"status": 400, "message": outcome}
    return {"status": 200, "total": outcome, "ids": [JOB["id"]] if outcome else []}


def observe(status: int, data: dict) -> dict:
    if status == 400:
        return {"status": status, "message": data.get("message")}
    if status != 200:
        return {"status": status}
    jobs = [item["job"] for item in data["items"]]
    result = {"status": status, "total": data["total"], "ids": [job["id"] for job in jobs]}
    if any(any(job.get(key) != val for key, val in JOB.items()) for job in jobs):
        result["unexpected_job"] = True
    return result


def exercise_filters(port: int) -> dict:
    rows = []
    # Direct connection so these tests cannot follow redirects or use a system proxy.
    with closing(HTTPConnection("127.0.0.1", port, timeout=5)) as connection:
        for code, label, fields, outcome in cases():
            params = BASE | fields
            connection.request("GET", "/api/jobs?" + urlencode(params))
            with connection.getresponse() as response:
                body = response.read()
                payload = json.loads(body) if response.status in (200, 400) else {}
                observed = observe(response.status, payload)
            expected = expected_response(outcome)
            rows.append({"id": code, "label": label, "params": params, "expected": expected,
                         "actual": observed, "passed": observed == expected})
    failed = [row["id"] for row in rows if not row["passed"]]
    return {"job": JOB, "cases": rows, "failed": failed}
