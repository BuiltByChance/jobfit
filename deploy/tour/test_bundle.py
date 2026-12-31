import hashlib
import tarfile
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from bundle import CLASSES, MAIN, SQL, TEMPLATES, payload, write_bundle


class BundleTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.jar = self.root / "jobfit.jar"
        self.conf = self.root / "jobfit-backend/src/main/resources/application.yml"
        self.conf.parent.mkdir(parents=True)
        self.conf.write_bytes(b"server: {}")
        for name in TEMPLATES:
            target = self.root / "deploy/tour" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b"sample\r\n")
        seed = self.root / "demo/tour" / SQL
        seed.parent.mkdir(parents=True)
        seed.write_bytes(b"-- fictional")
        (seed.parent / "live.json").write_bytes(b"excluded")
        (self.root / ".env").write_bytes(b"excluded")

    def build(self, *, web=True, extra=None):
        with ZipFile(self.jar, "w") as z:
            z.writestr(MAIN, b"app")
            z.writestr(CLASSES + "application.yml", self.conf.read_bytes())
            if web:
                z.writestr(CLASSES + "static/index.html", b"index")
            if extra:
                z.writestr(CLASSES + extra, b"not part of this app")

    def test_archive_contains_only_expected_files_and_correct_checksums(self):
        self.build()
        files = payload(self.jar, self.root)
        self.assertEqual(set(files), {*TEMPLATES, SQL, "jobfit.jar", "SHA256SUMS"})
        self.assertNotIn(b"\r", files["start.sh"])
        for line in files["SHA256SUMS"].decode().splitlines():
            digest, path = line.split("  ")
            self.assertEqual(digest, hashlib.sha256(files[path]).hexdigest())
        out = self.root / "demo.tar.gz"
        write_bundle(files, out)
        with tarfile.open(out) as archive:
            self.assertEqual({f"jobfit-tour/{k}" for k in files}, set(archive.getnames()))
            self.assertEqual(archive.getmember("jobfit-tour/start.sh").mode, 0o755)
            for item in archive:
                self.assertTrue(item.isfile())
                self.assertEqual(archive.extractfile(item).read(), files[item.name.split("/", 1)[1]])
        with self.assertRaises(FileExistsError):
            write_bundle(files, out)

    def test_missing_page_is_rejected(self):
        self.build(web=False)
        with self.assertRaisesRegex(ValueError, "Web JAR"):
            payload(self.jar, self.root)

    def test_stale_settings_are_rejected(self):
        self.build()
        self.conf.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "stale"):
            payload(self.jar, self.root)

    def test_only_tracked_review_templates_and_dictionary_are_accepted(self):
        resources = self.conf.parent
        (resources / "review").mkdir()
        files = ("skills.json", "review/guides.json", "review/analysis3.txt", "review/analysis4.txt",
                 "review/analysis5.txt", "review/analysis6.txt", "review/analysis7.txt",
                 "review/analysis8.txt", "review/analysis9.txt", "review/analysis10.txt", "review/versions.json")
        self.build()
        with ZipFile(self.jar, "a") as z:
            for name in files:
                (resources / name).write_bytes(b"public")
                z.writestr(CLASSES + name, b"public")
        self.assertIn("jobfit.jar", payload(self.jar, self.root))
        (resources / "review/analysis3.txt").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "stale"):
            payload(self.jar, self.root)

    def test_unexpected_packaged_resources_are_rejected(self):
        for name in ("application-private.yml", "static/assets/jobs.json", "static/notes.docx",
                     "review/private.txt", "review/token", "review/examples.json"):
            with self.subTest(name=name):
                self.build(extra=name)
                with self.assertRaisesRegex(ValueError, "Unexpected"):
                    payload(self.jar, self.root)


if __name__ == "__main__":
    unittest.main()
