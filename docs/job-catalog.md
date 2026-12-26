# 本机岗位数据管理

日常检索与人工评测分别使用独立数据。批次管理只写入本机私有目录，保留原有 `tech.jsonl`、复核文件、应用 MySQL、虚构示例和投递记录。它不提供远程管理接口，不在后台定时下载。

## 在 Windows 上更新

需要 Python 3.11 或更高版本。下载前请查看 [Job Radar 发布页](https://github.com/lijiaqi-AI-Product-Manager/job_radar/releases/tag/data-latest)和[数据使用说明](https://github.com/lijiaqi-AI-Product-Manager/job_radar/blob/main/docs/DATA-LICENSE.md)，核实数据的适用范围。不要把招聘原文或本机岗位库推送到 GitHub。

1. 双击根目录的 [Manage-JobData.cmd](../Manage-JobData.cmd)，选 `1`，获取最新批次。只访问公开发布文件，无需提供账号或密钥。
2. 查看基准日、最近观察日、数量变化和退出原因。按回车即可只保存候选批次。选 `2` 可以再次查看已保存的候选。
3. 确定使用后输入 `YES`。当超过四分之一的原有岗位退出时，程序额外要求输入 `REPLACE`，建议先核对日期、观察天数和来源采集情况。这个比例是程序的防误操作设置。
4. 需要恢复时，重新打开工具，选 `3`，选择曾经启用的批次，核对后输入 `ROLLBACK`。恢复也会增加一条切换记录。岗位的实际有效性仍需到招聘原文确认。

## 切换本机检索数据

[Start-JobSearch.cmd](../Start-JobSearch.cmd) 和 [Start-JobFitLab.cmd](../Start-JobFitLab.cmd) 默认读取已启用的日常批次。如果还没有启用过批次，则沿用 `data/private/tech.jsonl`，没有文件时使用示例。首次从固定文件改用批次库需要重启检索服务。显式传入 `demo` 始终使用虚构示例，课程评测与自动回放不读取日常批次。

使用日常批次后，重新进入「本机检索」会检查版本。服务器只在收到本机页面的 `GET /meta` 时按需重建索引。重建期间查询仍可使用原索引，重建失败时保留原结果并返回失败标记。新版就绪后，旧版的分页、同组岗位和排名对照请求会收到 409，请刷新后重新搜索。不同版本不会拼在同一页。

日常检索按北京时间过滤已过截止日的岗位，截止当天保留。日期未知的岗位仍可查，页面单列数量。检索索引统计以原批次为准，过期过滤只改变候选集。固定文件实验不做当前日期过滤。若最近一次观察已超过本批的观察窗口，请获取新批次或回到来源核对。

## 命令行

在 `jobfit-retrieval` 目录下执行。每次重做实验前，可以在 `catalog` 后、子命令前加 `--home ../datasets/another-catalog` 指向独立的私有目录。

```sh
python -m jobfit_ir.catalog status
python -m jobfit_ir.catalog stage --latest
python -m jobfit_ir.catalog status --json
python -m jobfit_ir serve --daily
```

`stage` 不改变已启用的批次。默认按北京时间今天和过去六个自然日筛选技术校招及实习。也可以离线指定[已经核验的本地文件](../jobfit-retrieval/README.md#获取一批数据)。指定目录的检索服务使用 `python -m jobfit_ir serve --catalog ../datasets/another-catalog`。请将下面的占位符换为实际文件名、候选编号和当前修订号。

```sh
python -m jobfit_ir.catalog stage --manifest ../data/private/radar/MANIFEST_NAME --as-of 2026-12-22 --days 7
python -m jobfit_ir.catalog diff BATCH_ID --kind updated --limit 10
python -m jobfit_ir.catalog diff BATCH_ID --kind removed --limit 10
python -m jobfit_ir.catalog publish BATCH_ID --expect REVISION
python -m jobfit_ir.catalog rollback EARLIER_BATCH_ID --expect CURRENT_REVISION
```

- 本地清单需要保留来源的 `manifest-批次-摘要.json` 文件名，两个压缩文件放在同一个目录。日期按当地北京时间取值。手工挑选的清单也必须来自可信来源。
- 预览以来源岗位 ID 为单位。新出现的 ID 计入新增。标题、正文、链接、城市、截止日等变化计为内容变化，同一岗位只计一次。若仅观察时间或正文采集时间变化则单独统计。岗位改用新 ID 时，可能表现为旧 ID 退出和新 ID 加入。
- 退出按筛选的第一条命中原因归类，包括标记关闭、最近采集缺席、窗口外、过期、缺少来源、缺正文、去重或本次技术校招与实习范围内未见该 ID。只有来源的关闭标记可以直接计作“已标记关闭”。没有截止日的岗位单列计数。
- `diff --kind added|updated|removed` 会在本机显示岗位明细，默认最多五条。共享屏幕或记录日志时注意隐藏这些内容。`status --json` 只输出批次信息和统计。
- 发布需要刚才预览的修订号。修订号变化时，请重新运行 `diff`。大批退出需在核对后另加 `--allow-large-removal`。基准日或最近观察日倒退时只能用 `rollback` 恢复已启用过的批次。

## 存储、校验和故障处理

默认目录为 `data/private/job-catalog/`。`downloads/` 保存按摘要命名的下载缓存。`catalog.sqlite` 保留压缩后的完整批次、排除原因及切换历史。`status` 显示所有批次和最近十次操作。相同清单、日期、筛选条件和处理结果共用一个批次。再次启用当前批次不会增加修订号。

程序校验来源文件的长度与摘要，检验正文流头尾、正文引用和筛选计数。在新事务提交前完成索引试建并再次检查修订号，避免并发切换覆盖彼此。网络失败、空批次、校验错误或索引构建失败不会切换数据。上游暂不可用时可保留当前版本，稍后重试或使用完整的离线清单。

每批记录保存为不可变内容，读取时重新校验。若活动批次正文损坏但 SQLite 仍可读，可从已验证的历史批次恢复，记录中会注明差异不可用。批次历史不能替代异盘备份，建议在没有更新任务时备份整个私有目录。服务端没有自动发布招聘内容的步骤。
