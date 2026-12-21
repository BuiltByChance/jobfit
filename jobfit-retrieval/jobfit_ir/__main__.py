import argparse
import json
from datetime import date
from pathlib import Path

from .prepare import prepare


def main():
    parser = argparse.ArgumentParser(description="JobFit 本地检索实验")
    commands = parser.add_subparsers(dest="command", required=True)
    prep = commands.add_parser("prepare", help="从 Job Radar 本地快照构建技术岗位语料")
    prep.add_argument("manifest", type=Path)
    prep.add_argument("--out", type=Path, required=True)
    prep.add_argument("--as-of", type=date.fromisoformat, required=True, metavar="YYYY-MM-DD")
    prep.add_argument("--days", type=int, default=7)
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            result = prepare(args.manifest, args.out, args.as_of, args.days)
            print(json.dumps(result, indent=2, ensure_ascii=False))
    except (ValueError, KeyError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
