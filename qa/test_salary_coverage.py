import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import salary_coverage as coverage


TRACES = {
    "000": "null|null|newest|UNKNOWN|UNKNOWN|UNKNOWN",
    "001": "null|null|salary|null|MONTH|MONTH",
    "010": "null|12000|match|DAY|DAY|DAY",
    "011": "null|12000|salary|NEGOTIABLE|400|400",
    "100": "8000|null|newest|null|MONTH|MONTH",
    "101": "8000|null|salary|MONTH|MONTH|MONTH",
    "110": "8000|12000|match|UNKNOWN|400|400",
    "111": "8000|12000|salary|DAY|DAY|DAY",
}


def traces(keys):
    return "[INFO] test\n" + "\n".join("JOBFIT_UNIT|" + TRACES[k] for k in keys)


class SalaryCoverageTest(unittest.TestCase):
    def test_skipped_predicates_are_neither_true_nor_false(self):
        rows = coverage.parse_cases(traces(TRACES), tuple(TRACES))
        self.assertEqual(rows[0]["conditions"], [False, False, False, None, None])
        self.assertEqual(rows[3]["conditions"], [False, True, None, False, True])
        self.assertEqual(rows[7]["conditions"], [True, None, None, False, False])
        self.assertEqual(rows[1]["decisions"], [True, True, None])
        self.assertEqual(rows[4]["inputs"]["maxSalary"], None)
        self.assertEqual([r["path"] for r in rows], [
            "SABCRZ", "SABCDMZ", "SABDERZ", "SABDEXZ",
            "SADMZ", "SADERZ", "SADEXZ", "SADERZ",
        ])

    def test_subsets_cover_distinct_targets(self):
        results = {}
        for name, selected in coverage.SUITES.items():
            rows = coverage.parse_cases(traces(reversed(selected)), selected)
            self.assertEqual(tuple(r["case"] for r in rows), selected)
            stats = coverage.analyze(rows, basis=name == "basis")
            results[name] = tuple(stats[k] for k in ("exits", "decisions", "conditions", "input_combinations"))
        self.assertEqual(results, {
            "statements": (3, 5, 5, 3), "decisions": (3, 6, 8, 4),
            "conditions": (3, 6, 10, 5), "combinations": (3, 6, 10, 8),
            "basis": (3, 6, 10, 6),
        })

    def test_dependent_path_is_rejected_even_if_all_edges_covered(self):
        selected = ("100", "101", "111", "011", "001", "000")
        rows = coverage.parse_cases(traces(selected), selected)
        self.assertEqual(coverage.analyze(rows)["new_edges"]["111"], [])
        with self.assertRaises(ValueError):
            coverage.analyze(rows, basis=True)

    def test_invalid_records_do_not_produce_a_comparison(self):
        for log in [traces(()), traces(("001",)), traces(("000", "000")),
                    traces(("000",)).replace("UNKNOWN|UNKNOWN", "UNKNOWN|MONTH"),
                    traces(("000",)).replace("UNKNOWN|UNKNOWN", "MONTH|MONTH")]:
            with self.subTest(log=log), self.assertRaises(ValueError):
                coverage.parse_cases(log, ("000",))

    def test_reject_stale_and_inconsistent_measurements(self):
        with tempfile.TemporaryDirectory() as tmp:
            report = Path(tmp) / "report.xml"
            report.write_text(
                '<report><class name="com/jobfit/jobs/JobSearch">'
                '<method name="effectiveUnit" desc="()Ljava/lang/String;">'
                '<counter type="BRANCH" missed="2" covered="8"/>'
                '<counter type="COMPLEXITY" missed="2" covered="4"/>'
                '</method></class></report>', encoding="utf-8")
            self.assertEqual(coverage.read_method(report, 8)[1]["BRANCH"]["covered"], 8)
            with self.assertRaises(ValueError):
                coverage.read_method(report, 10)
            with patch.object(coverage, "REPORT", report), patch("subprocess.run") as maven:
                maven.return_value.returncode = 0
                maven.return_value.stdout = b""
                with self.assertRaisesRegex(RuntimeError, "JaCoCo"):
                    coverage.run_suite("mvn", "decisions", Path(tmp), None)
