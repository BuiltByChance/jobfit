import argparse
import json
from datetime import date
from pathlib import Path

from .prepare import prepare
from .corpus import load
from .search import Index, MODELS

EXAMPLES = Path(__file__).resolve().parents[1] / "examples/jobs.jsonl"


def search(args):
    index = Index(load(args.file))
    for model in (MODELS if args.model == "both" else (args.model,)):
        result = index.search(args.query, model=model, limit=args.limit, city=args.city,
                              kind=args.kind, degree=args.degree, title=args.title,
                              collapse=not args.all_copies)
        print(f"\n{model} · 候选 {result.candidates} · 命中 {result.matches}")
        print("查询词", " / ".join(result.terms))
        if result.unknown:
            print("索引未收录", " / ".join(result.unknown))
        for rank, hit in enumerate(result.hits, 1):
            j = hit.job
            print(f"{rank:2}. {hit.score:.5f}  {j.title} · {j.company} · {j.kind} · "
                  + ("/".join(j.cities) or "城市未知"))
            if args.explain:
                for term in hit.evidence:
                    print(f"    {term.token}  DF={term.document_frequency}  "
                          f"IDF={term.idf:.4f}  TF*={term.adjusted_tf:.4f}  "
                          f"贡献={term.contribution:.5f}  {term.fields}")
                if j.url:
                    print(f"    最近观察 {j.seen}  {j.url}")


def main():
    parser = argparse.ArgumentParser(description="JobFit 本地检索实验")
    commands = parser.add_subparsers(dest="command", required=True)
    prep = commands.add_parser("prepare", help="从 Job Radar 本地快照构建技术岗位语料")
    prep.add_argument("manifest", type=Path)
    prep.add_argument("--out", type=Path, required=True)
    prep.add_argument("--as-of", type=date.fromisoformat, required=True, metavar="YYYY-MM-DD")
    prep.add_argument("--days", type=int, default=7)
    query = commands.add_parser("search", help="检索并查看每项得分依据")
    query.add_argument("query")
    query.add_argument("--file", type=Path, default=EXAMPLES)
    query.add_argument("--model", choices=(*MODELS, "both"), default="both")
    query.add_argument("--city", default="")
    query.add_argument("--kind", choices=("校招", "实习"), default="")
    query.add_argument("--degree", default="")
    query.add_argument("--title", default="", help="职位名须命中指定的全部分词")
    query.add_argument("--limit", type=int, default=5)
    query.add_argument("--all-copies", action="store_true")
    query.add_argument("--explain", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            result = prepare(args.manifest, args.out, args.as_of, args.days)
            print(json.dumps(result, indent=2, ensure_ascii=False))
        elif args.command == "search":
            search(args)
    except (ValueError, KeyError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
