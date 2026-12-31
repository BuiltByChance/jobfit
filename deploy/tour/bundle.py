"""Assemble a portable, fictional tour from a freshly built JobFit Web JAR."""

import argparse
import hashlib
import io
import tarfile
from pathlib import Path
from zipfile import ZipFile

FOLDER = Path(__file__).resolve().parent
ROOT = FOLDER.parents[1]
TEMPLATES = (
    ".dockerignore", "Caddyfile", "compose.yaml", "compose.https.yaml",
    "Dockerfile", "start.sh", "README.md",
)
SQL = "db/R__tour_opening.sql"
CLASSES = "BOOT-INF/classes/"
MAIN = CLASSES + "com/jobfit/JobFitApplication.class"


def check_web_jar(jar: Path, root: Path) -> None:
    """Refuse a backend-only JAR, changed settings or unexpected packaged data files."""
    resources = root / "jobfit-backend/src/main/resources"
    expected = {
        p.relative_to(resources).as_posix(): p
        for glob in ("application.yml", "application-demo.yml", "application-mysql.yml", "db/migration/V*.sql",
                     "skills.json", "review/guides.json", "review/analysis3.txt", "review/analysis4.txt",
                     "review/analysis5.txt", "review/analysis6.txt", "review/analysis7.txt",
                     "review/analysis8.txt", "review/analysis9.txt", "review/analysis10.txt", "review/versions.json")
        for p in resources.glob(glob)
    }
    with ZipFile(jar) as archive:
        classes = {
            path[len(CLASSES):] for path in archive.namelist()
            if path.startswith(CLASSES) and not path.endswith("/")
        }
        if MAIN not in archive.namelist() or "static/index.html" not in classes:
            raise ValueError("Build the complete Web JAR before packaging the tour.")
        for name, path in expected.items():
            if name not in classes or archive.read(CLASSES + name) != path.read_bytes():
                raise ValueError(f"Missing or stale packaged resource: {name}")
        for name in classes - expected.keys():
            if name.startswith("com/jobfit/") and name.endswith(".class"):
                continue
            if name in {"static/index.html", "static/jobfit.svg"}:
                continue
            if name.startswith("static/assets/") and (
                Path(name).suffix in {".js", ".mjs", ".css", ".bcmap", ".pfb", ".ttf", ".wasm"}
                or Path(name).name in {"fflate-LICENSE.txt", "pdfjs-dist-LICENSE.txt", "LICENSE",
                                       "LICENSE_FOXIT", "LICENSE_LIBERATION"}
            ):
                continue
            raise ValueError(f"Unexpected application resource: {name}")


def payload(jar: Path, root: Path = ROOT) -> dict[str, bytes]:
    check_web_jar(jar, root)
    sources = {name: root / "deploy/tour" / name for name in TEMPLATES}
    sources[SQL] = root / "demo/tour" / SQL
    files = {name: p.read_bytes().replace(b"\r\n", b"\n") for name, p in sources.items()}
    files["jobfit.jar"] = jar.read_bytes()
    files["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items())
    ).encode("ascii")
    return files


def write_bundle(files: dict[str, bytes], destination: Path) -> None:
    destination.parent.mkdir(exist_ok=True, parents=True)
    # Exclusive creation avoids overwriting a previous release.
    with destination.open("xb") as output, tarfile.open(fileobj=output, mode="w:gz") as archive:
        for name, data in sorted(files.items()):
            member = tarfile.TarInfo("jobfit-tour/" + name)
            member.size = len(data)
            member.mode = 0o755 if name == "start.sh" else 0o644
            archive.addfile(member, io.BytesIO(data))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="new .tar.gz file")
    parser.add_argument("--jar", type=Path, default=ROOT / "jobfit-backend/target/web/jobfit.jar")
    args = parser.parse_args()
    if not str(args.destination).endswith(".tar.gz"):
        parser.error("Use a .tar.gz filename.")
    files = payload(args.jar)
    write_bundle(files, args.destination)
    print(f"{args.destination} ({len(files)} files)")
    print("SHA-256", hashlib.sha256(args.destination.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
