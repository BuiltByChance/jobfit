import csv
import tempfile
import unittest
from pathlib import Path
from xml.etree.ElementTree import parse

from load import PLAN, measurements, summarize


def record(i):
    return {"timeStamp": str((i - 1) * 100), "elapsed": str(i),
            "responseCode": "200", "success": "true", "label": "search"}


class MeasureTest(unittest.TestCase):
    def test_percentiles_error_counts_and_rate(self):
        rows = [record(i) for i in range(1, 101)]
        rows[1]["success"] = "false"
        rows[2]["responseCode"] = "503"
        stats = measurements(rows[::-1])
        self.assertEqual(stats["p95_ms"], 95)
        self.assertEqual(stats["p99_ms"], 99)
        self.assertEqual(stats["median_ms"], 50.5)
        self.assertEqual(stats["errors"], 2)
        self.assertEqual(stats["error_rate"], 0.02)
        self.assertEqual(stats["requests_per_second"], 10.0)

    def test_truncated_or_unknown_labels_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "data.csv"
            with path.open("w", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(f, fieldnames=list(record(1)))
                writer.writeheader()
                writer.writerow(record(1))
            with self.assertRaises(RuntimeError):
                summarize(path, ["search"], 2, 1)
            with self.assertRaises(RuntimeError):
                summarize(path, ["other"], 1, 1)

    def test_plan_only_checks_local_read_only_search(self):
        plan = parse(PLAN)
        self.assertEqual([x.text for x in plan.findall(".//*[@name='HTTPSampler.domain']")],
                         ["127.0.0.1"])
        samplers = plan.findall(".//HTTPSamplerProxy")
        self.assertEqual(len(samplers), 5)
        for sampler in samplers:
            self.assertEqual(sampler.findtext("*[@name='HTTPSampler.method']"), "GET")
            self.assertTrue(sampler.findtext("*[@name='HTTPSampler.path']").startswith(
                "/api/jobs?source=sample&"))
            self.assertEqual(sampler.findtext("*[@name='HTTPSampler.follow_redirects']"), "false")
