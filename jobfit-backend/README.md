# JobFit 后端

使用 JDK 21 或 25、Maven 3.9+，下列命令均在 `jobfit-backend` 目录执行。默认 HTTP 地址为 `http://127.0.0.1:8080`。Flyway 在启动时执行 `src/main/resources/db/migration` 中尚未执行的数据库变更。

| 用途 | 命令 | 数据存放 |
| --- | --- | --- |
| 本机演示 | `mvn spring-boot:run` | H2 文件库，工作目录下的 .jobfit/ |
| MySQL 开发 | `mvn spring-boot:run "-Dspring-boot.run.profiles=mysql"` | 自备独立的 MySQL 8.4 数据库 |
| 快速测试 | `mvn test` | H2 内存库 |
| MySQL 集成测试 | `mvn test "-Djobfit.test.mysql=true"` | 单独的 MySQL 测试库 |

## 本机 MySQL 配置

为开发和测试分别创建 UTF-8 数据库和独立用户。应用账号仅需在自己的库内执行建表及迁移、读写操作。不要使用 root 作为应用账号。开发环境可设置 `JOBFIT_DB_URL`、`JOBFIT_DB_USER` 和 `JOBFIT_DB_PASSWORD`，或在仓库根目录下创建 `.secrets/mysql.properties`。测试使用 `.secrets/mysql-test.properties`。两份文件格式相同，测试库不能与开发库共用。

```properties
spring.datasource.url=jdbc:mysql://127.0.0.1:3306/jobfit_dev?connectionTimeZone=UTC&characterEncoding=UTF-8
spring.datasource.username=<开发库用户名>
spring.datasource.password=<开发库密码>
```

请替换占位符，测试配置改用单独的库名和账号。不要提交这些文件。管理员可在首次启动时用环境变量 `JOBFIT_ADMIN_NAME` 和 `JOBFIT_ADMIN_PASSWORD` 创建。若已有同名普通用户，服务会拒绝启动，避免意外提权。已有管理员不会被重置。未配置时无需管理员也能启动。

## 浏览器会话

先请求 `GET /api/session`，保留会话 Cookie。写入时以 `X-CSRF-TOKEN` 请求头发送返回的 `csrfToken`。注册使用 `POST /api/auth/register` 和 JSON 字段 `username`、`displayName`、`password`。登录使用 `POST /api/auth/login` 和表单字段 `username`、`password`。退出使用 `POST /api/auth/logout`。登录或退出后重新获取会话。部署时使用同源代理、HTTPS 和 `JOBFIT_SECURE_COOKIE=true`。

会话响应的 `persistent` 表示服务连接了 MySQL 或文件型 H2。浏览器据此提示重启后是否能找回账号和练习记录。会话本身保存在应用内存中，重启应用后需重新登录。自动切换岗位批次不需要重启应用。

## 简历与岗位接口

| 路径 | 方法 | 用途 |
| --- | --- | --- |
| `/api/account` | PUT | 修改当前用户的 displayName |
| `/api/resumes` | GET / POST | 列出自己的简历或创建一份简历 |
| `/api/resumes/{id}` | PUT / DELETE | 更新或删除自己的简历 |
| `/api/jobs/options` | GET | 筛选项、示例简历和技能词表。`publicCount` 为数据库导入量，精简岗位的批次、数量、最近观察日和标记量在 `board` 中 |
| `/api/jobs` | GET | 搜索与排名，返回 items、total、page、size 和 savedCount |
| `/api/jobs/{id}` | GET | 岗位详情 |
| `/api/jobs/{id}/match?resumeId=0` | GET | 指定岗位的详情、匹配明细与收藏状态。0 表示示例简历 |
| `/api/matches/{jobId}/compare?base=0&other=1` | GET | 登录后为同一岗位比较两份不同的简历。0 代表示例，其他编号须属于当前账号。两列返回编号、标题和评分明细，不返回简历正文 |
| `/api/applications` | GET、POST | 列出本人投递记录，或按岗位 ID、本机索引元数据新建一条记录 |
| `/api/applications/statuses` | GET | 当前账号的岗位编号、原文链接和投递阶段，供列表显示，不含笔记 |
| `/api/applications/{id}` | PUT、DELETE | 核对账号和记录版本后修改或删除进度 |
| `/api/favorites/{id}` | PUT / DELETE | 收藏或取消收藏岗位 |
| `/api/admin/jobs` | POST | 管理员发布岗位 |
| `/api/admin/jobs/{id}` | PUT / DELETE | 管理员编辑或下架岗位，下架会移除相关收藏 |

管理接口使用 `salaryUnit` 指定计薪方式，查询接口使用 `unit`。新增和修改时遵循以下规则。

| 字段 | 取值与处理 |
| --- | --- |
| `salaryUnit` 为 `MONTH` 或 `DAY` | `salaryMin` 与 `salaryMax` 同时填写，单位为元，整数 1 至 200000，下限不能超过上限。固定金额可取相同值。 |
| `salaryUnit` 为 `NEGOTIABLE` 或 `UNKNOWN` | 面议与未披露分别存储，两项金额使用 `null`。变更后会清空旧金额。 |
| `experienceMonths` | 整数 0 至 600。0 表示经验不限，`null` 表示未披露，计分时跳过。 |
| `deadline` | 可选投递截止日期，格式为 `YYYY-MM-DD`，如 `2028-02-29`。用 `null` 清除。已有投递记录保留保存时的日期。 |

旧客户端新增岗位时省略 `salaryUnit` 会按月薪处理。修改已有非月薪岗位时必须明确传入计薪方式，防止日薪被旧表单改成月薪。提交 JSON 时整数类型的字段请使用整数，服务端拒绝将小数截断为整数。

### 岗位发现的两种检索方式

例如 `/api/jobs?q=Java&city=广州&unit=DAY&minSalary=150&sort=match&page=1&size=8`。可选参数有 category、type（实习或校招）、maxSalary、saved、resumeId。筛选区间含端点。sort 支持 match、relevance、salary、newest。size 范围为 1–50。

**BM25F**　`GET /api/jobs/options` 中的 `bm25f` 表示已配置内部排序服务。发现页在配置可用且输入非空时，默认以 `retrieval=bm25f` 请求。载入精简文件后可试 `/api/jobs?source=board&q=Java&city=广州&retrieval=bm25f&sort=relevance&size=6`。测试站路径需加 `/staging` 前缀。兼容简写 `sort=bm25f`。空查询展示推荐列表。收藏页仅使用关键词搜索。

Spring 先筛选候选 ID。Python [倒排索引](../jobfit-retrieval/jobfit_ir/search.py)保留所选来源的整体词频统计，命中一个词即可入选。两类索引使用相同的权重，参与计算的字段有所区别。

| 岗位来源 | 3 | 1.5 | 2.5 | 1.8 | 1 |
| --- | --- | --- | --- | --- | --- |
| 精简快照 `board` | 职位 | 公司 | 技能 | 方向、招聘类型和学历 | 城市 |
| 数据库岗位 | 职位 | 公司 | 技能 | 任职要求 | 岗位职责 |

接口的 `ranking` 给出语料量、筛选后候选数、分词和未收录词。`total` 为命中数，`relevance` 为原始得分，`evidence` 给出各词的字段、词频、IDF 和贡献。分值只宜在相同查询和同一语料中比较。

更换展示顺序时保留 `retrieval=bm25f`，例如 `sort=match`。先按指定顺序排完所有命中结果再分页。Java 计算简历匹配度，内部服务仅接收站内岗位字段、查询、候选 ID 及分页参数，按匹配度排序时收到的是 ID 顺序。简历、收藏和会话均留在应用层。

数据库来源每个索引最多 2,000 条。精简快照最多 50,000 条，Java 和 Python 只读加载同一文件，按摘要复用索引，查询时只传摘要、查询、候选 ID 和分页排序参数。请求体限制为 4 MiB。摘要不符或排序服务不可用时可改用关键词全匹配。已挂载快照时，BM25F 需要选定一个来源。`source=board` 可用 `tagged=true` 或 `tagged=false` 区分是否识别出技能，省略则返回两类。[精简文件导出和挂载](../deploy/staging/)

使用 `JOBFIT_BOARD_DIR` 启用[在线换批](../deploy/staging/README.md#自动更新测试站)。该配置与 `JOBFIT_BOARD_FILE` 互斥。`GET /api/jobs/options` 返回 `board.batch`、`board.latest` 和 `boardUpdate`。最后一项仅包含检查状态、上次成功时间和下次计划时间，不公开文件路径、下载地址或内部错误信息。精简岗位搜索结果带有 `boardBatch`，取自本次查询使用的快照。客户端发现批次与页面上的数量和筛选项不一致时重新读取选项。

**关键词全匹配**　省略 `retrieval` 或指定 `retrieval=keyword`，搭配常规排序参数即可使用。

关键词可以用空格分隔，常见中英文组合也支持连写，如 `广州Java后端实习`。每个词都需命中一个字段，类型词检查岗位类型，常见方向词不会仅凭描述中出现的协作岗位就被匹配。技术名称按完整词项比较，区分 Java 和 JavaScript，支持 JS、K8s、Vue 3 等别名和全角输入。标点本身无法匹配岗位。

每条搜索结果的 `hits` 记录原词、命中字段和实际匹配词，`relevance` 是各词最优命中权重之和，岗位 6、公司 5、方向 4、技能 3、城市或类型 2、描述或行业 1。相关度排序同分时比较简历分数和岗位 ID。关键词只影响检索，不改变简历分数。该规则排序可在离线演示中直接使用。

默认使用编号 0 的演示简历，正数编号仅允许本人使用。技能按命中比例计 60 分并四舍五入，学历达标 15 分，相关经历月数达标 10 分，意向城市符合或不限 10 分，岗位薪资上限达到期望值 5 分。技能只比对显式标签，目标岗位和项目描述不参与计分。它衡量简历与条件的对应关系，不能预测录用率。

精简岗位最多比较技能 60 分、学历 15 分和城市 10 分。缺少学历或城市时剔除对应分值。精简文件不提供薪资和经验月数，二者不参与评分。未识别到技能时 `match.total` 为 `null`，界面显示「暂不评分」，按匹配度排序时排在有分数的岗位之后。

公共词表在 [skills.json](src/main/resources/skills.json)，[SkillDictionary.java](src/main/java/com/jobfit/profile/SkillDictionary.java) 读取标签与别名。编辑器、保存和计分共用归一化规则，识别全半角、空白、大小写和列出的别名。JS 与 JavaScript 等价，Java 与 JavaScript 分开处理。词表外的自定义标签仍可保存。

### 个人投递记录

V5 新增独立的 job_application 表。每条记录属于当前登录账号。收藏、岗位、简历的编辑和移除不会级联删除投递记录。保存的是当时的岗位摘要、可选的简历版本名称与跟进信息。所有接口都不会访问招聘链接、发送消息或代为投递。

- 创建时在 `postingId` 和 `listing` 中二选一。前者从已有岗位读取信息，后者只接受 title、company、city、jobType、sourceUrl（不含账号信息的 HTTPS 链接）和可选 deadline。来源快照不接受职位正文。每个账号对同一原文链接或同一无链接的岗位只能保留一条记录。
- 创建和更新都需提供 `progress` 对象。stage 支持 PLANNED、APPLIED、TEST、INTERVIEW、OFFER、CLOSED，resumeTitle 和 note 可为空字符串。日期 appliedOn 和 followUp 可省略。投递日按北京时间校验，不得晚于今天，跟进日不得早于投递日。
- 更新时提交最新 revision 和 progress。删除时通过查询参数传 revision。版本不符返回 409，跨账号操作返回 404。修改时使用单条带账号和版本条件的更新语句，避免两个页面静默覆盖同一条备注。

V7 迁移在常规安装中清除 V3 留下的 24 条虚构岗位，保留旧收藏的账号和岗位编号。个人投递记录独立保存。演练及自动测试才会启用虚构样本。精简岗位以原文链接生成稳定编号，收藏时另存快照，以便更新批次后找回已退出的岗位。

## 接入自行核对的招聘信息

启动前把 `JOBFIT_IMPORT_FILE` 设置为本地 UTF-8 JSON 文件的绝对路径。只读取自己有权使用的事实摘要，不自动访问第三方网站。原始数据放在已忽略的 `data/private/`。导入按来源 URL 去重，核对日期更新的版本会保留原岗位 ID 和收藏。撤下的职位请从导入文件移除再由管理员下架。来源校验仅接受实习僧、牛客和百度校招对应的 HTTPS 域名。

字段见 `jobs/SourceImporter.java` 中的 Source 记录。日期使用 YYYY-MM-DD。deadline 允许为空，多城市用“、”分开，技能标签内用“ / ”表示多选一。来源页没有明确过去工作时长要求时，不能把将来的实习时长填成已具备的经验。

- `source` 支持 `board`（精简快照）、`public`（单独导入）、`custom`（自建）、`all`（全部）和 `sample`（演练及测试）。挂载精简快照后，未指定来源的普通搜索默认查快照。收藏可以跨来源查看。
- unit 为 DAY（日薪）或 MONTH（月薪）时金额均为人民币元。NEGOTIABLE（面议）和 UNKNOWN（未披露）的两个金额字段均用 null。只有提供相同单位的数字才能排序或比较范围，金额查询省略 unit 时默认按月薪。
- 简历的期望薪资是月薪。日薪、面议、未披露时跳过薪资分，未注明经验月数时跳过经验分。最终得分按可比较的分值折算成百分制。例如只可比较技能、学历和城市，满分就从 100 调整为 85。
