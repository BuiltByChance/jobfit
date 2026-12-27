# 从公开源码运行 JobFit

Vue 和 React 先构建为静态资源，再由 Maven 将它们和 Spring Boot 打入同一个 JAR。一个镜像可以按下表选择存储方式。构建输入不含开发机的简历、数据库、密钥或检索索引。要接入真实岗位精简快照与 Python 排序服务，参阅[测试站部署](../staging/)。

| 启动方式 | 初始内容 | 重建应用后的结果 |
| --- | --- | --- |
| `JOBFIT_MODE=mysql` | 常规界面，新库仅有示例简历，岗位需另行导入或创建 | 连接原数据库并重新登录，账号、简历、真实岗位收藏和投递记录仍在 |
| 默认值 `tour` | 「临时演示」，24 条示例岗位和 1 条自建实习岗 | 内存库随进程退出，练习记录清空 |

有一台 Linux 服务器时可以直接运行下方的 Compose 方案。已有托管数据库时可以单独部署应用镜像。仅需短期演示且不希望在服务器编译时，也可以使用 [Linux 演示包](../tour/)。

## 在一台服务器上运行应用和 MySQL

准备干净的仓库副本，安装 Docker Engine、Compose v2 或更新版本和 OpenSSL。从仓库根目录执行命令。首次构建需能访问镜像仓库、npm 和 Maven Central，编译阶段比运行阶段更占用资源。

### 首次创建口令

两个密码各生成一次。将它们和备份分开保管。脚本只创建缺失的文件，避免覆盖正在使用的密码。目录仅限属主进入。容器读取单独挂载的文件，应用容器无法读取数据库管理员口令。

```sh
(
  set -eu
  umask 077
  mkdir -p .secrets/web
  chmod 700 .secrets/web
  for name in app_password root_password
  do
    file=".secrets/web/$name"
    if [ ! -e "$file" ]; then
      openssl rand -hex 32 > "$file"
      chmod 444 "$file"
    fi
    test -s "$file"
  done
)
```

这里用权限为 `700` 的私有目录限制宿主机访问。挂载后，普通用户运行的 Java 进程也需要能读到应用口令。已有密钥目录时可通过 `JOBFIT_SECRETS_DIR` 指向目录的绝对路径。不要把该目录提交到 Git 或拷入镜像。

### 启动并接入 HTTPS

```sh
docker compose -f deploy/source/compose.mysql.yaml up -d --build --wait
docker compose -f deploy/source/compose.mysql.yaml ps
curl -fsS http://127.0.0.1:18094/api/jobs/options
```

[Compose 配置](compose.mysql.yaml) 把应用端口限制在宿主机的回环地址，MySQL 8.4 只连接内部网络。首次启动会创建 `jobfit_web` 库，应用以 `jobfit_app` 身份执行迁移。检查两个服务都处于健康状态，接口响应中的 `publicCount` 应为 0。

将宿主机的 [Caddy](../Caddyfile) 或 [Nginx](../jobfit.nginx.conf) 上游改为 `127.0.0.1:18094`，替换示例域名和证书路径。使用 `JOBFIT_LOCAL_PORT` 调整端口时同步更新代理。浏览器打开可信的 HTTPS 地址，站点和 `/api/` 共用同一来源。登录 Cookie 只通过 HTTPS 传输。不要对公网开放 MySQL 或回环端口。

只有独立公网 IPv4 时，可改用 [IP 证书和 Nginx](../ip/)。此方案需要通过公网验证并持续自动续期。若平台已提供可信的 HTTPS 地址，可使用平台入口。

### 复验容器重建

1. 在独立的 MySQL 测试环境中准备一个自建或导入岗位。注册练习账号，从示例创建并保存一份自取名的简历。查找并收藏准备好的岗位，在「记录进度」中保存一条有备注的面试记录。
2. 在维护窗口执行下列命令。第一条会短暂中断服务，正常情况下会保留命名卷。第二条用原项目名、卷和口令重建应用及数据库容器。
3. 打开新的无痕窗口。登录前应看不到私人简历。重新登录后核对简历名称、收藏的岗位、面试状态和备注。再次退出后检查隐私隔离。

```sh
docker compose -f deploy/source/compose.mysql.yaml down
docker compose -f deploy/source/compose.mysql.yaml up -d --wait
```

数据保存在 `mysql_data` 命名卷中。**不要执行 `down -v` 或删除数据卷。** 迁移主机、升级或清理 Docker 前，单独备份数据库并验证恢复。修改密码文件不会同步更改已有数据库账号的密码。若已有数据意外消失，先检查 Docker 上下文、项目名称、卷和数据库地址。

## 由平台单独运行应用

选择支持从 Git 仓库构建 Docker 镜像、提供 HTTPS 入口的 Web 服务。首次试运行宜关闭自动发布，避免后续提交打断演示。选择方案前查看休眠规则、资源限制与费用。

| 配置 | 取值 |
| --- | --- |
| 仓库 | `https://github.com/BuiltByChance/jobfit` |
| 分支与构建上下文 | `main`，仓库根目录 `.` |
| Dockerfile 路径 | `deploy/source/Dockerfile` |
| 启动命令 | 留空，使用镜像中的入口 |
| 容器端口 | 读取平台注入的 `PORT`，未设置时为 `8080` |
| 健康检查 | HTTP GET `/api/jobs/options`，就绪后返回 200 |
| 实例数 | 1。登录会话保存在应用进程中 |
| 域名与代理 | 用同一 HTTPS 地址提供网页和接口，保留 `/api/` 前缀和 Cookie |

### 已有独立 MySQL

在平台上设置 `JOBFIT_MODE=mysql`。提前创建专用空库和只对该库有读写及迁移权限的应用账号。外部数据库要能从部署环境访问，按数据库服务商的要求配置受信任的 CA 和主机名校验。

| 环境变量 | 用途 |
| --- | --- |
| `JOBFIT_DB_URL` | 示例 `jdbc:mysql://db.example.com:3306/jobfit_web?connectionTimeZone=UTC&sslMode=VERIFY_IDENTITY`，替换主机名和库名，不在 URL 放凭据 |
| `JOBFIT_DB_USER` | 专用应用账号 |
| `JOBFIT_DB_PASSWORD_FILE` 或 `JOBFIT_DB_PASSWORD` | 可读的挂载密钥文件路径或平台密钥变量，二选一 |

确保数据库本身可以持久化。应用所在平台能提供 HTTPS 网址，不代表它也提供 MySQL。仅应用休眠或重启后，已有会话需要重新登录。配置不完整、连接失败或迁移失败时，应用不会切换到演示库。

### 仅作短期体验

保留默认模式且不传数据库配置。先在目标网络验证平台提供的 HTTPS 主机名可以访问。低算力实例首次启动可能超过一分钟。用 [两分钟演示](../../demo/tour/) 中的虚构资料核对两版简历的 100% 和 90% 匹配结果，再查看 Docker 差异和投递记录。

## 在本机检查镜像

请使用支持 `RUN --mount=type=cache` 的 Docker BuildKit。构建器在 `jobfit-web-maven` 中复用 Maven 仓库。改动前端后仍会重新生成 JAR，但可复用已经下载的依赖。缓存位于构建机，最终运行镜像只复制 JAR、启动脚本和演示用的 SQL 文件。只让相互信任的构建任务共用同一构建器。

第一次构建、清理缓存后或新增依赖时仍需要联网。要验证缓存，先正常构建一次，再在临时副本中修改 `jobfit-frontend/index.html` 的标题。仅将 Maven 步骤改成 `RUN --network=none --mount=type=cache,id=jobfit-web-maven,target=/root/.m2/repository,sharing=locked mvn -o -B -ntp -Pweb -DskipTests package`，在同一个构建器中重建。检查该步骤确实运行，并验证新标题进入 JAR。这个检查只限制 Maven 步骤的网络，Node 和基础镜像仍可能需要联网。

```sh
docker build --file deploy/source/Dockerfile --tag jobfit-preview .
docker run --rm -i --network none --entrypoint /bin/sh jobfit-preview -s < deploy/source/test-entrypoint.sh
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

## 发布前核对

- 换一台设备、一个网络打开 HTTPS 地址，检查浏览器证书、登录、刷新、数据隔离和退出。仅通过回环端口的检查无法证明外网可用。
- 对照选择的存储方式验证重启后的预期。登录反复失效时，检查实例是否重启、是否有多个副本以及代理是否保留 Cookie。
- 明确说明休眠策略及数据保留周期，检查费用与用量。分享已实测可访问的网站地址。

[Dockerfile.dockerignore](Dockerfile.dockerignore) 只放行构建所需的源码、配置与虚构示例。请使用干净的 Git 快照。容器构建运行前端类型检查和打包，后端跳过测试。完整的验证命令见[测试与复现](../../docs/testing.md)。
