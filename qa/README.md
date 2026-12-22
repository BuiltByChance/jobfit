# 在隔离环境中验证 JobFit

以下命令均在项目根目录运行，使用 Java 21 或更高版本和 Python 3.11+。

如果演示正在运行，可以用 `python qa/verify_release.py` [在临时目录验证当前 Git 提交](../docs/testing.md#演示期间验证最新提交)。这条命令负责独立构建和运行浏览器测试。下文的单项浏览器和接口测试使用 `jobfit-backend/target/web/jobfit.jar`，需先运行 `Build-JobFit.cmd`。

## 计薪单位的逻辑覆盖与基本路径

运行 `python qa/salary_coverage.py`，需要 Maven，无需启动 Web 服务。可以用 `--maven-repo work/m2` 指定本地依赖缓存。每组单独运行 [SalaryUnitTest](../jobfit-backend/src/test/java/com/jobfit/jobs/SalaryUnitTest.java) 的相应用例，每次重新采集 JaCoCo 数据。不要同时运行另一个写入同一 Maven 目录的测试。

测试对象是 [JobSearch.effectiveUnit()](../jobfit-backend/src/main/java/com/jobfit/jobs/JobSearch.java)。若有最低薪资 A、最高薪资 B 或薪资排序 C，就需要可比较的单位。D 表示单位缺省，E 表示已指定的单位不在月薪和日薪中。流程如下。

```mermaid
flowchart TD
    S([开始]) --> P{A 或 B 或 C}
    P -- 否 --> R[保留原单位]
    P -- 是 --> D{单位缺省}
    D -- 是 --> M[默认月薪]
    D -- 否 --> E{既非月薪也非日薪}
    E -- 是 --> X[抛出参数异常 400]
    E -- 否 --> R
    R --> Z([结束])
    M --> Z
    X --> Z
```

用例名后三位表示 A、B、C 的输入值，1 为真。Java 的短路求值使某些条件不被执行。例如 `u111` 中 A 为真便跳转到 D，B 和 C 的输入均为真，实际均跳过。展开复合判定后的控制流图有 10 个节点、14 条边。三处退出共享终点，环路复杂度为 14 − 10 + 2 = 6。

```mermaid
flowchart LR
    S([S]) --> A{A}
    A -- 真 --> D{D}
    A -- 假 --> B{B}
    B -- 真 --> D
    B -- 假 --> C{C}
    C -- 真 --> D
    C -- 假 --> R[R]
    D -- 真 --> M[M]
    D -- 假 --> E{E}
    E -- 真 --> X[X]
    E -- 假 --> R
    M --> Z([Z])
    R --> Z
    X --> Z
```

| 设计目标 | 用例 | 检查方式 |
| --- | --- | --- |
| 语句 | 100、101、110 | 三个 if 均求值，两处 return 与一处 throw 均执行 |
| 判定 | 上一组加 000 | 三个源代码判定各出现真、假两种结果 |
| 条件 | 000、001、010、100、110 | A 至 E 各实际求值为真和假，跳过的条件不计 |
| 条件组合 | 000 至 111 | 首个判定的 8 种输入组合，另覆盖 D 和 E 的两种取值 |
| 基本路径 | 100、101、110、010、001、000 | 按此顺序每条路径都增加至少一条新边，最终经过所有边 |

在 `work/qa/salary-<时间>/` 查看 `coverage.json` 与五份方法级 XML。JUnit 输出提供真实输入、预期和返回值，`jacoco` 保存实测指令、分支、行和复杂度计数。`path`、`conditions`、`decisions` 和 `model` 按源码及输入推导，跳过的条件为 `null`。脚本交叉检查分支总数、覆盖数和复杂度。JaCoCo 的行覆盖不能直接当作语句覆盖，分支覆盖也不能说明所有输入组合都已验证。

## 岗位筛选的黑盒测试

在根目录执行 `python qa/run.py --suite filters`，只需要打包版、Java 和 Python 标准库。[筛选用例](filters.py) 通过临时服务的 `GET /api/jobs` 访问演示数据，固定选择示例来源并搜索“云帆 Java”。基准岗位为广州的校招 Java 后端开发工程师，编号 24，月薪 12,000 至 18,000 元。

- **等价类 E01–E18** 覆盖未填写、日薪与月薪、面议与未披露、正反区间、格式错误和超出整数范围等情况。HTTP 200 的空列表和 HTTP 400 的参数错误分别检查。
- **边界值 B01–B18** 对最低和最高薪资分别检查 −1、0、1、199999、200000、200001。另将最高薪资放到岗位下限 12000 元两侧，将最低薪资放到上限 18000 元两侧，分别检查刚好接触和相差 1 元的情况。
- **因果图和决策表 D000–D111** 三位依次代表城市匹配、招聘类型匹配、薪资有交集。城市取广州或深圳，类型取校招或实习，最低月薪取 18000 或 18001 元。下图仅适用于这组参数合法的请求。

```mermaid
flowchart LR
    A[城市匹配] --> AND((且))
    B[招聘类型匹配] --> AND
    C[月薪区间有交集] --> AND
    AND -- 真 --> Y[返回岗位 24]
    AND -- 假 --> N[返回空列表]
```

| 用例 | D000 | D001 | D010 | D011 | D100 | D101 | D110 | D111 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 城市匹配 | 否 | 否 | 否 | 否 | 是 | 是 | 是 | 是 |
| 招聘类型匹配 | 否 | 否 | 是 | 是 | 否 | 否 | 是 | 是 |
| 薪资有交集 | 否 | 是 | 否 | 是 | 否 | 是 | 否 | 是 |
| 预期条数 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |

在输出目录的 `filters.json` 查看每次请求的参数、预期和实际结果。命中时还核对岗位编号、公司、城市、类型和薪资等字段，错误请求检查具体提示。任一用例不符会使运行器以非零状态退出。

## Selenium 浏览器流程

```powershell
python -m venv work/qa-venv
work/qa-venv/Scripts/python.exe -m pip install -r qa/requirements.txt
work/qa-venv/Scripts/python.exe qa/run.py
```

需要安装 Microsoft Edge。第一次运行时 Selenium Manager 可以获取对应的驱动。离线运行可通过 `--driver` 指定现有的 msedgedriver 可执行文件。[微软的版本匹配说明](https://learn.microsoft.com/en-us/microsoft-edge/webdriver/)要求浏览器和驱动版本的前三段相同。

### 可选的 Windows 驱动检查

手动下载驱动或 Edge 更新后，可先用 [Test-EdgeDriver.ps1](Test-EdgeDriver.ps1) 检查本机的浏览器和驱动。它只读取文件版本和 Windows 的签名验证结果，不会启动这两个程序、安装驱动或修改系统配置。运行 JobFit 应用本身无需此步骤。

```powershell
.\qa\Test-EdgeDriver.ps1
```

默认在稳定版安装目录查找 Edge，从 `work/qa-tools/edge/msedgedriver.exe` 读取驱动。使用其他位置或 Edge 通道时，可传入 `-DriverPath` 和 `-BrowserPath`，指向实际测试所用的两个文件。脚本检查签名状态、发布者和原始文件名，然后比较版本号前三段。

若版本不同，请从[微软的 WebDriver 页面](https://developer.microsoft.com/en-us/microsoft-edge/tools/webdriver/)选择对应构建。若签名状态异常，请先核实下载来源和 Windows 验证结果。[Authenticode](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/authenticode) 用于核对发布者及已签名内容的完整性。有效签名无法排除程序自身的缺陷。

### 运行范围与产物

[运行器](run.py)只启动项目自己的 JAR，选择本机临时端口、独立目录和 H2 演示配置，移除传给子进程的 JobFit 与 Spring 环境变量。核对初始库仅有 24 个可追溯到演示迁移的示例岗位且外部来源为零，再运行测试。结束时关闭本次启动的进程并释放临时目录。

[浏览器脚本](browser.py)使用全新无头 Edge 会话和随机测试账号。检查列表与检索、注册后接续收藏、简历副本的技能确认、同一岗位的分数变化、原件隔离、面试进度、刷新恢复、删除进度后保留收藏以及退出登录。每个检查点保存一张截图。浏览器步骤互相关联，一处断言失败会停止后续检查。

默认产物在 `work/qa/<时间>/`，包含应用日志、截图和 `results.json`。JSON 记录 JAR 的 SHA-256、运行时间、浏览器和 Selenium 版本、检查内容及截图名。也可以用 `--jar` 指定另一个 JobFit 演示包，用 `--output` 指定不存在的目录。测试结果应保持在本地。

## JMeter 本机检索测量

下载并校验 [Apache JMeter 5.6.3](https://jmeter.apache.org/download_jmeter.cgi) 二进制压缩包，解压到 `work/qa-tools/` 或自行指定其他目录。示例如下。

```powershell
python qa/run.py --suite load --jmeter-home work/qa-tools/apache-jmeter-5.6.3
python -m unittest discover -s qa -v
```

使用 `--suite all` 可在同一个临时服务依次运行接口、浏览器和性能测试，此时需要同时满足浏览器测试的依赖。性能测试单独运行只需要 Python 标准库、Java 和 JMeter。

[测试计划](search.jmx) 固定请求 127.0.0.1，不跟随重定向。五个 GET 场景分别验证示例首页、公司和岗位关键词、JS 别名、广州实习组合条件、无结果查询。请求状态码、结果总数以及岗位 ID、分数或空列表都需要符合预期。数据或接口字段变化后需复核断言。

- 先执行 5 轮共 25 次预热，不计入结果。随后依次运行 1、4、8 个用户，每组在 2 秒内启动，每个用户循环 25 轮，每次请求前固定间隔 50 毫秒。默认正式请求数为 125 + 500 + 1000。用 `--users 1 4 --loops 10` 可以调整规模。
- 每组输出原始 CSV 格式的 `results.jtl`、`metrics.json` 和 [JMeter 仪表板](https://jmeter.apache.org/usermanual/generating-dashboard.html)。CLI 只要出现断言失败、缺失场景或缺失仪表板就会以非零状态退出。
- [汇总逻辑](load.py)按整组与单个场景分别计算指标。响应时间取 elapsed，P95 和 P99 使用排序后最接近上方整数的名次。错误率为失败样本数除以总请求数。吞吐量为样本数除以首个请求开始到最后一个请求结束的秒数，其中包括用户的间隔时间。
- 不同组在同一个 JVM 上顺序执行，JIT、缓存和本机其他程序都可能影响结果。数据只适用于 24 个虚构岗位和临时 H2 库，不代表 MySQL、网络部署或万级 Python 索引的容量。

## 离线查看用例、路径和实测结果

在同一次构建后运行下列命令，示例路径需要是未使用的新目录或新文件。

```powershell
python qa/salary_coverage.py --output work/qa/white
python qa/run.py --suite filters --output work/qa/http
python qa/report.py --coverage work/qa/white --run work/qa/http --output work/qa/filters.html
```

打开生成的页面，切换用例组比较覆盖范围，再选择一个用例查看执行条件和预期输出。流程图将首个复合判定合并为 P，控制流图按短路顺序展开为 A、B、C。页面还可切换薪资端点、展开请求记录、按条件组合查阅决策表。

若要增加两轮性能对照，用已配置 Selenium 的 Python 环境运行以下命令。首轮和复测都使用相同的 JAR 与相同的测试步骤，每轮都启动全新的服务。

```powershell
python qa/run.py --suite all --jmeter-home work/qa-tools/apache-jmeter-5.6.3 --output work/qa/first
python qa/run.py --suite all --jmeter-home work/qa-tools/apache-jmeter-5.6.3 --users 8 4 1 --output work/qa/repeat
python qa/report.py --coverage work/qa/white --run work/qa/first --repeat work/qa/repeat --output work/qa/comparison.html
```

[页面生成器](report.py) 校验方法级 XML、用例、返回值和 `JobSearch.class` 的 SHA-256。若提供两轮性能测试，还会比较两个 JAR 的摘要并读取 JTL 重新核算指标。出现版本不符时，用同一套 JDK 与源码重新构建并测试。图中高亮依据输入和源码逻辑推导。JaCoCo 覆盖数按一组用例统计，无法直接获取每次调用的完整轨迹。生成后的页面可独立打开，无需联网。
