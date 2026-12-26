"""Inspect and switch the local search catalog. No HTTP mutation endpoints."""

from __future__ import annotations

import argparse
import json
import lzma
import sqlite3
import sys
from datetime import date
from pathlib import Path

from .batches import Catalog, FIELD_NAMES, Plan, today
from .radar import DEFAULT_HOME, Release, download, latest

KINDS = {"added": "新增", "updated": "内容变化", "removed": "退出"}
ERRORS = (OSError, sqlite3.Error, ValueError, KeyError, TypeError, lzma.LZMAError)


def clean(s: str):
    return " ".join("".join(ch for ch in s if ch.isprintable()).split())[:100]


def headline(batch):
    return (f"{batch['id']}  基准日 {batch['asOf']} · {batch['days']} 天 · "
            f"{batch['total']:,} 条 · 最近观察 {batch['latest']}")


def status(store: Catalog, *, structured=False):
    revision, active = store.active()
    batches = store.batches()
    if structured:
        print(json.dumps({"revision": revision, "active": active, "batches": batches,
                          "history": store.history()}, ensure_ascii=False, indent=2))
        return
    print(f"本机岗位库 · 修订号 {revision} · 只影响本机检索")
    if not active:
        print("未启用日常批次。原有实验文件和示例仍可使用。")
    for batch in batches:
        print("当前 " if active == batch["id"] else "     ", headline(batch))
    for item in store.history():
        s = item["summary"]
        if s.get("recovery"):
            print(f"  #{item['revision']}  {item['at']}  损坏后恢复 {item['id']}，差异不可用")
            continue
        label = "恢复" if item["action"] == "rollback" else "启用"
        print(f"  #{item['revision']}  {item['at']}  {label} {item['id']}  "
              f"新增 {s['added']:,} · 内容变化 {s['updated']:,} · 退出 {s['removed']:,}")


def check(store: Catalog, release: Release, as_of: date, days: int, *, structured=False):
    """Compare release metadata only. A change of date can change eligibility."""
    revision, active = store.active()
    batches = store.batches()
    current = next((m for m in batches if m["id"] == active), None)
    matches = [m for m in batches if m["manifest"] == release.name
               and m["asOf"] == as_of.isoformat() and m["days"] == days]
    # Different processing versions can yield distinct batches for the same inputs.
    saved = matches[0]["id"] if len(matches) == 1 else None
    if len(matches) > 1:
        state, tip = "ambiguous", "同一清单有多个处理结果，请重新筛选并核对。"
    elif saved and saved == active:
        state, tip = "current", "已启用这份清单，基准日和观察天数相同。"
    elif saved:
        state, tip = "saved", "本机已保存对应批次，可预览后决定是否启用。"
    elif current and current["manifest"] == release.name:
        state, tip = "window", "来源清单未变，但基准日或观察天数不同，需要重新筛选。"
    elif current:
        state, tip = "different", "当前批次与发布页清单不同，请获取并预览变化。"
    else:
        state, tip = "empty", "本机尚未启用日常批次。"
    if structured:
        print(json.dumps({
            "state": state, "revision": revision, "active": active, "saved": saved,
            "manifest": release.name, "published": release.published.isoformat(),
            "asOf": as_of.isoformat(), "days": days,
        }, ensure_ascii=False, indent=2))
    else:
        print(f"Job Radar · {release.generation} · 清单发布于 {release.published.isoformat()}")
        print(f"按 {as_of} 回看 {days} 天。{tip}", flush=True)
    return saved


def examples(plan: Plan, kind: str, limit: int):
    count = 0
    for item in plan.changes:
        if item.state != kind:
            continue
        job = item.job
        print(KINDS[kind], clean(job.company), clean(job.title), clean(job.id),
              item.reason or "、".join(FIELD_NAMES[k] for k in item.fields))
        count += 1
        if count >= limit:
            break


def display(store: Catalog, plan: Plan, kind="", limit=5, *, rollback=False):
    meta = next(m for m in store.batches() if m["id"] == plan.target)
    print("候选", headline(meta))
    print(f"来源 Job Radar · {meta['generation']} · {meta['interns']:,} 条实习 · "
          f"{meta['unknownDeadline']:,} 条未注明截止日")
    info = plan.summary
    if info.get("recovery"):
        print(f"当前修订号 {plan.revision} · 原批次损坏，无法统计差异。将从完整的历史批次恢复。")
        return
    print(f"当前修订号 {plan.revision} · {info['before']:,} → {info['total']:,} 条")
    print(f"新增 {info['added']:,} · 内容变化 {info['updated']:,} · "
          f"仅观察时间变化 {info['observed']:,} · 未变 {info['same']:,} · 退出 {info['removed']:,}")
    if info["fields"]:
        print("变更字段（可重复）", "、".join(
            f"{FIELD_NAMES[k]} {v:,}" for k, v in sorted(info["fields"].items())))
    if info["reasons"]:
        print("退出原因", "、".join(f"{k} {v:,}" for k, v in info["reasons"].items()))
        print("退出本批不一定代表招聘结束，请核对来源原文。")
    if plan.large_removal:
        print("注意，本次退出超过原批次的四分之一。")
    if kind:
        examples(plan, kind, limit)
    if plan.target == plan.previous:
        print("该批次已启用。")
    elif rollback:
        print(f"恢复参数为 rollback {plan.target} --expect {plan.revision}")
    elif info.get("older"):
        print("该批次的日期早于当前版本，只有曾经启用过的批次可以通过 rollback 恢复。")
    else:
        print(f"启用前请核对上面的变化。命令参数为 publish {plan.target} --expect {plan.revision}")


def build(store: Catalog, manifest: Path | None, as_of: date, days: int, *, reuse=False):
    if manifest is None:
        release = latest()
        if reuse:
            saved = check(store, release, as_of, days)
            if saved:
                print("校验已保存的岗位批次，跳过重复下载和筛选。", flush=True)
                return store.preview(saved)
        else:
            print("已找到发布清单", release.name, release.published.isoformat(), flush=True)
        manifest = download(release, store.home / "downloads")
    print("正在核对来源、筛选岗位并与当前版本比较…", flush=True)
    key = store.stage(manifest, as_of, days)
    return store.preview(key)


def activate(store, key, revision, *, rollback=False, allow=False):
    print("核对修订号并试建检索索引，完成前可继续使用原批次。", flush=True)
    rev = store.activate(key, revision, rollback=rollback, allow_large_removal=allow)
    if rev == revision:
        print("该批次已经启用，本次没有修改。")
    else:
        print(f"已切换到 {key}，当前修订号 {rev}。")
        print("请在本机检索页点「刷新批次」。首次启用后请重启检索服务。")


def manage(store: Catalog):
    status(store)
    print("\n1  从 Job Radar 获取最新批次并预览\n2  预览已保存的批次\n3  恢复已启用过的批次"
          "\n4  仅检查发布页是否有变化，不下载岗位")
    print("下载前请核对数据来源与使用范围。真实岗位只保存在本机。")
    action = input("选择操作，按回车退出 > ").strip()
    if action == "4":
        check(store, latest(), today(), 7)
        return
    if action not in ("1", "2", "3"):
        return
    if action == "1":
        plan = build(store, None, today(), 7, reuse=True)
    else:
        batches = store.batches()
        for n, batch in enumerate(batches, 1):
            print(n, headline(batch))
        choice = input("输入批次序号，按回车取消 > ").strip()
        if not choice.isdecimal() or not 1 <= int(choice) <= len(batches):
            return
        plan = store.preview(batches[int(choice) - 1]["id"], rollback=action == "3")
    display(store, plan, rollback=action == "3")
    if plan.previous == plan.target or (action != "3" and plan.summary.get("older")):
        return
    confirm = "ROLLBACK" if action == "3" else "REPLACE" if plan.large_removal else "YES"
    hint = "输入 ? 查看各类前 5 条，" if plan.changes else ""
    answer = input(f"{hint}输入 {confirm} 确认切换，按回车取消 > ").strip()
    if answer == "?" and plan.changes:
        for kind in KINDS:
            examples(plan, kind, 5)
        answer = input(f"输入 {confirm} 确认切换，按回车取消 > ").strip()
    if answer == confirm:
        activate(store, plan.target, plan.revision, rollback=action == "3", allow=confirm == "REPLACE")
    else:
        print("已取消切换，当前批次保持不变。")


def main():
    parser = argparse.ArgumentParser(description="管理本机岗位批次，独立于课程实验文件和应用数据库")
    parser.add_argument("--home", type=Path, default=DEFAULT_HOME, help="私有数据目录")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("manage", help="交互式检查、更新或恢复")
    for cmd, hint in (("status", "当前修订号、各批次及最近 10 条切换记录"),
                      ("check", "仅对照发布页和本机批次，不下载岗位")):
        info = commands.add_parser(cmd, help=hint)
        info.add_argument("--json", action="store_true", help="输出结构化摘要，不含岗位原文")
    stage = commands.add_parser("stage", help="保存候选批次，不切换检索数据")
    source = stage.add_mutually_exclusive_group(required=True)
    source.add_argument("--latest", action="store_true", help="从官方发布页下载最新清单和文件")
    source.add_argument("--manifest", type=Path, help="已下载且保留原名的本地清单")
    stage.add_argument("--as-of", type=date.fromisoformat, default=today(), help="基准日，默认北京时间今天")
    stage.add_argument("--days", type=int, default=7, help="观察期天数，默认 7")
    diff = commands.add_parser("diff", help="与当前批次比较，可选本机明细")
    diff.add_argument("batch")
    diff.add_argument("--kind", choices=KINDS)
    diff.add_argument("--limit", type=int, default=5)
    for option, hint in (("publish", "启用已预览的候选批次"), ("rollback", "恢复已使用过的批次")):
        change = commands.add_parser(option, help=hint)
        change.add_argument("batch")
        change.add_argument("--expect", type=int, required=True, help="刚预览时的修订号")
        if option == "publish":
            change.add_argument("--allow-large-removal", action="store_true",
                                help="已核对并允许超过四分之一的岗位退出")
    args = parser.parse_args()
    store = Catalog(args.home)
    try:
        if args.command == "manage":
            manage(store)
        elif args.command == "status":
            status(store, structured=args.json)
        elif args.command == "check":
            check(store, latest(), today(), 7, structured=args.json)
        elif args.command == "stage":
            display(store, build(store, args.manifest, args.as_of, args.days))
        elif args.command == "diff":
            if args.limit < 1:
                raise ValueError("明细条数必须为正数")
            display(store, store.preview(args.batch), args.kind, args.limit)
        else:
            activate(store, args.batch, args.expect, rollback=args.command == "rollback",
                     allow=getattr(args, "allow_large_removal", False))
    except ERRORS as exc:
        print(f"操作失败。{exc}", file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print("\n已中断。用 status 核对当前版本。", file=sys.stderr)
        return 130
    return 0


if __name__ == "__main__":
    sys.exit(main())
