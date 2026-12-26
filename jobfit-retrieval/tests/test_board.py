import json
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock, patch

from jobfit_ir.board import BASE, FIELDS, board_id, export, local_board, read_board, summary
from jobfit_ir.corpus import Job
from jobfit_ir.ranker import Ranker, BoardChanged


def make_job(i):
    return Job(str(i), "Vue3 开发", "示例", "实习", ("广州", "深圳"), "使用 Java\u2028和 SpringBoot。",
               "要求 JS、JavaScript。联系 privacy@example.org，电话 13800000000。", family="软件开发",
               degree="本科", url=f"https://jobs.example.org/item/{i}", seen="2026-12-25T18:55:00Z")


class BoardTest(TestCase):
    def test_launch_only_projects_an_active_catalog_and_removes_its_temporary_file(self):
        with local_board(None) as none:
            self.assertIsNone(none)
        catalog = Mock()
        catalog.active.return_value = (0, None)
        with local_board(catalog) as empty:
            self.assertIsNone(empty)
        catalog.read.assert_not_called()
        batch = catalog.read.return_value
        batch.key = "a"*20
        batch.jobs = {"test": make_job(5)}
        batch.meta = {"asOf": "2026-12-26"}
        catalog.active.return_value = (1, batch.key)
        with local_board(catalog) as temp:
            self.assertEqual(len(read_board(temp)[1]), 1)
            self.target.write_bytes(temp.read_bytes())
        self.assertFalse(temp.exists())
        with local_board(catalog, str(self.target)) as supplied:
            self.assertEqual(supplied, self.target.resolve())
        self.assertTrue(self.target.exists())
        catalog.read.assert_called_once_with(batch.key)

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.target = Path(temp.name) / "test.board.jsonl"
        self.options = dict(batch="1" * 20, day="2026-12-27")

    def test_minimal_projection_reuses_ui_dictionary_never_quotes_free_text(self):
        source = make_job(1)
        result = export([source], self.target, **self.options)
        raw = self.target.read_text(encoding="utf8")
        self.assertNotIn("privacy@", raw)
        self.assertNotIn("13800000000", raw)
        self.assertNotIn("使用", raw)
        record = json.loads(raw.splitlines()[1])
        self.assertEqual(set(record), FIELDS)
        self.assertEqual(record["requiredTags"], ["JavaScript"])
        self.assertEqual(record["dutyTags"], ["Java", "Spring Boot"])
        self.assertEqual(record["titleTags"], ["Vue"])
        self.assertEqual(record["observed"], "2026-12-26")
        self.assertEqual(result["tagged"], 1)
        self.assertEqual(read_board(self.target)[0], result["sha256"])
        self.assertGreaterEqual(record["id"], BASE)
        self.assertLess(record["id"], 2 ** 53)
        self.assertEqual(record["id"], board_id(source.url))
        self.assertNotEqual(board_id(source.url), board_id(source.url + "/"))

    def test_invalid_fields_and_unsupported_links_never_replace_an_existing_file(self):
        self.target.write_text("old")
        j = make_job(1)
        for bad in (replace(j, company="13800000000"), replace(j, title="test@example.org"),
                    replace(j, url=""), replace(j, url=j.url+"?token=abc"), replace(j, degree="???")):
            with self.assertRaises(ValueError):
                summary(bad, [[], [], []])
        with patch("jobfit_ir.board.labels", return_value=[[[], [], []]] * 2):
            with self.assertRaises(ValueError):
                export([j, replace(j, id="2")], self.target, **self.options)
        self.assertEqual(self.target.read_text(), "old")

    def test_unknown_fields_truncation_and_duplicate_keys_fail_closed(self):
        with patch("jobfit_ir.board.labels", return_value=[[[], [], []]] * 2):
            export([make_job(1), make_job(2)], self.target, **self.options)
        h, a, b = self.target.read_bytes().splitlines()
        extra = json.dumps({**json.loads(b), "duties": "text"}).encode()
        for lines in ((h, a), (h, a, a), (h, a, extra)):
            self.target.write_bytes(b"\n".join(lines))
            with self.assertRaises(ValueError):
                read_board(self.target)

    def test_catalog_warms_only_a_verified_candidate_and_keeps_old_requests_consistent(self):
        root = self.target.parent
        (root / "state").mkdir()
        (root / "files").mkdir()
        active, candidate = root / "state/active", root / "files/candidate"
        versions = []
        for count in [1, 2, 3]:
            with patch("jobfit_ir.board.labels", return_value=[[["Java"], [], []]] * count):
                digest = export([make_job(i) for i in range(count)], self.target, **self.options)["sha256"]
            self.target.rename(root / "files" / f"{digest}.board.jsonl")
            versions.append(digest)
        old, new, other = versions
        active.write_text(old)
        reader = Ranker(catalog=root)
        request = dict(q="Java", board=old, eligible=[board_id(make_job(0).url)], page=1, size=1)
        for invalid in [new, "../file", 8, None, [], "0" * 64]:
            with self.assertRaises(BoardChanged):
                reader.rank(dict(request, board=invalid))
        candidate.write_text(f"{other} {new}")
        with self.assertRaises(BoardChanged):
            reader.rank(dict(request, board=new))
        candidate.write_text(f"{old} {new}")
        self.assertEqual(reader.rank(dict(request, board=new))["corpus"], 2)
        self.assertEqual(reader.version, old)
        active.write_text(f"{new} {old}")
        self.assertEqual(reader.version, new)
        self.assertEqual(reader.rank(request)["corpus"], 1)
        self.assertEqual(Ranker(catalog=root).rank(request)["corpus"], 1)
        (root / "files" / f"{other}.board.jsonl").write_bytes(
            (root / "files" / f"{new}.board.jsonl").read_bytes())
        candidate.write_text(f"{new} {other}")
        with self.assertRaises(BoardChanged):
            reader.rank(dict(request, board=other))
        self.assertEqual(reader.rank(dict(request, board=new))["corpus"], 2)

    def test_preloaded_index_exceeds_inline_limit_without_job_text_in_requests(self):
        size = 2003
        jobs = [make_job(i) for i in range(size)]
        with patch("jobfit_ir.board.labels", return_value=[[["Java"], [], ["Vue"]]] * size):
            export(jobs, self.target, **self.options)
        ranker = Ranker(self.target)
        ids = [board_id(j.url) for j in jobs]
        request = dict(q="Java 广州 软件开发", board=ranker.version, eligible=ids, page=1, size=3)
        result = ranker.rank(request)
        self.assertEqual((result["corpus"], result["candidates"], result["total"]), (size,) * 3)
        evidence = result["items"][0]["evidence"]
        self.assertEqual({f for t in evidence for f in t["fields"]}, {"技能", "城市", "方向与条件", "职位"})
        self.assertNotIn("example.org", json.dumps(result))
        ordered = ranker.rank(dict(request, keepOrder=True, page=2, eligible=ids[:6]))
        self.assertEqual([hit["id"] for hit in ordered["items"]], ids[3:6])
        self.assertEqual(ordered["items"][0]["score"], result["items"][0]["score"])
        with self.assertRaises(BoardChanged):
            ranker.rank(dict(request, board="0" * 64))
        with self.assertRaises(BoardChanged):
            Ranker().rank(request)
        for bad in (dict(documents=[]), dict(eligible=[1]), dict(eligible=[ids[0]] * 2)):
            with self.assertRaises(ValueError):
                ranker.rank({**request, **bad})
