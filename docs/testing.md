# JobFit 测试与复现

[正式站](https://119.29.135.147/)可以在访客状态下复核。涉及批量注册、写入数据或模拟并发的自动化测试使用本机的独立环境。需要切换到 MySQL 做后端验证时，请先配置专门的测试库，详见[后端说明](../jobfit-backend/README.md)。

## 2027 年 1 月 1 日正式站验收

北京时间 02:03，将已验收的测试站切换到[正式网址](https://119.29.135.147/)。两个入口使用[同一份应用源码](https://github.com/BuiltByChance/jobfit/tree/3e89fe6c6385631325328d3e48b9f0013782372e)，按各自的访问路径构建。切换前备份两个数据库，切换时只替换应用容器。原测试库的数据卷、账号及业务表行数、模型授权配置均核对一致。原课程站保留供[回退](../deploy/staging/PROMOTION.md)。

| 核对内容 | 测试站 | 正式站 |
| --- | --- | --- |
| 独立访客会话 | 18 个，90 次请求均返回 200 | 24 个，正式入口及查询 96 次返回 200，旧首页 24 次跳转，旧会话接口 24 次返回 410 |
| 静态资源 | 213 个文件与测试构建逐字节一致 | 213 个文件与正式构建逐字节一致 |
| 六种宽度下翻页与切换详情 | 抽查 125 帧，岗位标题与分数均对应 | 抽查 129 帧，岗位标题与分数均对应 |
| 岗位数据 | 16,850 条岗位，广州 Java 命中 122 条 | 同批次、同结果，示例岗位 0 条 |

访客会话检查覆盖约 5 分钟和 8 分钟，期间未出现 HTTP 5xx。浏览器在 320、390、740、768、1024、1366 像素下检查了岗位详情、招聘链接与翻页。读取虚构简历、遮盖联系方式和本地核对期间，没有向服务端发送材料。

另在云端候选镜像的临时账号库中验证千问。缺失和过期版本均返回 409，含邮箱的预览返回 400，三次均不扣额度。确认脱敏后真实调用一次，返回第 10 版结果并扣除临时账号一次额度。测试未使用现有用户的简历或额度。

最初逐个文件新建连接时出现过 TLS 连接提前中断，重试后文件均匹配。[核验工具](../deploy/staging/verify.py)改为复用直连后，4 条 HTTPS 连接取回 213 个文件，无重试。Linux 容器内的 24 项部署工具测试全部通过。

## 12 月 31 日发布候选复验

从 [df76ed6](https://github.com/BuiltByChance/jobfit/tree/df76ed6074db31480f1e2d0283af0eab619bf982) 干净导出后测试。[3e89fe6](https://github.com/BuiltByChance/jobfit/tree/3e89fe6c6385631325328d3e48b9f0013782372e) 追加正式入口与切换验证，应用和页面源码不变。

| 项目 | 结果 |
| --- | --- |
| 前端 | Vitest 266 项、组件统计脚本 7 项通过，见[组件清单](component-tests.md) |
| 后端 | H2 通过 150 项，未在常规构建中执行 2 项需主动开启的模型测试 |
| Python | 检索 145 项、AI 评测脚本 13 项通过 |
| 浏览器 | 53 项通过，包含打包版 34 项、检索回放 9 项、简历对照 6 项、演练 3 项和连接池轮换 1 项 |
| 数据库 | 隔离 MySQL 实测两用户、换批、空卷恢复及测试路径、正式路径、测试路径依次切换。检索和数据库服务保持运行 |

移动端曾出现评测表横向多出 330 像素的问题。修复后，[窄屏回归](../jobfit-frontend/tests/e2e/review-desk.spec.ts)切换各版并检查 360 和 320 像素宽度。关闭后原文保留，未发起分析。

另用虚构材料独立运行了[真实模型评测](ai-quality.md)。对本机授权测试账号发送缺失版本、旧版本、错误摘要的三次请求，均返回 HTTP 409，额度从 11 次保持在 11 次。录屏中使用另一套临时库，调用一次模型，下载的草稿中保留了独立项目和队友分工。

| 操作 | 应看到的结果 | 复验用例 |
| --- | --- | --- |
| 搜索并翻到第二页，选定岗位，切换简历后返回 | 用新简历编号重新查询，显示新分数。模拟接口分别返回 23% 和 87%，便于发现旧分数残留。重置或切换账号后不再恢复 | [页面](../jobfit-frontend/tests/unit/pages.spec.ts) |
| 手机打开岗位，先后刷新两批数据 | 失效的筛选条件单独清除。岗位换页后仍显示原岗位，移出后提示并保留可用原文链接 | [连续换批](../jobfit-frontend/tests/e2e/job-updates.spec.ts) |
| 填写投递进度期间岗位被移出 | 首次保存收到 404，进度和备注还在。只有明确选择「确认保存摘要」才会保存。同一链接已有记录时不覆盖 | [投递流程](../jobfit-frontend/tests/e2e/workspace.spec.ts) |
| 在对照弹窗编辑两份预览，切到本地对照再回来 | 保留修改的文字，清除上次发送确认。未发送预览、正在读文件或正在等待分析时，离开前提示 | [简历对照](../jobfit-frontend/tests/e2e/review-desk.spec.ts) |

### 早期本机实测与当前构建的区别

12 月 31 日本机复验时，早期版本按 `/staging/` 路径打包，JAR 中包含 212 个静态文件，当前发布包有 213 个。Spring Boot 和 Python 排序服务共用 16 条虚构岗位。输入「Java Redis」时，BM25F 命中 14 条，筛选广州后剩 12 条，切换到关键词全匹配后剩 8 条。列表、详情和本地对照在 320、390、740、768、1024、1366 像素宽度下均无横向溢出。本次核对未连接线上账号或生产数据库。

**实际评分接口复验。** 用临时账号选中第二页的广州实习岗，技能要求为 Java 和 Docker，学历要求为本科。示例简历命中 Java、学历和城市，共得 55 / 85 分，显示 65%。在「我的简历」从示例创建副本，只添加 Docker，点「保存并匹配」。页面恢复原来的搜索词、城市、页码、岗位和原文链接，匹配度变成 100%。切回示例后，同一岗位恢复到 65%。退出账号后，搜索词和城市已清空。

## 以访客身份检查正式站

在[正式站](https://119.29.135.147/)保持访客状态即可搜索真实岗位、查看评分明细和原文链接、进行对比或在本地核对简历。下表给出切换时的可复核结果。

普通账号不会自动获准使用付费模型。想核对一次完整的千问调用，可从[演示视频](jobfit-tour.mp4)的 00:54 看起。也可在「AI 对照」→「AI 评测」查看已保存的离线统计。

## 验证岗位发现的 BM25F 搜索

保持默认的示例简历。2027 年 1 月 1 日切换时，站点使用 2026 年 12 月 31 日批次 `7ae47b57232100b6b2b7`。更新批次后，数量和排名可能变化。

| 操作 | 本次结果 |
| --- | --- |
| 清空筛选 | 16,850 条真实岗位，校招 12,385 条、实习 4,465 条。示例岗位为 0 |
| 选择「有技能标签」再选「未识别技能」 | 分别为 12,570 和 4,280 条。后一组保留原文入口，显示「暂不评分」 |
| 恢复「全部技能情况」，搜索 Java 再选广州 | 从 2,832 条变为 122 条，BM25F 在 545 个广州候选中检索 |
| 按相关度打开广州第一条，展开逐词得分 | Java 在职位和技能字段各出现一次，贡献 3.2584。示例简历的 40 / 85 分折合 47% |
| 点选不同岗位，再翻到下一页并返回 | 标题、原文链接、匹配度与所选项一致，翻回第一页后首条链接相同 |
| 保持广州，改搜 Java Python，再切换到关键词全匹配 | BM25F 命中 249 条，全匹配命中 80 条 |

[只读 HTTPS 检查](../deploy/staging/verify.py)核对接口、会话范围、持久化开关、最近检查时间、下次计划、跨接口批次一致性和静态资源。仓库根目录执行下列命令。已知固定批次时可附加 `--expect-board` 和 `--expect-batch`。先在 `jobfit-frontend` 中运行 `pnpm install --frozen-lockfile`。浏览器检查在 Windows 使用 Edge，其他系统可用 `pnpm exec playwright install chromium` 安装 Chromium。

```sh
python -B -X utf8 deploy/staging/verify.py https://119.29.135.147/ --live --persistent --auto
node jobfit-frontend/scripts/check-staging.mjs https://119.29.135.147/
```

[浏览器检查](../jobfit-frontend/scripts/check-staging.mjs)只允许同源 GET 请求，不访问外部招聘页。在 320、390、740、768、1024 和 1366 像素宽度检查布局及链接。翻页用例需要广州的 Java 搜索结果超过一页。检查在浏览器绘制前读取所选岗位和详情，避免只验证最后画面而漏掉切换时的旧分数。[评分回归测试](../jobfit-frontend/tests/unit/matching.spec.ts)还会在 Vue 更新完成时直接断言 React 评分卡已经同步。

同一脚本从当前岗位打开对照弹窗，检查示例简历没有被带入，再从「AI 对照」进入空白页。用虚构 TXT 验证邮箱遮盖、两项技能的本地对照、返回材料、取消清空和确认清空。选文件后只放行延迟加载的脚本、样式和字体，若有数据请求则测试失败。运行时请和全量静态资源校验错开，避免两批请求同时触发站点限流。

### 本机演练与早期批次

要验证旧课程演示中的固定样本，请在[本机演练环境](../demo/tour/)中搜索「云帆 Java」和「青禾 Java」。示例简历应分别显示 90% 和 83%。[旧版访客脚本](../jobfit-frontend/scripts/check-online.mjs)仅适用于部署了 24 条虚构样本的独立 HTTPS 站点。

在本机隔离环境中，逐页核对了首次上线快照的 342 页结果的来源链接、字段及技能出处，并用临时账号复验收藏、简历对比、投递阶段和取消收藏后保留笔记。来源链接与快照一致只能证明转交地址正确，实际招聘状态仍应以原文为准。

[容器重建与换批测试](../deploy/staging/check_storage.py)在本机由 `python -B -X utf8 deploy/staging/check_storage.py` 启动，要求本机 Docker 与 Compose。脚本创建独立临时项目和虚构岗位，在回环接口注册虚构账号，保存昵称、两份简历、收藏和面试记录。重建数据库及应用后，旧会话失效，原账号重新登录取回相同记录，另一账号看不到这些记录。随后切换精简快照，连续检查普通岗位与 BM25F 总量、下架岗位历史收藏和面试笔记，重建后再核对批次。测试结束只清理本次临时项目和有对应标签的临时卷。

2026 年 12 月 27 日的本机回放使用两批真实精简岗位。12 月 22 日的 17,374 个链接中有 537 个退出，另有 236 个新增，结果为 17,073 个。更新服务从 GitHub 获取发布文件、校验、筛选并提交候选，应用预热 BM25F 后切换。约 8 分钟内同一账号发出的 463 次检索请求均成功，原来的两条收藏中一条变为历史收藏，面试阶段与笔记未变。重新生成的文件摘要与本机预先导出的文件相同。该记录是一次回放结果，耗时会随网络和机器变化。

[3 个本机浏览器用例](../jobfit-frontend/tests/lab/discovery.spec.ts)使用固定虚构样本，包含「云帆 Java」查询、未收录词、空结果恢复和进入本机检索后返回原列表。可对照[固定样本下的逐词得分](discovery-bm25f.png)。另在隔离环境停止排序服务，实测 BM25F 请求返回 503，关键词全匹配仍可使用。

### 早期版本的验证记录

[此前验收版 91d40d1](https://github.com/BuiltByChance/jobfit/tree/91d40d158a6e07c5667130e5c26bb17f1ebbe5a7)从干净的 Git 导出构建，通过 132 项 Python 测试、141 项 H2 后端测试、242 项前端测试、47 项浏览器测试。同一版后端在独立 MySQL 8.4.13 临时库也通过 141 项测试，Flyway 在空库成功应用 9 个迁移。两种数据库默认各跳过 1 项需单独启用的真实模型评测。

[岗位列表的三条浏览器用例](../jobfit-frontend/tests/e2e/workspace.spec.ts)在浏览器中模拟 HTTP 429。未指定等待时间时等 1 秒，指定的等待时间不超过 3 秒时至少等 1 秒再重试一次。等待时间过长或无法解析时，保留手动重试。等待中的相同查询不会因再次点击搜索而重复发送。更换查询或离开页面时取消等待。持续受限时显示提示，点「重新加载」按原条件查询，重置筛选只触发一次加载。[接口测试](../jobfit-frontend/tests/unit/api.spec.ts)还核对了服务器指定秒数或日期、取消计时，以及登录、投递和千问分析各自只发送一次。

[简历对照的十条浏览器测试](../jobfit-frontend/tests/e2e/review-desk.spec.ts)包含在上述 47 项中。其中一条验证访客读文件、本地对照和登录。其余九条模拟分析权限和模型响应，实际操作编辑、下载、重新导入、逐次确认、离开提醒和主动清空。在手机宽度下查找两句相同的经历，只修改第 4 句，第 2 句和模型引用均保持原样。另在岗位弹窗中用 Esc 清空关键词，按回车定位结果，确认查找和编辑都不追加模型请求。

只有岗位元信息时，补入实际职责才能确认。换回空摘要会取消勾选。另一条用例在 320 像素宽的页面载入 8 项结果，分别打开表设计和调优的证据，只改表设计，确认调优句原样保留。在 375 像素宽的页面，岗位摘要含六项技能而分析只返回五项。展开未单列的 Playwright 可以编辑学习计划并保存到同一份草稿，其间没有额外分析请求。模拟结果用于验证界面和请求范围，不能衡量千问的判断质量。

另用 [整份简历对照](ai-review.md) 的虚构输入验证真实千问。打包后的隔离站中，[访客流程](../jobfit-frontend/scripts/check-evidence.mjs)检查 7 种宽度且不发送写请求，[登录流程](../jobfit-frontend/scripts/check-review-service.mjs)核对发送范围、跨段引用、团队分工、缺少依据、改写与再次查看。登录流程只接受明确启用的本机临时站点，每次运行会产生一次计费请求，不连接公众测试站。

## 演示期间验证最新提交

在有 Git 历史的项目根目录运行以下命令。需要 Python 3.11+、Git、JDK 21 或更高版本、Maven、Node.js 和 pnpm。Windows 需要 Edge，其他系统请先安装 Playwright 的 Chromium 浏览器。第一次构建可能需要下载依赖。

```shell
python qa/verify_release.py
```

脚本从本机 Git 的 `HEAD` 导出构建文件到临时目录。它会显示实际提交号，跳过工作区中尚未提交的修改。日常站点、检索预览和视频演示都可以保持运行，即使 Windows 上两份 JAR 已被占用，也可以验证新的提交。

1. 运行检索模块单元测试、组件统计脚本测试和前端覆盖检查，构建前端和带页面的 Web JAR。后端测试使用 H2。
2. 依次验证打包版、检索回放、离线复核页、演练步骤和连接池轮换。测试端口为 18081、18083、18766 和 18085。最后一项会故意等待 35 秒。
3. 完成后输出提交号与本次 JAR 的 SHA-256，退出时清理临时目录。已有的演示文件、课程材料和工作区测试报告保持原样。测试失败时可查看终端中最后一条命令和对应输出。

这条命令用于验证已提交代码在本机能否独立构建和运行。要检查正在编辑的文件，使用下方各模块的命令。MySQL、反向代理和公网访问需要分别验证。

## 后端

Windows 的 `Build-JobFit.cmd` 在构建子进程中临时清除 `SPRING_*` 与 `JOBFIT_*`，防止默认 H2 测试误用终端中的运行库、导入文件或管理员设置。脚本退出后调用方的环境不变。直接运行 Maven 时请使用独立的测试配置。

在 `jobfit-backend` 目录中执行。

| 命令 | 数据库和目的 |
| --- | --- |
| `mvn test` | H2 内存库，验证账号会话、简历归属、检索、评分、来源导入和管理权限 |
| `mvn test "-Djobfit.test.mysql=true"` | 在 MySQL 测试库运行同一套用例，检查真实 SQL 和约束行为 |
| `mvn package` | 生成独立 API 包，供前后端分开运行的测试使用 |

核心接口测试使用事务回滚，首次建立测试库时会执行数据库迁移并创建示例岗位。不要把生产或日常开发库用作测试库。来源导入测试在临时目录写入虚构记录，无需外网。测试报告位于 `target/surefire-reports`，Web 打包模式在 `target/web/surefire-reports`。

只核对匹配计分与薪资筛选时，可执行 `mvn test "-Dtest=MatchEngineTest,SourceTest,SalaryUnitTest,SalaryUpperBoundTest"`。

- [MatchEngineTest](../jobfit-backend/src/test/java/com/jobfit/MatchEngineTest.java) 固定技能 30 分、学历 15 分、城市 10 分，对照月薪、日薪、面议、薪资未披露和经验要求组合。可比较的满分分别有 100、95、90、85 四种。例如未披露薪资且未写经验要求时，55 / 85 四舍五入为 65%。另遍历 1 到 30 组技能的所有覆盖数量，检查分数舍入、已覆盖和待确认列表。
- [AdminSalaryTest](../jobfit-backend/src/test/java/com/jobfit/AdminSalaryTest.java) 验证四种计薪方式、旧版月薪请求、无效金额和数据库回读。[JobTest](../jobfit-backend/src/test/java/com/jobfit/JobTest.java) 区分经验未披露和不限经验，检查闰日以及清空已填写的条件。
- [SourceTest](../jobfit-backend/src/test/java/com/jobfit/jobs/SourceTest.java) 用 150–200 元日薪验证区间相交、两端相等、互不相交、单位缺失和越界输入。范围查询默认按月薪，不能命中只有日薪的岗位。
- [SalaryUnitTest](../jobfit-backend/src/test/java/com/jobfit/jobs/SalaryUnitTest.java) 用三个二进制位依次表示是否填入最低薪资、是否填入最高薪资、是否按薪资排序。八种输入配合不同的计薪单位，验证默认月薪、保留原值和拒绝不可比较单位的分支。
- [SalaryUpperBoundTest](../jobfit-backend/src/test/java/com/jobfit/jobs/SalaryUpperBoundTest.java) 单独验证只填最高薪资的情况。原来的 `u010` 已选日薪，即使漏掉上限判断也可能返回日薪。补充用例先验证不填上限时保留原单位，再验证只填上限时，缺省单位按月薪处理，面议或未披露则返回 400。上限填 0 同样触发比较。

运行 `mvn -Pcoverage "-Dtest=SalaryUnitTest" test` 后，在 `target/site/jacoco/index.html` 中依次选择 `com.jobfit.jobs`、`JobSearch`、`effectiveUnit()`。JUnit 验证实际结果是否符合预期，[JaCoCo](https://www.jacoco.org/jacoco/trunk/doc/counters.html) 记录字节码指令、分支与源代码行覆盖情况。此命令只运行一组单元测试。每次启用该配置都会重新采集，跨次比较时请先保存上一组的报告。复合条件的输入组合应另行检查，不能用行覆盖率代替。

## 组件和客户端逻辑

在 `jobfit-frontend` 目录执行 `pnpm install --frozen-lockfile`，再执行 `pnpm coverage`。在浏览器里打开本地的 `coverage/index.html` 查看明细。用 `pnpm build` 验证 TypeScript 类型检查和前端构建。

| 文件 | 测试内容 |
| --- | --- |
| [controls.spec.ts](../jobfit-frontend/tests/unit/controls.spec.ts) | Pager、SkillField、CompanyTile、JobCard、Modal，覆盖分页边界、标签粘贴、中文输入、来源提示及弹窗焦点 |
| [matching.spec.ts](../jobfit-frontend/tests/unit/matching.spec.ts) | JobDetail、MatchBridge、MatchPanel，覆盖 Vue 和 React 之间的数据传递、事件、卸载、来源和计分细节 |
| [pages.spec.ts](../jobfit-frontend/tests/unit/pages.spec.ts) | App、AccountDialog、Explore、ResumeDesk、AdminDesk，覆盖登入校验、请求竞态、数据隔离和编辑权限 |
| [managed-jobs.spec.ts](../jobfit-frontend/tests/unit/managed-jobs.spec.ts) | AdminDesk 的金额校验、切换计薪方式、空值回填、经验与截止日的清除和提交 |
| [tour.spec.ts](../jobfit-frontend/tests/unit/tour.spec.ts) | TourGuide、AccountDialog、ResumeFile 的步骤折叠、练习账号预填、手动输入保护、练习简历预览与普通站隔离 |
| [api.spec.ts](../jobfit-frontend/tests/unit/api.spec.ts) | 请求参数、薪资单位、会话凭证更新、错误处理和简历选择 |
| [comparison.spec.ts](../jobfit-frontend/tests/unit/comparison.spec.ts)、[compare-panel.spec.ts](../jobfit-frontend/tests/unit/compare-panel.spec.ts) | CompareAction、ComparisonBar、ComparisonSheet，覆盖同链接去重、三岗上限、切换简历与账号、技能来源、差异筛选、原文和进度入口 |
| [lab.spec.ts](../jobfit-frontend/tests/unit/lab.spec.ts) | 本机检索、分页、命中依据、跨模型定位、迟到响应、简历切换与账号隔离。CatalogStatus 与 CatalogChanges 另测批次切换、明细过滤及过期请求 |
| [openings.spec.ts](../jobfit-frontend/tests/unit/openings.spec.ts) | JobOpenings 与 SearchLab 的组内翻页、失败重试、切换原文和投递记录、筛选条件变化、旧服务兼容性 |
| [applicationChecks.spec.ts](../jobfit-frontend/tests/unit/applicationChecks.spec.ts)、[conditions-panel.spec.ts](../jobfit-frontend/tests/unit/conditions-panel.spec.ts) | ApplicationChecks 的原句提取、全角字符、经验与出勤要求、条件限定、长句展开、来源标记及换岗复位 |
| [skills.spec.ts](../jobfit-frontend/tests/unit/skills.spec.ts) | SkillSuggestions 的原文依据、否定词与确认流程，JobSkills 的双向计数、别名与原句去重、词表外标签和长句截取 |
| [tracking.spec.ts](../jobfit-frontend/tests/unit/tracking.spec.ts) | TrackAction、ApplicationEditor、ApplicationDesk，覆盖登录后恢复、链接识别、提交字段、日期、版本冲突和删除确认 |
| [resume-files.spec.ts](../jobfit-frontend/tests/unit/resume-files.spec.ts)、[resume-file-panel.spec.ts](../jobfit-frontend/tests/unit/resume-file-panel.spec.ts) | ResumeFile 的编码、文件限制、隐私遮盖、选段和取消读取。真实 PDF 解析另用浏览器测试 |

### 复算组件测试比例

[查看本次组件测试清单](component-tests.md)。在 `jobfit-frontend` 目录执行 `pnpm coverage:components`。命令会运行完整的 Vitest 套件，在本机生成 `coverage/index.html` 和 `coverage/components.md`。核对表列出组件文件、测试文件和一个有针对性的用例，路径相对于报告所在目录。

[核对脚本](../jobfit-frontend/scripts/component-coverage.mjs)扫描 `src` 下的 Vue 和 TSX 文件，按文件各计一次。脚本为每个计入的组件列出一个有针对性的用例，再从同一份 Vitest JSON 核对该用例是否唯一且通过，并检查 V8 是否记录到组件执行。脚本无法判断断言是否充分。新增组件即使随页面渲染，也只计入分母，直到补上针对性的断言和对应关系。重命名、歧义、未执行等边界用 `node --test scripts/component-coverage.test.mjs` 检查。

在完整仓库中，统计脚本还会核对 README 当前清单的两项比例。数字不符时，先查看本轮生成的表格，核实组件和断言，再按提示修正当前清单。历史版数据保留在对应提交中。原始结果在 `coverage/components.json`，后续运行 Playwright 不会将它清掉。

12 月 31 日的 [08c3334](https://github.com/BuiltByChance/jobfit/tree/08c33343a9368a571a505afd5ea0b1b60c4ce6b6) 通过 264 项 Vitest 测试。组件目录为 32/33，加上 App 和 6 个页面后为 39/40，V8 行覆盖率为 2,975/3,228（92.16%）。只有装饰插图 HeroArt 没有单独的行为断言。

历史对照见 [2d4d249](https://github.com/BuiltByChance/jobfit/tree/2d4d2495132fd807a098e67e31adc16c7668480d)。当时的 121 项 Vitest 用例全部通过，组件目录为 22/23，加上 App 和页面后为 28/29，V8 行覆盖率为 1,557/1,771。

## 浏览器端到端测试

Playwright 在 Windows 默认使用本机 Edge。其他系统可在前端目录执行 `pnpm exec playwright install chromium`，也可以用环境变量 `JOBFIT_BROWSER` 选择已安装的相应浏览器通道。

- **开发模式**　先在后端目录执行 `mvn package`，前端目录执行 `pnpm build` 和 `pnpm test:e2e`。测试将自动启动独立的 API 和前端预览服务。
- **打包模式**　先用仓库根目录的 `Build-JobFit.cmd` 或 [README](../README.md) 中的跨平台命令生成完整 JAR，然后在前端目录运行下方命令。Windows 下会实际调用 `Start-JobFit.cmd demo`。

```powershell
$env:JOBFIT_E2E_WEB = "1"
pnpm test:e2e
Remove-Item Env:JOBFIT_E2E_WEB
```

macOS 或 Linux 可使用 `JOBFIT_E2E_WEB=1 pnpm test:e2e`。两种模式均使用独立的 H2 内存库、随机生成的测试密码和本机 18081 端口。分开运行时还需要 14173 端口。测试拒绝复用已运行的服务，避免改动已有数据。

[账号用例](../jobfit-frontend/tests/e2e/account.spec.ts)保留打开的表单，清除隔离浏览器的会话 Cookie，模拟用户停留过久或应用重启。核对首次提交即可注册、登录，凭据有误时只有一次失败响应，显示中的密码恢复遮盖。改密用例同时登录两个独立上下文，确认修改后两边都需要重新登录，原来的收藏仍在。

[后端改密测试](../jobfit-backend/src/test/java/com/jobfit/PasswordChangeTest.java)检查当前密码、会话、CSRF 校验、输入边界、账号隔离和旧登录失效。旧设备再次访问私人记录会收到 401，重新访问会话接口则以访客身份开始。

[工作区用例](../jobfit-frontend/tests/e2e/workspace.spec.ts)覆盖以下场景。

1. 复制示例简历，只修改一个技能标签，验证同一岗位的匹配度依次为 90%、100%、90%。
2. 组合关键词、城市、招聘类型、薪资与方向，验证翻页、评分详情与空结果恢复。
3. 从收藏触发注册，编辑、复制、切换、删除简历，刷新页面和重新登录后检查状态。
4. 管理员新增、修改、下架自建岗位，验证薪资区间校验与收藏记录的级联删除。
5. 手机视口从列表进入详情再返回，验证焦点恢复与横向宽度。
6. 搜索技术别名和中文连续短语，核对命中证据，验证关键词变化不影响同一简历的岗位得分。
7. 从项目描述中识别技能，只接受明确确认的标签，保存前不发送草稿。
8. 浏览器内读取 PDF、DOCX 和 TXT，验证遮盖、段落选择、提交范围、错误恢复以及离线资源加载。
9. 在岗位详情触发登录，填写进度，按日期和状态查看，手机上结束并删除记录，确认收藏仍在。
10. 两个窗口更新同一条进度，检查过期版本无法覆盖已保存的结果，未提交的备注仍可复制。
11. 从收藏页和发现页选出三个岗位，第四个触发上限提示。仅给第二列记录进度，核对投递记录中的岗位，退出账号时清空对比。
12. 管理员发布日薪实习岗，按日薪筛选，与月薪示例并排。将其改为面议和未披露，再验证列表、评分明细和个人投递快照。

在[代理测试模式](../deploy/README.md#本地对照测试)下还会检查页面和接口是否来自同一个 HTTPS 地址，以及浏览器收到的会话 Cookie 属性。

成功退出后临时服务由 Playwright 关闭。失败时可在前端的 `test-results/` 中检查截图和轨迹，文件只留在本机。

## 复验固定样本演练

先在根目录运行 `.\Build-JobFit.cmd tour`，再到 `jobfit-frontend` 目录执行 `pnpm test:tour`。已有新版完整 Web JAR 也可以直接测试。测试单独使用 18085 端口，原有 18084 演示可以继续运行。测试使用独立的内存库和 `JOBFIT_TOUR_TEST_SESSION` Cookie。若 18085 已有服务，测试会停止并提示端口被占用。

[演示场景](../jobfit-frontend/tests/tour/tour.spec.ts)会检查页面和登录框的临时数据提醒，注册临时账号，给三个虚构岗位做对比，核对实习岗的 82% 和出勤原句。读取仓库里的练习简历时检查写请求，确认只在保存时发送简历字段。随后切换两版简历，给 C 栏建一条待投递计划，刷新页面复核记录与对比栏，并确认没有在浏览器长期保存简历编号。

页面内演练在 320、390、768、1280 像素宽度下展开步骤，生成练习账号、读取虚构简历。只有确认后才会注册或保存。在收藏中固定一个岗位，先后用两版简历作为对照，分差应为正负 10 个百分点，差异技能均为 Docker。另查 320 像素下的表格宽度、按 Esc 关闭时的焦点位置，以及当前简历是否保持不变。

退出登录用例先写入一个模拟日常会话的标记，再注册并退出演练账号。检查响应仅清除配置的演练 Cookie，确认日常标记仍在，且退出后读取个人简历返回 401。

Windows 下测试会调用仓库的 `Start-JobFitTour.cmd test`，手动演练时仍双击 `Start-JobFitTour.cmd`。其他系统在后端目录运行 `mvn -Pweb,tour clean package` 前需先构建前端。测试配置会用同一份 H2 内存库配置和虚构实习岗启动 Java 服务，结束时退出。首次使用 Playwright 的非 Windows 环境可在前端目录执行 `pnpm exec playwright install chromium`。

### Linux 演示包怎么核对

在根目录执行 `python -m unittest discover -s deploy/tour -v`，再按 [Linux 演示指南](../deploy/tour/) 生成并解压发布包。先运行 `sha256sum -c SHA256SUMS`，然后启动应用，核对健康检查、24 条示例岗、1 条自建实习岗和 0 条外部导入岗位。请在 HTTPS 入口检查登录和两版简历的对比。

本机以 1 核、512 MiB 限制应用容器，另用 Caddy 和临时证书提供回环 HTTPS。将三条演练用例的入口和 Cookie 名切到该环境后均通过。一次演练中应用容器的内存峰值约 211 MiB，不含代理、主机系统或外部数据库。该数字只反映这次操作，无法推算并发容量。

### 演示暂停后能否继续

运行 `pnpm test:tour:idle` 可单独检查连接池轮换。请与 `pnpm test:tour` 分开执行，它们共用测试端口 18085。检查会建一个虚构账号，收藏岗位，然后让演示服务空闲 35 秒。此轮测试把连接池的最少空闲连接数设为 0、连接最长使用时间设为 30 秒。再次请求时，应当还能找到 24 个示例岗、1 个自建实习岗和之前的收藏。

初始配置下，最后一个连接关闭时，H2 的内存表也会消失。应用进程依然运行，查询却返回 500。演示和浏览器测试现在仅给内存库追加 `DB_CLOSE_DELAY=-1`，让记录保留到该进程结束。重新启动仍得到全新的演示库。普通 H2 文件库和 MySQL 使用原有配置。

## 同时验证 Web 和本机检索

先构建最新的完整 Web JAR。使用 Python 3.11+，在前端目录运行 `pnpm test:lab`。[浏览器用例](../jobfit-frontend/tests/lab/openings.spec.ts) 通过 `preview.py --replay` 启动回放。手动预览和自动回放可以同时运行。

| 用途 | Web 端口 | 检索端口 | 数据与会话 |
| --- | --- | --- | --- |
| 手动运行 `Start-JobFitLab.cmd` | 18082 | 18765 | 日常批次或固定快照默认用 H2 文件库，虚构样本用内存库，`JOBFIT_LAB_SESSION` |
| 自动运行 `pnpm test:lab` | 18083 | 18766 | 仅虚构示例、H2 内存库、`JOBFIT_LAB_TEST_SESSION` |

每个检索端口只接受对应的本机页面。任一回放端口被占用时，测试会停止，原预览保持运行。若启动后找不到“检索测试”提示，请先确认前端已重新打包到 `target/web/jobfit.jar`。

- 固定使用仓库的 24 条虚构样本和在内存里生成的 3 条外地岗位，验证组内按需加载、跨城切换、独立排名和城市过滤，覆盖 1280 和 320 像素宽度。
- 同时选择广州和深圳两条同组记录，再从发现页加入一个站内岗位。检查隐藏相同条件、深圳实习的原句、列宽、移除后的焦点，以及展开对比时没有额外网络请求。
- 检查回放使用专用会话，发往检索服务的请求不带登录 Cookie。验证检索服务拒绝日常站点和手动预览页面的来源，并检查三个模型都能显示分数明细。
- [批次浏览器测试](../jobfit-frontend/tests/lab/catalog.spec.ts)只在回放端口模拟批次元数据和岗位。检查小屏与桌面翻页按钮、切换批次后的冲突提示、刷新后的版本和请求参数。选择「本次新增」未命中时，再检查取消批次限制后能否保留城市和关键词。
- 在检索模块目录运行 `python -m unittest discover -s tests`，可单独检查虚构样本的生成、数据库配置和预览来源隔离。[来源校验](../jobfit-retrieval/tests/test_radar.py)、[批次管理](../jobfit-retrieval/tests/test_batches.py)和[检索刷新](../jobfit-retrieval/tests/test_live.py)均用测试数据，复验时无需下载真实岗位。

## 离线复核的浏览器测试

在 `jobfit-frontend` 目录运行 `pnpm test:review`。需要上面的浏览器环境与 Python 3.11+，也可用 `JOBFIT_PYTHON` 指定解释器路径。无需启动 Java、数据库或本机检索服务。

[离线用例](../jobfit-frontend/tests/review/offline.spec.ts) 固定使用仓库的虚构岗位，由 Python 生成复核页。Playwright 在无网络连接的独立浏览器环境执行以下检查。

1. 按键判断，下载草稿，重载页面后重新导入，清除与补评后导出完整标注，让 Python 验证结果并打开离线对照页。
2. 在窄屏尝试不匹配的候选深度，再分别取消和确认导入兼容的草稿，核对页面当前判断与总进度。
3. 检查不足五条的查询结果显示空位，并确认来源职类实验不展示人工分级对照。

生成的草稿与标注使用 `synthetic-` 文件名前缀，放在忽略的 `test-results/review` 目录，不读取人工复核文件。

## 运行打包版的独立检查

参见 [Selenium 与 JMeter 使用说明](../qa/README.md)。测试运行器为每次执行创建新的 H2 文件库，在回环地址上运行打包版，保存浏览器截图、JTL 原始数据和按场景汇总的性能指标。
