# JobFit 岗位检索实验

这是一个可选的 Python 3.11+ 模块，标准库即可运行。它不会连接应用数据库、读取简历、登录招聘平台或代为投递。以下命令在 `jobfit-retrieval` 目录下运行。

```sh
python -m unittest discover -s tests -v
```

[公开样本](examples/jobs.jsonl) 是 JobFit 演示库中的 24 条虚构岗位，只用于跑通流程和回归测试。每行一条 JSON，字段见 [Job](jobfit_ir/corpus.py)。其中 duties 是职责，requirements 是要求，cities 是可选城市列表。family 是来源给出的职类，适合单独留作分析。

## 用自己的快照做实验

可选输入为 [Job Radar 官方发布页](https://github.com/lijiaqi-AI-Product-Manager/job_radar/releases/tag/data-latest) 的 v1 清单、同代 jobs.db.gz 和清单中 variants.text_stream 对应的 jd_text.rows.jsonl.xz。保留两个压缩文件的原文件名，放在同一目录。只从可信来源获取清单，文件哈希只能校验它们与清单一致。请先阅读 [数据使用说明](https://github.com/lijiaqi-AI-Product-Manager/job_radar/blob/main/docs/DATA-LICENSE.md)，确认有权使用相应内容。第三方招聘信息不随本仓库分发。

将所选清单保存为 `../data/private/radar/manifest.json`，下例的日期请换成该快照的研究基准日。

```sh
python -m jobfit_ir prepare ../data/private/radar/manifest.json --as-of 2026-12-22 --days 7 --out ../data/private/tech.jsonl
```

导入命令打印各环节计数。成功后原子替换指定 JSONL 文件，建议不同批次使用不同文件名。所有真实输入和输出请保存在已忽略的 `data/private/` 或 `datasets/` 目录。

1. 检查大小、SHA-256 和正文版本。岗位库解压到临时目录，以 SQLite 只读模式进行查询。按岗位 ID 从两遍顺序扫描的压缩文本流提取职责和要求，核对尾部计数。
2. 保留来源标为技术的校招与实习，排除标记关闭、连续采集缺席、超出观察窗口、截止日已过、缺少名称或有效 HTTPS 来源的行。窗口按北京时间计算，含基准日和此前六个自然日。截止当天保留，空截止日表示未知。
3. 正文缺失、正文时间晚于基准日或职责与要求合计不足 60 个字符的记录不进入语料。链接相同，或公司、职位、类型、城市和正文规范化后全部相同的记录，仅保留最近观察的一条，同一时刻按来源 ID 决定。
4. 保留 `seen`（岗位表最后观察时间）、`text_seen`（正文时间）、`deadline` 和原链接。缺城市不补推，跨城市同文案可能仍有多条。快照有延迟，来源分类也可能有误，窗口过滤无法保证岗位仍可投递。申请前请核对招聘单位原文。
