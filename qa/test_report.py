import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import filters
import report
import salary_coverage
from test_salary_coverage import traces


class ReportTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.result = {"jar_sha256": "a" * 64, "job_search_sha256": "b" * 64,
                       "started": "2026-01-01T00:00:00Z", "database": "temporary H2",
                       "sample_jobs": 24, "filters": {"passed": len(list(filters.cases()))}}
        self.write("results.json", self.result)
        self.checks = {"job": filters.JOB, "failed": [], "cases": [
            {"id": key, "label": label, "params": filters.BASE | fields,
             "actual": filters.expected_response(outcome), "expected": filters.expected_response(outcome),
             "passed": True} for key, label, fields, outcome in filters.cases()
        ]}
        self.write("filters.json", self.checks)

    def write(self, filename, data):
        (self.out / filename).write_text(json.dumps(data), encoding="utf-8")

    def test_mismatched_inputs_or_responses_cannot_be_shown_as_passes(self):
        self.assertEqual(len(report.read_filters(self.out)), 44)
        self.checks["cases"][0]["actual"]["total"] = 0
        self.write("filters.json", self.checks)
        with self.assertRaisesRegex(ValueError, "E01"):
            report.read_filters(self.out)

    def test_method_excerpt_and_bytecode_must_correspond(self):
        suites = {}
        for name, selected in salary_coverage.SUITES.items():
            rows = salary_coverage.parse_cases(traces(selected), selected)
            stats = salary_coverage.analyze(rows)
            covered = stats["conditions"]
            xml = self.out / f"{name}.xml"
            xml.write_text(
                '<method name="effectiveUnit" desc="()Ljava/lang/String;">'
                f'<counter type="BRANCH" missed="{10-covered}" covered="{covered}"/>'
                '<counter type="COMPLEXITY" missed="0" covered="6"/></method>', encoding="utf-8")
            _, counters = salary_coverage.read_method(xml, covered)
            suites[name] = {"cases": rows, "model": stats, "jacoco": counters,
                            "job_search_sha256": self.result["job_search_sha256"]}
        white = {"suites": suites, "complexity": 6, "edges": sorted(salary_coverage.EDGES)}
        self.write("coverage.json", white)
        run = report.collect(self.out, self.out)
        self.assertNotIn("load", run)
        with self.assertRaisesRegex(ValueError, "字节码"):
            report.read_coverage(self.out, "c" * 64)
        white["suites"]["basis"]["cases"][0]["path"] = "SZ"
        self.write("coverage.json", white)
        with self.assertRaisesRegex(ValueError, "用例记录"):
            report.collect(self.out, self.out)

    def test_reject_mismatched_jar_even_if_user_count_is_correct(self):
        folder = self.out / "another"
        folder.mkdir()
        self.write("another/results.json", self.result | {"jar_sha256": "d" * 64})
        with patch.object(report, "read_coverage"), self.assertRaisesRegex(ValueError, "JAR"):
            report.collect(self.out, self.out, folder)

    def test_metrics_must_match_raw_jtl(self):
        trial = {"users": 1, "loops": 2, "all": {"p95_ms": 9}}
        with patch.object(report, "summarize", return_value={"users": 1}), self.assertRaisesRegex(
                ValueError, "原始请求"):
            report.read_load(self.out, {"jmeter": {"trials": [trial]}})

    def test_template_escapes_script_end_tags(self):
        malicious = "</script><script>alert(1)</script>"
        html = report.render({"label": malicious})
        self.assertNotIn(malicious, html)
        self.assertNotIn("@@REPORT@@", html)
        self.assertIn(r"\u003c/script\u003e", html)
        self.assertIn("default-src 'none'", html)
