import argparse
import json
import sqlite3
from datetime import date
from pathlib import Path

from .prepare import prepare
from .batches import Catalog
from .radar import DEFAULT_HOME
from .corpus import load
from .search import Index, MODELS, PAIRED_MODELS
from .evaluate import evaluate
from .report import render
from .replay import freeze_pool, replay
from .review import create_pool, create_supplement, read_json, render_pool
from .server import serve
from .study import freeze, study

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


def run_experiment(args):
    human = args.command == "replay"
    supplement = getattr(args, "supplement", None)
    if args.features and (args.topics or args.save_features or supplement
                          or getattr(args, "include_bm25", False) or getattr(args, "body_audit", False)):
        raise ValueError("重算只使用数值文件中已有的查询、标注和算法")
    if human and args.file and not args.topics:
        raise ValueError("导出人工复核特征需要 --topics 指向已完成的复核文件")
    topics = args.topics or EXAMPLES.with_name("families.json")
    paths = {p.resolve() for p in (args.file, args.features, topics, supplement) if p}
    for output, suffix in ((args.save_features, ".json"), (args.json, ".json"), (args.html, ".html")):
        if output is None:
            continue
        if (output.suffix.lower() != suffix or output.resolve() in paths
                or output.exists() and any(p.exists() and output.samefile(p) for p in paths)):
            raise ValueError(f"请指定独立的 {suffix} 输出文件")
        paths.add(output.resolve())
    if args.features:
        counts = read_json(args.features)
    elif human:
        counts = freeze_pool(args.file, topics, sample=args.file.resolve() == EXAMPLES.resolve(),
                             audit_bodies=args.body_audit, include_bm25=args.include_bm25,
                             supplement=supplement)
    else:
        counts = freeze(args.file, topics)
    result = replay(counts, args.k) if human else study(counts, args.k)
    if args.save_features:
        args.save_features.write_text(json.dumps(counts, ensure_ascii=False,
                                                 separators=(",", ":")) + "\n",
                                      encoding="utf-8", newline="\n")
    if args.json:
        args.json.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n",
                             encoding="utf-8", newline="\n")
    if args.html:
        args.html.write_text(render(result, study=not human), encoding="utf-8", newline="\n")
    if human:
        label = "虚构样本" if result["sample"] else "候选复核"
        print(f"{label} · {result['documents']} 条全字段记录 · {result['assessed']} 项判断")
    else:
        print(f"职类代理评测 · {result['documents']} 份去重正文 · {len(result['topics'])} 个查询")
    print("截断位置    模型          P@k    nDCG@k    MRR@k")
    by_cutoff = {str(args.k): result["mean"]} if human else result["mean"]
    for n, models in by_cutoff.items():
        for model, values in models.items():
            print(f"{n:>5s}       {model:<8}  {values['precision']:.4f}   "
                  f"{values['ndcg']:.4f}    {values['mrr']:.4f}")
    print("固定查询特征摘要", result["feature_sha256"])
    if "body_audit" in result:
        print("各查询前 k 名内统计不同正文，不补位")
        for model, counts in result["body_audit"]["totals"].items():
            print(f"{model:<8}  总计 {counts['all_bodies']}  至少 1 分 {counts['relevant_bodies']}"
                  f"  仅 2 分 {counts['high_bodies']}")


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
    extra = commands.add_parser("supplement", help="只复核普通 BM25 新增的候选")
    extra.add_argument("--file", type=Path, default=EXAMPLES)
    extra.add_argument("--topics", type=Path, required=True, help="已完成的原始双模型复核导出")
    extra.add_argument("--seed", type=int, default=42)
    extra.add_argument("--out", type=Path, required=True, help="新的补充复核网页")
    compare = commands.add_parser("evaluate", help="对照两种排序的前 k 条结果")
    compare.add_argument("--file", type=Path, default=EXAMPLES)
    compare.add_argument("--topics", type=Path)
    compare.add_argument("--proxy", action="store_true", help="用来源职类作代理标注，只检索正文")
    compare.add_argument("--family-audit", action="store_true", help="完成候选复核后核对来源职类与打分")
    compare.add_argument("--k", type=int, default=5)
    compare.add_argument("--html", type=Path)
    compare.add_argument("--json", type=Path)
    for command, description, hint in (
        ("study", "用固定查询比较余弦、BM25 和 BM25F", "查询主题，名称需对应职类"),
        ("replay", "导出或重算全字段人工复核实验", "完整的复核导出文件"),
    ):
        experiment = commands.add_parser(command, help=description)
        inputs = experiment.add_mutually_exclusive_group(required=True)
        inputs.add_argument("--file", type=Path, help="原始岗位 JSONL 文件")
        inputs.add_argument("--features", type=Path, help="从已导出的数值特征重算")
        experiment.add_argument("--topics", type=Path, help=hint)
        if command == "replay":
            experiment.add_argument("--body-audit", action="store_true",
                                    help="保存同一查询下的重复正文分组并统计已显示的不同正文")
            experiment.add_argument("--include-bm25", action="store_true",
                                    help="原复核已覆盖全部候选时加算普通 BM25")
            experiment.add_argument("--supplement", type=Path, help="用完整补评文件加入普通 BM25")
        experiment.add_argument("--save-features", type=Path, help="保存查询词频和长度等数值")
        experiment.add_argument("--k", type=int, default=5, help="保留每种模型前 k 名的详细证据")
        experiment.add_argument("--json", type=Path, help="导出指标和分项得分")
        experiment.add_argument("--html", type=Path, help="生成可离线查看的排名对照和逐词得分页")
    web = commands.add_parser("serve", help="仅在本机提供只读检索接口")
    data = web.add_mutually_exclusive_group()
    data.add_argument("--file", type=Path, default=EXAMPLES)
    data.add_argument("--catalog", type=Path, metavar="DIR", help="使用指定批次库的已启用数据")
    data.add_argument("--daily", action="store_true", help="日常批次优先，未启用时使用实验文件或示例")
    web.add_argument("--port", type=int, choices=(8765, 8766), default=8765,
                     help="默认 8765，开发时可用 8766 并行验证另一个索引")
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            result = prepare(args.manifest, args.out, args.as_of, args.days)
            print(json.dumps(result, indent=2, ensure_ascii=False))
        elif args.command == "search":
            search(args)
        elif args.command == "serve":
            if args.catalog:
                serve(Catalog(args.catalog), False, args.port)
            elif args.daily and Catalog().active()[1]:
                serve(Catalog(), False, args.port)
            else:
                legacy = DEFAULT_HOME.parent / "tech.jsonl"
                source = legacy if args.daily and legacy.is_file() else args.file
                serve(source, source.resolve() == EXAMPLES.resolve(), args.port)
        elif args.command in ("study", "replay"):
            run_experiment(args)
        elif args.command == "supplement":
            if args.out.suffix.lower() != ".html" or args.out.exists():
                raise ValueError("请为补充复核指定新的 .html 文件，以免覆盖原页")
            pool = create_supplement(args.file, args.topics, args.seed)
            if pool is None:
                print("全部候选均已复核，无需新页面。可用 replay --include-bm25 复算。")
                return
            pool["sample"] = args.file.resolve() == EXAMPLES.resolve()
            with args.out.open("x", encoding="utf-8", newline="\n") as dest:
                dest.write(render_pool(pool))
            pairs = sum(len(t["ids"]) for t in pool["topics"])
            print(f"新增 {len(pool['topics'])} 组，共 {pairs} 项。原有判断保留。")
            print("补充页含岗位正文，请保留在本机。", args.out)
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
            result = evaluate(args.file, topics, proxy=args.proxy, k=args.k, audit=args.family_audit)
            if args.file.resolve() == EXAMPLES.resolve():
                result["sample"] = True
            print(json.dumps({k: v for k, v in result.items() if k != "topics"},
                             ensure_ascii=False, indent=2))
            if args.html:
                args.html.write_text(render(result), encoding="utf-8")
            if args.json:
                args.json.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n",
                                     encoding="utf-8")
    except (ValueError, KeyError, OSError, sqlite3.Error) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
