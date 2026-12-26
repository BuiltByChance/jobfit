# 从仓库构建临时演示站

有 Docker 构建环境时，可直接从公开源码生成镜像。Vue 和 React 先构建为网页资源，Maven 再把它们和 Spring Boot 打入一个 JAR。运行镜像只需要 Java 21、JAR、启动脚本和一条虚构的实习岗位。已有 [Linux 发布包](../tour/) 时可以直接运行，服务器无需另行编译。

这个入口只用于短期展示。镜像不打包开发机的简历、数据库或检索索引。请仅使用虚构资料。**重启、休眠销毁或重新发布后，账号、简历、收藏和投递记录会清空**。需要长期保留数据时，按 [MySQL 部署说明](../README.md) 配置单独的服务。

## 托管平台参数

选择支持从 Git 仓库构建 Docker 镜像、提供 HTTPS 入口的 Web 服务。首次试运行宜关闭自动发布，避免后续提交打断演示。选择方案前查看休眠规则、资源限制与费用。

| 配置 | 取值 |
| --- | --- |
| 仓库 | `https://github.com/BuiltByChance/jobfit` |
| 分支与构建上下文 | `main`，仓库根目录 `.` |
| Dockerfile 路径 | `deploy/source/Dockerfile` |
| 启动命令 | 留空，使用镜像中的入口 |
| 容器端口 | 读取平台注入的 `PORT`，未设置时为 `8080` |
| 健康检查 | HTTP GET `/api/jobs/options`，就绪后返回 200 |
| 实例数 | 1。登录会话和 H2 数据库都在同一进程 |
| 域名与代理 | 整站通过同一个 HTTPS 地址访问，保留 `/api/` 前缀和 Cookie |

无需设置数据库口令、管理员账号或导入文件。使用平台提供的 HTTPS 主机名时，先在目标网络验证它可以访问。若启动日志显示数据库迁移仍在进行，请给首次启动预留时间。低算力实例的启动可能超过一分钟。

## 在本机验证

在只含公开源码的新目录中，从仓库根目录执行以下命令。需要支持 Dockerfile 专用忽略文件的 Docker BuildKit。首次构建需要从镜像仓库、npm 和 Maven Central 拉取依赖。构建阶段需要的资源高于演示进程本身。

```sh
docker build --file deploy/source/Dockerfile --tag jobfit-preview .
docker run --rm --name jobfit-preview --memory=512m --cpus=1 -e PORT=10000 -p 127.0.0.1:18094:10000 jobfit-preview
```

看到 `Started JobFitApplication` 后，在另一个终端执行以下命令。

```sh
curl -fsS http://127.0.0.1:18094/api/jobs/options
```

返回结果中的 `publicCount` 应为 0。这个回环入口用于核对启动状态。会话 Cookie 带有 Secure 标志，登录验证请使用 HTTPS。结束后用 `docker stop jobfit-preview` 停止这次演示。

## 低算力环境的启动时间

在同一台开发机上用 Java 21 和同一份 [Linux 演示包](../tour/) 比较两次启动。两次都限制应用容器使用 0.1 核和 512 MiB。时间取启动日志 `Started JobFitApplication` 后的 `process running for`，内存取三条浏览器演练结束时应用容器的 `memory.peak`。

| 仅修改应用进程的环境变量 | 进程已运行时间 | 应用内存峰值 | HTTPS 演练 |
| --- | ---: | ---: | ---: |
| 默认 | 122.5 秒 | 200.7 MiB | 3 / 3 |
| `JAVA_TOOL_OPTIONS=-XX:TieredStopAtLevel=1` | 61.2 秒 | 162.1 MiB | 3 / 3 |

每种条件各试一次。该参数限制 JVM 的分层编译，适合在启动较慢的短期演示上试用。数据未包含平台排队、下载镜像和代理就绪时间，也未测量长期吞吐量。保留默认配置时不需要设置这个变量。

## 对外提供链接前

1. 从另一台设备打开平台的 HTTPS 地址。应看到「临时演示」提示、24 条示例岗位和 1 条自建实习岗。
2. 按 [两分钟演示](../../demo/tour/) 建立练习账号，核对同一岗位两份简历的 100% 和 90% 以及 Docker 差异。刷新后应保留投递记录。
3. 用独立的无痕窗口确认看不到上一窗口的简历，退出后也应恢复登录提示。若登录反复失效，先查看实例是否重启、是否有多个副本以及代理是否保留 Cookie。
4. 将验证通过的网站地址提供给访问者。若实例可能休眠，请说明首次打开需等待及临时记录会清空。演示结束后按平台方式停用服务并核对用量。

[Dockerfile.dockerignore](Dockerfile.dockerignore) 只放行构建所需的源码、配置与虚构示例。请使用干净的 Git 快照。容器构建运行前端类型检查和打包，后端跳过测试。完整的验证命令见[测试与复现](../../docs/testing.md)。
