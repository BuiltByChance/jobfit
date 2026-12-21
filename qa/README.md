# 在隔离环境中验证 JobFit

先在项目根目录执行 `Build-JobFit.cmd` 生成带前端的 JAR。以下命令均在项目根目录运行，使用 Java 21 或更高版本和 Python 3.11+。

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

使用 `--suite all` 可在同一个临时服务运行两套验证，此时需要同时满足浏览器测试的依赖。性能测试单独运行只需要 Python 标准库、Java 和 JMeter。

[测试计划](search.jmx) 固定请求 127.0.0.1，不跟随重定向。五个 GET 场景分别验证示例首页、公司和岗位关键词、JS 别名、广州实习组合条件、无结果查询。请求状态码、结果总数以及岗位 ID、分数或空列表都需要符合预期。数据或接口字段变化后需复核断言。

- 先执行 5 轮共 25 次预热，不计入结果。随后依次运行 1、4、8 个用户，每组在 2 秒内启动，每个用户循环 25 轮，每次请求前固定间隔 50 毫秒。默认正式请求数为 125 + 500 + 1000。用 `--users 1 4 --loops 10` 可以调整规模。
- 每组输出原始 CSV 格式的 `results.jtl`、`metrics.json` 和 [JMeter 仪表板](https://jmeter.apache.org/usermanual/generating-dashboard.html)。CLI 只要出现断言失败、缺失场景或缺失仪表板就会以非零状态退出。
- [汇总逻辑](load.py)按整组与单个场景分别计算指标。响应时间取 elapsed，P95 和 P99 使用排序后最接近上方整数的名次。错误率为失败样本数除以总请求数。吞吐量为样本数除以首个请求开始到最后一个请求结束的秒数，其中包括用户的间隔时间。
- 不同组在同一个 JVM 上顺序执行，JIT、缓存和本机其他程序都可能影响结果。数据只适用于 24 个虚构岗位和临时 H2 库，不代表 MySQL、网络部署或万级 Python 索引的容量。
