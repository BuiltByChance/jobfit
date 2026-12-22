import argparse
import json
from datetime import date
from pathlib import Path

from .prepare import prepare
from .corpus import load
from .search import Index, MODELS, PAIRED_MODELS
from .evaluate import evaluate
from .report import render
from .review import create_pool, render_pool
from .server import serve

EXAMPLES = Path(__file__).resolve().parents[1] / "examples/jobs.jsonl"


def search(args):
    index = Index(load(args.file))
    choices = {"both": PAIRED_MODELS, "all": MODELS}
    for model in choices.get(args.model, (args.model,)):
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
    query.add_argument("--model", choices=(*MODELS, "both", "all"), default="both",
                       help="both 对比余弦和 BM25F，all 额外计算不分字段的 BM25")
    query.add_argument("--city", default="")
    query.add_argument("--kind", choices=("校招", "实习"), default="")
    query.add_argument("--degree", default="")
    query.add_argument("--title", default="", help="职位名须命中指定的全部分词")
    query.add_argument("--limit", type=int, default=5)
    query.add_argument("--all-copies", action="store_true")
    query.add_argument("--explain", action="store_true")
    review = commands.add_parser("review", help="合并两种排序的候选，生成本地复核页")
    review.add_argument("--file", type=Path, default=EXAMPLES)
    review.add_argument("--topics", type=Path, default=EXAMPLES.with_name("judgments.json"))
    review.add_argument("--depth", type=int, default=5)
    review.add_argument("--seed", type=int, default=42)
    review.add_argument("--out", type=Path, required=True)
    compare = commands.add_parser("evaluate", help="对照两种排序的前 k 条结果")
    compare.add_argument("--file", type=Path, default=EXAMPLES)
    compare.add_argument("--topics", type=Path)
    compare.add_argument("--proxy", action="store_true", help="用来源职类作代理标注，只检索正文")
    compare.add_argument("--k", type=int, default=5)
    compare.add_argument("--html", type=Path)
    compare.add_argument("--json", type=Path)
    web = commands.add_parser("serve", help="仅在本机提供只读检索接口")
    web.add_argument("--file", type=Path, default=EXAMPLES)
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            result = prepare(args.manifest, args.out, args.as_of, args.days)
            print(json.dumps(result, indent=2, ensure_ascii=False))
        elif args.command == "search":
            search(args)
        elif args.command == "serve":
            serve(args.file, args.file.resolve() == EXAMPLES.resolve())
        elif args.command == "review":
            if (args.out.suffix.lower() != ".html" or
                    args.out.resolve() in (args.file.resolve(), args.topics.resolve())):
                raise ValueError("请选择独立的 .html 输出文件")
            pool = create_pool(args.file, args.topics, args.depth, args.seed)
            pool["sample"] = args.file.resolve() == EXAMPLES.resolve()
            args.out.write_text(render_pool(pool), encoding="utf-8")
            pairs = sum(len(t["ids"]) for t in pool["topics"])
            print(f"已生成 {len(pool['topics'])} 组查询，共 {pairs} 项待复核。")
            print("页面内含岗位正文，请保留在本机。", args.out)
        elif args.command == "evaluate":
            topics = args.topics or EXAMPLES.with_name(
                "families.json" if args.proxy else "judgments.json"
            )
            for output, suffix in ((args.html, ".html"), (args.json, ".json")):
                if output and (output.suffix.lower() != suffix or
                               output.resolve() in (args.file.resolve(), topics.resolve())):
                    raise ValueError(f"请选择独立的 {suffix} 输出文件")
            result = evaluate(args.file, topics, proxy=args.proxy, k=args.k)
            print(json.dumps({k: v for k, v in result.items() if k != "topics"},
                             ensure_ascii=False, indent=2))
            if args.html:
                args.html.write_text(render(result), encoding="utf-8")
            if args.json:
                args.json.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n",
                                     encoding="utf-8")
    except (ValueError, KeyError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
