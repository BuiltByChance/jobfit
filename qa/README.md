# 在隔离环境中验证 JobFit

先在项目根目录执行 `Build-JobFit.cmd` 生成带前端的 JAR。以下命令均在项目根目录运行，使用 Java 21 或更高版本和 Python 3.11+。

## Selenium 浏览器流程

```powershell
python -m venv work/qa-venv
work/qa-venv/Scripts/python.exe -m pip install -r qa/requirements.txt
work/qa-venv/Scripts/python.exe qa/run.py
```

需要安装 Microsoft Edge。第一次运行时 Selenium Manager 可以获取对应的驱动。离线运行可通过 `--driver` 指定现有的 msedgedriver 可执行文件。[微软的版本匹配说明](https://learn.microsoft.com/en-us/microsoft-edge/webdriver/)要求浏览器和驱动版本的前三段相同。

[运行器](run.py)只启动项目自己的 JAR，选择本机临时端口、独立目录和 H2 演示配置，移除传给子进程的 JobFit 与 Spring 环境变量。核对初始库仅有 24 个可追溯到演示迁移的示例岗位且外部来源为零，再运行测试。结束时关闭本次启动的进程并释放临时目录。

[浏览器脚本](browser.py)使用全新无头 Edge 会话和随机测试账号。检查列表与检索、注册后接续收藏、简历副本的技能确认、同岗变分、原件隔离和退出登录。每个检查点保存一张截图。浏览器步骤互相关联，一处断言失败会停止后续检查。

默认产物在 `work/qa/<时间>/`，包含应用日志、截图和 `results.json`。JSON 记录 JAR 的 SHA-256、运行时间、浏览器和 Selenium 版本、检查内容及截图名。也可以用 `--jar` 指定另一个 JobFit 演示包，用 `--output` 指定不存在的目录。测试结果应保持在本地。
