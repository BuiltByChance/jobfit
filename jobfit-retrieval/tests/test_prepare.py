import gzip
import hashlib
import json
import lzma
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import date
from pathlib import Path

from jobfit_ir.corpus import Job, load, save
from jobfit_ir.prepare import prepare, text_rows


def descriptor(path):
    return {"asset": path.name, "size": path.stat().st_size,
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.out = root / "out.jsonl"
        self.when = date(2026, 12, 22)
        self.manifest = root / "test.json"
        self.stream = root / "text.xz"
        db = root / "jobs.db"
        self.archive = root / "jobs.db.gz"
        stamp = "2026-12-15T16:00:00Z"
        with closing(sqlite3.connect(db)) as conn:
            conn.executescript("""
                CREATE TABLE company(id, name);
                INSERT INTO company VALUES (1, '甲乙实验室');
                CREATE TABLE job(id, company_id, title, category, recruit_type,
                  subcategory, cities, degree_min, last_seen, closed_at, miss_count, apply_end, url);
            """)
            for i, patch in enumerate([
                {}, {"title": "JAVA 工程师"}, {"miss": 2}, {"end": "2026-12-21"},
                {"seen": "2026-12-15T15:59:59Z"}, {"closed": stamp},
                {"kind": "campus", "cities": "[]", "end": None}, {"kind": "social"},
                {"category": "产品"}, {"url": "http://example.org/9"}, {"title": "无正文"},
                {"seen": "2026-12-22T16:00:00Z"}, {"url": "https://example.org/0"},
            ]):
                record = dict(id=str(i), company=1, title="Java工程师", category="技术",
                              kind="intern", family="后端", cities='["广州","广州"]',
                              degree=None, seen=stamp, closed=None, miss=0, end="2026-12-22",
                              url=f"https://example.org/{i}")
                record.update(patch)
                conn.execute("INSERT INTO job VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", tuple(record.values()))
            conn.commit()
        self.archive.write_bytes(gzip.compress(db.read_bytes()))
        self.rows = [
            ["jobradar-text-stream", 1, 2, 4],
            ["b", 1, ["开发和维护控制台，编写上线文档。" * 5, None]],
            ["b", 2, [None, "熟悉接口测试，能够独立设计测试场景。" * 5]],
            ["r", "0", 1, stamp], ["r", "1", 1, stamp],
            ["r", "6", 2, stamp], ["r", "12", 2, stamp],
            ["end", 2, 4],
        ]
        self.make_manifest()

    def make_manifest(self):
        self.stream.write_bytes(lzma.compress(
            "\n".join(json.dumps(row) for row in self.rows).encode("utf-8")))
        self.manifest.write_text(json.dumps({
            "version": 1, "generation": "fixture",
            "files": {"jobs.db.gz": descriptor(self.archive), "jd_text.db.gz": {"sha256": "abc"}},
            "variants": {"text_stream": {**descriptor(self.stream),
                                          "source_sha256": "abc", "version": 1}},
        }), encoding="utf-8")

    def test_filter_join_dedup_and_beijing_boundaries(self):
        stats = prepare(self.manifest, self.out, self.when)
        self.assertEqual(stats["技术实习与校招"], 11)
        self.assertEqual(stats["保留"], 2)
        self.assertEqual(stats["不在观察窗口"], 2)
        self.assertEqual(stats["重复链接或同公司同岗同城同正文"], 2)
        self.assertEqual(stats["缺正文、正文过短或日期异常"], 1)
        a, b = load(self.out)
        self.assertEqual((a.id, a.kind, a.cities, a.deadline), ("0", "实习", ("广州",), "2026-12-22"))
        self.assertEqual((b.id, b.kind, b.cities, b.deadline), ("6", "校招", (), ""))
        self.assertTrue(b.requirements)
        self.assertFalse(b.duties)

    def test_tampering_does_not_overwrite_previous_corpus(self):
        self.out.write_text("keep", encoding="utf-8")
        raw = self.stream.read_bytes()
        self.stream.write_bytes(raw[::-1])
        with self.assertRaisesRegex(ValueError, "校验失败"):
            prepare(self.manifest, self.out, self.when)
        self.assertEqual(self.out.read_text(), "keep")

    def test_truncated_stream_refused(self):
        self.rows.pop()
        self.make_manifest()
        with self.assertRaisesRegex(ValueError, "不完整"):
            list(text_rows(self.stream))

    def test_empty_or_repeated_output_refused(self):
        with self.assertRaises(ValueError):
            save(self.out, [])
        job = Job("a", "工程师", "甲", "校招", (), "描述")
        with self.assertRaisesRegex(ValueError, "重复"):
            save(self.out, [job, job])
        self.assertFalse(self.out.exists())

    def test_invalid_url_rejected(self):
        for url in ("javascript:alert(1)", "https://u@host", "https://bad host", "https://"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                Job("a", "工程师", "甲", "实习", (), "描述", url=url)

    def test_examples_are_synthetic(self):
        items = list(load(Path(__file__).resolve().parents[1] / "examples/jobs.jsonl"))
        self.assertEqual(len(items), 24)
        self.assertTrue(all(j.id.startswith("example-") and not j.url and not j.seen for j in items))
