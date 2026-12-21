# JobFit · 简历与岗位匹配助手

想知道一份实习岗位和自己的简历有多接近？在 JobFit 搜索岗位，选一份简历，展开「评分明细」即可逐项核对技能、学历、经验、城市和薪资。可以直接用示例简历体验。注册后可保存多份简历、切换版本并收藏岗位。

![演示库中的虚构岗位与技能匹配结果](docs/sample-workspace.png)

## 第一次运行

本机验证使用 JDK 25、Maven 3.10、Node.js 24 和 pnpm 11。Java 代码的目标版本为 21。请先在终端确认 `java`、`mvn`、`node`、`pnpm` 可用。

### Windows

在仓库根目录运行或双击 [Start-JobFit.cmd](Start-JobFit.cmd)。初次运行会安装锁定版本的前端依赖、测试并打包，后续直接启动已有 JAR。看到 `Started JobFitApplication` 后打开 [本机首页](http://127.0.0.1:8080/)。在运行窗口按 Ctrl+C 停止。

| 需要做什么 | Windows 命令 |
| --- | --- |
| 启动，检测到 MySQL 配置时优先使用 MySQL | `.\Start-JobFit.cmd` |
| 显式使用 H2 演示库 | `.\Start-JobFit.cmd demo` |
| 使用已配置的 MySQL 开发库 | `.\Start-JobFit.cmd mysql` |
| 更新源码后重新构建，先停止正在运行的打包版 | `.\Build-JobFit.cmd` |

演示库保存在 `jobfit-backend/.jobfit/`。在空目录中直接用 Java 运行打包版也可以体验，数据库会保存在启动目录的 `.jobfit/`。只运行已有的打包版时无需 Node.js 和 Maven。

### 其他系统或分开构建

从仓库根目录执行以下命令。第一组生成前端静态资源，第二组打包并启动应用。

```sh
cd jobfit-frontend
pnpm install --frozen-lockfile
pnpm test
pnpm build

cd ../jobfit-backend
mvn -Pweb clean package
java -jar target/web/jobfit.jar --spring.profiles.active=demo
```

平时开发可分别在后端目录运行 `mvn spring-boot:run`，在前端目录运行 `pnpm dev`。打开 [开发页面](http://127.0.0.1:5173/)，Vite 会把 `/api` 请求转发至本机 8080 端口。打包版和单独启动的后端共用默认端口，任选一种运行方式即可。

## 试一次可复现的匹配

1. 在「岗位发现」选择「示例岗位」，用后端开发示例简历搜索 `云帆 Java`。
2. 打开「Java 后端开发工程师」的评分明细。初始示例简历覆盖 6 组中的 5 组，技能得 50 / 60，其余条件共得 40 分，总匹配度为 90%。
3. 注册本地账号，进入「我的简历」，用「从示例创建」生成一个副本。作为对照实验，在副本中添加 Docker 标签，保存后再查看同一个示例岗位，匹配度应为 100%。
4. 在详情页切换回示例简历，观察分数恢复。收藏岗位后，可在「我的收藏」中再次切换简历。

真实简历只应填写自己确实掌握的技能。当前版本按技能标签匹配，项目经历中的文字不自动加分。简历未提及某项技能只表示需要进一步确认，匹配度不能预测录用结果。

## 岗位与数据

- **真实岗位**来自本地核对并导入的招聘信息。有公开记录时，发现页默认只展示这些记录。详情保留原文链接、核对日期和可用的截止日期，招聘状态请回到原页面确认。
- **示例岗位**有 24 条虚构记录，用于离线演示和自动化测试。公开仓库不含实际招聘数据，空库启动会明确显示示例标识。
- **自建岗位**由管理员录入，单独筛选。收藏页能汇总不同来源的记录，每条示例和自建岗位仍有标识。
- 日薪、月薪、面议和未披露分别保存。选好日薪或月薪后才能按薪资上限排序。日薪不能直接推算月收入，日薪和没有数字的薪资均跳过月薪计分。经验月数未注明时也跳过，最终得分按可比较的条件折算为百分比。

### 在本机检索更大的岗位快照

1. 启动 JobFit 后，在项目根目录双击 [Start-JobSearch.cmd](Start-JobSearch.cmd)。需要 Python 3.11+，没有额外依赖。默认读取自己的 `data/private/tech.jsonl`，文件不存在时使用虚构样本。准备方法见[本地语料说明](jobfit-retrieval/README.md)。
2. 等终端提示“已载入”，打开 [校招与实习检索](http://127.0.0.1:8080/#/lab)。前端开发时也能使用 [5173 页面](http://127.0.0.1:5173/#/lab)。这个入口只在约定的本机地址显示。
3. 输入关键词或点「填入当前简历技能」。确认后点击搜索，按城市、招聘类型、最低学历和职位名缩小范围。切换排序并展开「计算明细」，核对哪些词影响了排序。检索分数和简历匹配度各自独立。

检索服务只在本机 8765 端口接收查询。关闭它不会影响岗位发现、简历和收藏。真实快照不会自动导入应用数据库，也不会被打进 JAR。外部职位的日期和申请资格以招聘单位的原文为准。

## 模块与验证

| 模块 | 实现 | 说明 |
| --- | --- | --- |
| [前端](jobfit-frontend/) | Vue 3、TypeScript、Vite、React | Vue 管理路由、表单和状态，React 在岗位详情内渲染独立评分组件 |
| [后端](jobfit-backend/README.md) | Spring Boot、Spring Security、MyBatis-Plus、Flyway | 账号和会话、简历隔离、岗位检索、匹配、收藏、管理 |
| [检索实验](jobfit-retrieval/) | Python 3.11+ 标准库 | 本地语料筛选、倒排索引、TF-IDF 余弦与 BM25F 对比、逐词得分 |
| [验证说明](docs/testing.md) | JUnit、Vitest、Playwright | H2 与 MySQL 集成测试、组件测试、浏览器流程 |
| [服务器部署示例](deploy/README.md) | 单个 JAR、MySQL、systemd、Caddy 或 Nginx | 域名、HTTPS、外部配置和本地代理验证 |

[后端说明](jobfit-backend/README.md) 包含 MySQL 配置、管理员初始化、API 和来源文件导入方法。服务默认仅监听本机。请保留个人资料、账号配置、原始数据及运行日志在本地。
