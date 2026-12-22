import json
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

import filters


class FilterTest(unittest.TestCase):
    def setUp(self):
        records = list(filters.cases())
        self.all = {key: (fields, result) for key, _, fields, result in records}
        self.assertEqual(len(self.all), len(records))

    def test_boundary_values_and_endpoint_inclusion(self):
        for field, end in (("minSalary", 18000), ("maxSalary", 12000)):
            outcomes = {params[field]: expected for key, (params, expected) in self.all.items()
                        if key.startswith("B") and field in params}
            self.assertEqual(set(outcomes), {-1, 0, 1, 199999, 200000, 200001, end - 1, end, end + 1})
            self.assertEqual(outcomes[end], 1)
            self.assertEqual({key for key, val in outcomes.items() if isinstance(val, str)}, {-1, 200001})
            self.assertEqual(outcomes[end + 1 if field == "minSalary" else end - 1], 0)

    def test_each_decision_rule_has_different_inputs(self):
        rules = [(p, count) for key, (p, count) in self.all.items() if key.startswith("D")]
        self.assertEqual(len(rules), 8)
        self.assertEqual(len({tuple(sorted(p.items())) for p, _ in rules}), 8)
        self.assertEqual(sum(count for _, count in rules), 1)
        for fields, count in rules:
            self.assertEqual(count, int(fields["city"] == filters.JOB["city"]
                                        and fields["type"] == filters.JOB["jobType"]
                                        and fields["minSalary"] <= filters.JOB["salaryMax"]))

    def test_same_count_cannot_hide_a_different_job_or_missing_items(self):
        expected = filters.expected_response(1)
        for job in ({"id": 1}, {"city": "深圳"}, {"salaryMin": 11999}, {"salaryUnit": "DAY"}):
            payload = {"total": 1, "items": [{"job": filters.JOB | job}]}
            self.assertNotEqual(filters.observe(200, payload), expected)
        self.assertNotEqual(filters.observe(200, {"total": 1, "items": []}), expected)
        self.assertNotEqual(filters.observe(400, {"message": "错误"}), filters.expected_response(0))

    @patch("filters.HTTPConnection")
    def test_never_follow_redirects_or_send_modifying_requests(self, client):
        connection = client.return_value
        response = MagicMock(status=302)
        response.read.return_value = b"redirect"
        connection.getresponse.return_value.__enter__.return_value = response
        result = filters.exercise_filters(9100)
        self.assertEqual(result["failed"], list(self.all))
        json.dumps(result)
        client.assert_called_once_with("127.0.0.1", 9100, timeout=5)
        connection.close.assert_called_once()
        for call in connection.request.call_args_list:
            method, path = call.args
            url = urlsplit(path)
            self.assertEqual((method, url.netloc, url.path), ("GET", "", "/api/jobs"))
            self.assertEqual(parse_qs(url.query)["source"], ["sample"])
