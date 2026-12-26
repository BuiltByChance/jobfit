# JobFit 岗位检索实验

检索和排序使用 Python 3.11+ 标准库。把已启用的岗位批次转换为精简快照还需 Node.js 24，供[技能提取器](../jobfit-frontend/scripts/board-skills.mjs)运行。检索模块不会连接应用数据库、读取简历、登录招聘平台或代为投递。以下命令在 `jobfit-retrieval` 目录下运行。

**在「岗位发现」使用 BM25F**　构建 Web JAR 后，运行 `python discovery.py demo --active`。要使用已配置的 MySQL 应用库，可将 `demo` 换为 `mysql`。[启动器](discovery.py)从已启用的批次导出一份临时精简文件，供 Java 应用和本机[排序服务](jobfit_ir/ranker.py)共同读取。也可通过 `JOBFIT_BOARD_FILE` 指定事先导出的文件。退出应用时排序服务一并关闭。

[站内检索](../jobfit-backend/README.md#岗位发现的两种检索方式)对精简快照中的职位、公司、技能、方向与条件、城市建立索引。[本机检索](../docs/job-catalog.md)则能使用原始职责和要求。两者共用 [Index](jobfit_ir/search.py)，同一关键词的命中数量与排名可能不同。

日常更新使用[岗位批次管理](../docs/job-catalog.md)，Windows 可双击 [Manage-JobData.cmd](../Manage-JobData.cmd)。可以先核对变化再启用，或恢复之前的批次。原有实验仍使用选定的固定文件。

```sh
python -m unittest discover -s tests -v
```

[公开样本](examples/jobs.jsonl) 是 JobFit 演示库中的 24 条虚构岗位，只用于跑通流程和回归测试。每行一条 JSON，字段见 [Job](jobfit_ir/corpus.py)。其中 duties 是职责，requirements 是要求，cities 是可选城市列表。family 是来源给出的职类，适合单独留作分析。

## 对照三种排序

```sh
python -m jobfit_ir search "Java 后端 Spring Boot" --explain --limit 3
python -m jobfit_ir search "Java 后端 Spring Boot" --model all --explain --limit 3
python -m jobfit_ir search "React TypeScript" --city 广州 --kind 实习 --title 前端 --file ../data/private/tech.jsonl
```

前两条命令直接使用仓库样本，最后一条需要先准备私有文件。默认的 `--model both` 保留 TF-IDF 余弦和 BM25F 两种结果。`--model all` 加入合并字段的 BM25，也可以分别指定 `cosine`、`bm25` 或 `bm25f`。不同模型的分数只在各自列表内部排序。岗位检索分和 Web 应用的简历匹配百分比也有不同含义。

- 查询和文档先统一全半角及大小写，英文以完整技术词为单位，保留 C++、C#、.NET 等。JS 与 JavaScript、K8s 与 Kubernetes 等归并，Java 与 JavaScript 分开。连续中文取相邻两字，单个汉字和纯数字忽略。查询词去重后按任一命中召回，未收录词会列出。
- 城市、招聘类型和最低学历支持精确筛选。用 `--title` 要求职位名命中给出的全部分词。默认将同公司同正文的结果折叠为得分最高的一条，使用 `--all-copies` 保留原始记录。相同得分按岗位 ID 排序。
- [倒排索引与算分](jobfit_ir/search.py) 从原始字段词频开始计算，词典统计基于整个索引，筛选只控制候选集。加 `--explain` 查看命中字段、原始次数、包含该词的文档数 DF、逆文档频率 IDF、调整后词频和每词得分。每词贡献之和等于该岗位总分，显示时会四舍五入。

### 评分约定

基线是 [向量空间模型](https://nlp.stanford.edu/IR-book/pdf/irbookonlinereading.pdf#page=165)。合并各字段的次数 f，非零词的权重为 `(1 + ln f) × (1 + ln((N+1)/(DF+1)))`。查询只计每个已知词一次。用查询向量和文档向量的点积除以两者的欧氏长度。

BM25 与 [BM25F 多字段检索](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/sp0237-svore.pdf) 共用 IDF 和饱和函数。每个命中词贡献 `ln(1 + (N − DF + 0.5)/(DF + 0.5)) × 2.2F/(1.2+F)`。两者的区别在于如何得到调整词频 F。

- **BM25** 将参与检索的字段合并计数，`F = f / (0.35 + 0.65 × 总长度 / 平均总长度)`。把一次 Java 从职责移到等长的要求字段，其他条件不变时得分相同。
- **BM25F** 将各字段的 `w × f / (1 − b + b × 字段长度 / 平均字段长度)` 相加。字段权重为一组待验证的初值，没有通过测试集调参。

在相同数据与查询上比较 BM25 与 BM25F，可以考察分字段归一化和加权的合并影响。单独比较余弦和 BM25F 无法区分这些影响和换用不同检索公式的影响。已有的两模型复核页仍按原来的两种排名生成，避免额外候选影响已保存的进度。

| 字段 | 职位名 | 公司 | 技能列表 | 任职要求 | 岗位职责 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 权重 w | 3.0 | 1.5 | 2.5 | 1.8 | 1.0 |
| 长度归一系数 b | 0.30 | 0.10 | 0.35 | 0.65 | 0.65 |

## 启动本机只读接口

在项目根目录执行 `Start-JobSearch.cmd`，优先读取[已启用的批次](../docs/job-catalog.md)，其次选取 `data/private/tech.jsonl`。传入 `demo` 或两者都没有时使用演示样本。在本模块内运行 `python -m jobfit_ir serve` 也可启动演示，用 `--file` 指定自己的 JSONL。构建索引后仅监听 127.0.0.1 的 8765 端口，按 Ctrl+C 退出。

接口只接受来自 HTTP 本机 JobFit 页面（127.0.0.1 或 localhost 的 5173、8080 端口）的浏览器请求。按来源检查只限制浏览器读取，无法隔离本机其他进程。请仅在可信电脑使用，不要将 8765 暴露到公网或反向代理。

另有[独立预览入口](../Start-JobFitLab.cmd)，可同时启动 Web 和检索服务。构建 JAR 后，在本目录运行 `python preview.py --demo` 即可验证多城市虚构样本。预览的 18765 检索接口只供 `http://127.0.0.1:18082` 页面访问，常规 8765 和开发 8766 仍使用上面的来源限制。预览用单独的 H2 库，加 `--memory` 可以退出即清空。省略 `--demo` 时优先加载已启用的批次，再尝试原来的固定快照。

- GET `/meta` 返回记录数、筛选项、可用模型和是否支持名次对照。`openings: true` 表示可以按组查看原始岗位。
- POST `/search` 接受 JSON 中的 query、title、city、kind、degree、model、page，每页 8 条。`candidates` 为筛选后的候选数，`matched_records` 为其中命中查询词的记录数，`matches` 为合并后的组数。每条结果的 `group_size` 包括列表中的代表岗位。
- POST `/openings` 使用同一条查询、模型和筛选条件，另传列表中代表岗位的 `jobId`。`page` 从 1 开始，按组内得分及岗位 ID 的顺序每页返回至多 8 条，`total` 是全组命中的记录数。原文链接、工作城市、招聘类型和得分明细均取各条记录自身。代表岗位已改变或页码不存在时返回 400，请更新列表。
- POST `/compare` 接受相同的 query、title、city、kind、degree 和已选岗位的 jobId。返回三种排序在全部筛选结果中的名次及该岗位的得分明细，既不需要简历，也不返回其他岗位的正文。岗位没有命中或不符合条件时返回 400。

同公司同正文的记录在结果列表中只显示排序最高的一条。先按城市、招聘类型、学历和职位名筛选，再从命中查询的记录中分组，展开时仍用全库词频统计。分组忽略正文里的标题行、列表符号和空白。文案相同的岗位可能来自不同城市和批次，记录数不能代表招聘名额。若某算法选择了另一条作为代表，当前岗位在该算法下没有独立名次。`rank` 为 null，`group_rank` 表示这组记录的位置，得分和证据仍来自当前岗位。人工评测沿用未合并的原始顺序。

### 并行验证本机索引

如果已有一个 8765 服务在运行，可将另一个索引交给开发版独立验证。在 `jobfit-retrieval` 目录运行 `python -m jobfit_ir serve --port 8766`。如需使用本地语料，追加 `--file ../data/private/tech.jsonl`。另开 PowerShell，在 `jobfit-frontend` 目录执行以下两行，访问 [5173 开发页](http://127.0.0.1:5173/#/lab)。

```powershell
$env:VITE_JOBFIT_LAB_PORT = '8766'
pnpm dev
```

该开关只支持 Vite 开发进程中的 8766，其他值和打包版都使用 8765。前端不尝试自动发现端口，也不会在两个索引之间发送同一查询。结束开发时在对应的服务窗口按 Ctrl+C。

## 比较并复核排序

```sh
python -m jobfit_ir evaluate --k 5 --html sample.html
python -m jobfit_ir evaluate --proxy --file ../data/private/tech.jsonl --html ../data/private/compare.html --json ../data/private/compare.json
```

第一条使用 [示范标注](examples/judgments.json) 和 24 条虚构岗位。这组 AI 辅助编写的用例只验证程序。可用 `--topics` 指定自己的标注文件，搭配 `--file` 使用同一套岗位 ID。每个主题写明 name、query 和 grades。按不相关、部分相关、高度相关分别赋 0、1、2，未列出的记录视为 0。因此在真实评估中应先定评价标准，合并两种方法的候选并打乱顺序，独立复核候选。若只标注了候选池，需说明池外相关文档未知。

第二条用来源的职类做**代理标注**。[12 组查询](examples/families.json) 各指定一种目标职类，不读取人工打分。先忽略空正文和无职类记录，再合并去掉列表序号、标题等格式差异后相同的正文，剔除分类有冲突的组。只对职责与任职要求建立索引，显式隐藏职位名、技能列表、公司和职类，检索结束后以来源分类是否相同计 1 或 0。正文可能仍提到职类，来源分类也可能有误。相同技术可以用于多个岗位，跨类别的相关结果会被低估。不能把该分数当成用户满意度、人工标注结果或整体招聘质量。

每个主题计算三项指标后等权平均。P@k 为前 k 条中相关记录数除以 k，少于 k 条时缺失项按 0 计。nDCG@k 把第 r 名的增益 `2^等级 − 1` 除以 `log2(r + 1)`，累加后除以理想排序的同一结果。MRR@k 为各主题前 k 条中首个相关结果的名次倒数的平均值，未命中时记 0。全零标注的主题会报错。

导出的 HTML 可以离线切换指标、展开查看各名次的等级。JSON 和 HTML 包含查询、统计结果、名次等级及输入文件摘要。不要把私人查询写入公开文件。

## 固定查询下重算三种排序

同一查询的结果为什么会换位？`study` 使用与 `evaluate --proxy` 相同的正文、去重策略和职类判断，并添加 BM25 对照。下列前两条命令使用仓库的虚构样本。第一条从原文计算，第二条从数值特征重算。最后一条是本机快照示例。

```sh
python -m jobfit_ir study --file examples/jobs.jsonl --topics examples/body-queries.json --save-features counts.json --json scores.json
python -m jobfit_ir study --features counts.json --json replay.json --html study.html
python -m jobfit_ir study --file ../data/private/tech.jsonl --save-features ../data/private/counts.json --json ../data/private/study.json
```

默认比较前 1、3、5、10、20 名的 P、nDCG、MRR。用 `--k 7` 可以另加前 7 名，且为每种算法前 7 名的并集保留明细，默认保留前 5 名。每个主题中的 `details` 列出同一条记录在三种排序中的确切名次，包括跌到前 k 名之外的名次。用 `grade` 核对职类是否相同，用 `evidence` 核对词频、DF、IDF 和逐词贡献。只比较相同 k 下的结果，保留变差和没有变化的主题。

用浏览器打开 `study.html`，在 P、nDCG、MRR 三个指标之间切换，选择查看前几名。点任意主题和正文编号，就能看到同一份正文在三种算法下的名次、词频和逐词贡献。展开计算步骤可核查合并和分开归一化的差别。若要查看全部五个截断位置的逐条明细，生成 HTML 时加 `--k 20`。

### 验证文件保留什么

- `topics` 只含固定的职类名称与查询。每个主题至少要有一条属于该职类的正文。职类只用于结果评判。相同查询的词频与排序均不读取职类。
- `docs` 每行依次是职类序号、要求长度、职责长度及整个词表下的 TF-IDF 文档范数。职类从 1 开始，未列出的职类记为 0。行按原始岗位 ID 排序，打平时按行序确定名次。结果中的文档编号从 1 开始。
- `postings` 只保留查询词。每项是从 0 开始的文档行号及该词在要求、职责中的次数。未命中任何文档的词也保留空数组。重算时从这些数值重建倒排表、DF、IDF 和全部名次，不读取预存的分数。
- `feature_sha256` 用于检查数据损坏，另有原始语料与查询文件的摘要。导出不包含原始岗位 ID、公司、标题、职责、要求、联系方式字段或原文链接。查询和主题名本身会保留，避免输入私人内容。

这一格式只验证既定查询的计算，不能新增检索词，也不能凭它重新核对原文、分词或完整词表范数。从头验证需要原始快照，也可以用仓库的虚构样本逐步检查。实验原文与个人复核文件保存在本机。测试站单独挂载精简信息，真实岗位文件不随代码推送。

## 独立复核候选岗位

在 Windows 上双击项目根目录的 [Start-JobReview.cmd](../Start-JobReview.cmd)。脚本优先读取 `data/private/tech.jsonl` 并使用 12 个查询主题。缺少文件时改用 24 条虚构岗位。在浏览器里独立判断后下载 `jobfit-grades.json`，将该文件拖到启动脚本上即可生成评测图表。若已有真实数据，仍要体验虚构样本，可在仓库根目录运行 `Start-JobReview.cmd demo`，再运行 `Start-JobReview.cmd demo "标注文件的路径"`。

跨平台也可在 `jobfit-retrieval` 目录执行以下命令。先生成页面，完成判断后再运行第二条。这里假设已经将完成的标注文件放在 `data/private/` 下。

```sh
python -m jobfit_ir review --file ../data/private/tech.jsonl --topics examples/families.json --depth 5 --seed 20261222 --out ../data/private/review.html
python -m jobfit_ir evaluate --file ../data/private/tech.jsonl --topics ../data/private/jobfit-grades.json --k 5 --html ../data/private/review-scores.html --json ../data/private/review-scores.json
```

1. **先定目标。** 查询文件是 JSON 数组，每项需有唯一的 `name` 和非空的 `query`，可以写 `intent` 说明要找的任务及不相关情形。生成页面时忽略输入中的参考等级。可自行增加不同场景，或在实验前确定评分细则。
2. **合并与打乱。** 对每个查询取两种算法各自的前 `depth` 条结果，按同一岗位 ID 合并，再按随机种子打乱。页面不显示算法名、得分、名次或来源职类。相同内容但不同 ID 的岗位可能重复。此模式检索标题、公司、技能和正文，不折叠副本，与仅使用正文的职类代理实验口径不同。
3. **逐条判断。** 0 表示不相关，1 表示部分相关，2 表示高度相关。查询表达找工作的方向，主要看岗位职责与目标是否一致。额外要求数据结构基础、沟通能力等不必自动降分，也不必要求查询列出全部任职条件。左右键切换候选，数字键可打分。「保存草稿」会下载文件，下次打开页面后点「导入进度」恢复。每一项都判断后才能导出正式标注。工具不替人决定等级，也不会上传内容。
4. **重算并核对。** 评测重新构建两种排序，校验语料摘要、查询、意图和候选 ID。若有遗漏、换了语料、使用未完成的草稿或 k 超过复核深度，则停止计算。P@k 将 1、2 都视为相关，nDCG 使用分级增益。理想排序只对已复核的记录计算，池外的相关性未知。一个主题全部评为 0 时，三项指标都按 0 纳入平均，图表单独注明这类主题的数量。旧版列表格式的示范标注仍要求存在正例。

**核对来源职类。** 主题名称与来源职类一一对应时，可在上述 `evaluate` 命令末尾加 `--family-audit`。对本地快照使用 Windows 脚本时会自动启用。页面会在核验完整标注后，按同职类、跨职类和无法核对三种情况列出 0、1、2 分的数量。统计使用同一批复核候选，即使将 k 调小也统计整批。主题名不在语料职类中或岗位没有职类时归入无法核对。这项对照不改变评分和排名。人工复核与正文代理实验使用不同的字段、去重策略和候选范围，不能直接把两种实验的分数差归因于标注方法。

**区分 1 分和 2 分。** 主结果的 P@k 和 MRR@k 均把 1 分与 2 分算作相关。nDCG@k 将 0、1、2 分转换为 0、1、3 的增益，按名次进行折扣，再除以同一主题的理想折扣累计增益。例如前五条的等级为 `1、2、0、0、0`，其余标注全为 0。把前两名交换后，P@5 仍为 0.4，MRR@5 在这个单主题例子中仍为 1，nDCG@5 从约 0.797 升到 1。

在评测页切换指标、展开主题，可核对等级序列、理想排序和计算过程。缺失名次显示短横线，P@k 的分母保持为 k。补充对照 `strict` 只把 2 分算作命中，重新计算 P@k 和 MRR@k，未出现 2 分的主题也按零纳入均值。原始标注、排序和主指标保持不变。来源职类代理实验没有人工等级，不生成这项补充对照。

页面含有候选岗位的文字内容。导出文件保留查询、意图、岗位 ID 和判断。涉及真实数据时，把页面、标注和结果留在本机。用同一文件名重新生成会更新页面，请先保存未导出的进度。

导入进度或在命令行评测时，如果同一 JSON 对象的字段名重复，例如同一查询对同一个岗位写了两次等级，程序会拒绝该文件。网页会保留当前判断。同一岗位出现在不同查询里可以分别打分。

### 离开原岗位库复算人工判断

在 `jobfit-retrieval` 中先用完整标注导出数值文件。第二条命令只读数值文件，不需要原始岗位或标注文件。若生成复核页时只取前 3 条，两条命令都要设 `--k 3` 或更小。

```sh
python -m jobfit_ir replay --file ../data/private/tech.jsonl --topics ../data/private/jobfit-grades.json --save-features ../data/private/review-counts.json --k 5
python -m jobfit_ir replay --features ../data/private/review-counts.json --k 5 --html ../data/private/replayed.html --json ../data/private/replayed.json
```

- 首次导出按原岗位库校验语料、查询、意图、复核深度和完整候选。文档按原始编号升序换成行号，同分时可重现原排列。保留重复正文。对于原始职位、公司、技能、要求和职责五个字段，只取字段长度和固定查询词的各字段频次，另存完整词表算出的文档向量范数。
- 数值文件含主题名、查询内容、按行号索引的判断和输入摘要。无原始岗位编号、岗位原文、来源链接、意图说明和来源职类。行号和倒排表内的索引从 0 开始，结果页为便于阅读从 1 开始。数值文件仍含个人标注，查询也可能含私人信息，请先保留在本机。
- 复算时先对全部记录重新打分和排序，再按原深度检查候选并读取等级。即使评测的 k 更小，也检查整个候选并集。范围不符会停止。摘要可以发现文件变动，不能证明标注来源或判断质量。
- 打开结果页展开一个主题，点任意名次的等级即可查看该行在另一种排序的位置、各词命中的字段和分数贡献。检索分数用来决定先后，0 至 2 分是人工等级。只比较同一算法内部的检索分数。

首次导出时可加 `--body-audit`，只在本机对职责和任职要求做规范化，忽略列表格式及公司名称，跳过缺失正文。数值文件额外保存每个查询中的重复行号分组，不含正文指纹。重算会在原前 k 名内统计不同正文数，不向后取结果补位。每个等级门槛只看本次排序中达到门槛的岗位，同文案的另一份判断不会替换当前岗位的等级。判断不一致的组会另外计数。同文案可能对应不同城市、公司或招聘计划，这个数描述读者看到的不同工作内容，不能当作实际职位空缺数。

`replay` 使用全字段和逐项判断，`study` 使用去重后的正文和来源职类。两项实验的输入、标注和检索范围不同，各自单独解读。

### 可选补评与普通 BM25

要在同一批人工判断上比较三种排序，可以沿用双模型实验。先把原始完整导出和岗位文件放在本机。以下命令默认在 `jobfit-retrieval` 下运行。

```sh
python -m jobfit_ir supplement --file ../data/private/tech.jsonl --topics ../data/private/jobfit-grades.json --out ../data/private/extra.html
```

程序首先验证原始复核文件。对每个查询，它按原深度取普通 BM25 的结果，剔除该查询在 TF-IDF 余弦和 BM25F 中已评过的编号。新页面仅有剩余候选，不显示算法、原判断或排名。即使两份正文相同也按各自的岗位编号处理。已有页面不会被覆盖。

如果程序提示无需补评，直接用下一条命令，将 `--supplement` 及其文件路径换成 `--include-bm25`。否则打开新页面，沿用原判断标准，保存完整的 `jobfit-grades-extra.json` 到本机。补充草稿 `jobfit-draft-extra.json` 只能在对应补充页恢复。

```sh
python -m jobfit_ir replay --file ../data/private/tech.jsonl --topics ../data/private/jobfit-grades.json --supplement ../data/private/jobfit-grades-extra.json --save-features ../data/private/three-counts.json --html ../data/private/three.html --json ../data/private/three.json
python -m jobfit_ir replay --features ../data/private/three-counts.json --k 3
```

工具检查补充页是否来自相同语料、查询、意图、原候选范围及深度。原判断不变，任何缺失、重复或额外标注都会阻止评测。保留原两种算法的名次及检索分数。三种算法共用扩展候选中的理想排序，新增高等级岗位可能改变 nDCG 的分母。结果页可切换差值基准。若补评前已看过第一轮评测，分析时应说明这一点。

三算法复算页列出补评前后的平均 nDCG、理想增益发生变化的主题，以及每个新增岗位的行号、BM25 名次和等级。点击名次可查看词语和字段贡献。选择较小的 `k` 时，判断范围仍按复核深度确定，超出展示范围的补评项只列出名次和等级。JSON 中的 `pool_change` 字段可核对这些变化。补评前的数值仅用于解释分母变化，比较三种排序时统一使用补评后的指标。

## 用自己的快照做实验

可选输入为 [Job Radar 官方发布页](https://github.com/lijiaqi-AI-Product-Manager/job_radar/releases/tag/data-latest) 的 v1 清单、同代 jobs.db.gz 和清单中 variants.text_stream 对应的 jd_text.rows.jsonl.xz。保留两个压缩文件的原文件名，放在同一目录。只从可信来源获取清单，文件哈希只能校验它们与清单一致。请先阅读 [数据使用说明](https://github.com/lijiaqi-AI-Product-Manager/job_radar/blob/main/docs/DATA-LICENSE.md)，确认有权使用相应内容。第三方招聘信息不随本仓库分发。

### 获取一批数据

在本目录运行以下命令。第一条只检查官方发布页，第二条会在本机下载清单、岗位库和正文流。查询不使用 GitHub 登录信息。下载前请确认你可以使用相应数据。

```sh
python -m jobfit_ir.radar
python -m jobfit_ir.radar --download
```

下载器按清单的发布时间选择已上传的最新批次，核对清单文件名中的摘要、正文流对应的源库、两个压缩文件的长度与 SHA-256。下载过程中断时重新执行即可，已通过校验的文件会复用。默认目录为 `../data/private/job-catalog/downloads/`，两个文件均验证成功才写入批次清单。下载不更换正在使用的岗位，也不写入应用数据库。

### 重现实验用的固定语料

已取得一份本地清单时，可直接使用原文件路径。下例假定清单保存为 `../data/private/radar/manifest.json`，日期请换成研究基准日。使用新的输出文件，避免覆盖人工评测所用的语料。

```sh
python -m jobfit_ir prepare ../data/private/radar/manifest.json --as-of 2026-12-22 --days 7 --out ../data/private/tech-2026-12-22.jsonl
```

导入命令打印各环节计数。成功后原子替换指定 JSONL 文件，建议不同批次使用不同文件名。所有真实输入和输出请保存在已忽略的 `data/private/` 或 `datasets/` 目录。

1. 检查大小、SHA-256 和正文版本。岗位库解压到临时目录，以 SQLite 只读模式进行查询。按岗位 ID 从两遍顺序扫描的压缩文本流提取职责和要求，核对尾部计数。
2. 保留来源标为技术的校招与实习，排除标记关闭、连续采集缺席、超出观察窗口、截止日已过、缺少名称或有效 HTTPS 来源的行。窗口按北京时间计算，含基准日和此前六个自然日。截止当天保留，空截止日表示未知。
3. 正文缺失、正文时间晚于基准日或职责与要求合计不足 60 个字符的记录不进入语料。链接相同，或公司、职位、类型、城市和正文规范化后全部相同的记录，仅保留最近观察的一条，同一时刻按来源 ID 决定。
4. 保留 `seen`（岗位表最后观察时间）、`text_seen`（正文时间）、`deadline` 和原链接。缺城市不补推，跨城市同文案可能仍有多条。快照有延迟，来源分类也可能有误，窗口过滤无法保证岗位仍可投递。申请前请核对招聘单位原文。
