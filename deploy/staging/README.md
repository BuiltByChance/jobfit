# 在已有 HTTPS 站点下部署 BM25F 测试版

[测试入口](https://119.29.135.147/staging/)使用路径 `/staging/`。访客可以搜索 **Java**、筛选广州、切换 BM25F 和关键词全匹配。进入详情可看技能出处、查看招聘原文。收藏、简历管理和投递记录需要登录。进度只保存在 JobFit，不会向招聘方提交资料。

| 请求或数据 | 去向 |
| --- | --- |
| `/staging/` 页面、静态文件和 API | Nginx 保留前缀，转发到 `127.0.0.1:18095` 的 Spring Boot 应用 |
| 站内 BM25F 计算 | 应用通过 Compose 内部网络调用 `ranker:8767`。浏览器只请求站内 API |
| 测试账号、简历、收藏、投递 | 持久版使用独立 MySQL 8.4 和外部数据卷。临时检查可用 H2 内存库 |
| 岗位来源 | 应用和排序服务只读挂载同一份精简快照。V7 从普通岗位表中移除旧示例 |
| 根路径下的演示站 | 保持原来的应用和 MySQL，不连接测试网络 |

请使用虚构资料和单独的练习密码。测试站使用 `JOBFIT_STAGING_SESSION`，作用域为 `/staging`，设置了 `Secure`、`HttpOnly` 和 `SameSite=Lax`。代理只向测试应用转发该 Cookie，测试版不读写根站保留的简历编号。两个路径仍在同一个浏览器源下。需要运行不受信任的代码时，应另用独立的域名和环境。

## 固定岗位文件与临时检查

主机需要 Docker、Compose 插件和已有的 HTTPS 入口。把[已启用的批次](../../docs/job-catalog.md)在本机转换成精简文件。需 Python 3.11+ 与 Node.js 24。先确认数据的使用范围，只上传允许公开的字段。不要上传原始招聘正文、简历、数据库、密钥或整个工作区。

```sh
cd jobfit-retrieval
python -B -X utf8 -m jobfit_ir.board --output ../data/private/active.board.jsonl
```

导出时记录返回的 `sha256`、`count` 和 `batch`。把文件单独传至服务器，仅存放在源码和公开目录之外，以摘要作为文件名。以下从独立导出的公开源码根目录执行。把示例中的占位符替换为实际摘要，确保两个容器的 UID 10001 可读该文件。

```sh
digest='<sha256>'
export JOBFIT_BOARD_PATH="/opt/jobfit-staging/data/$digest.board.jsonl"
printf '%s  %s\n' "$digest" "$JOBFIT_BOARD_PATH" | sha256sum -c - || exit 1
stage() {
  docker compose -p jobfit-staging -f deploy/staging/compose.yaml -f deploy/staging/board.yaml "$@"
}
stage config --quiet
stage build
stage up -d --no-build --wait --wait-timeout 160
stage ps
curl -fsS 'http://127.0.0.1:18095/staging/api/jobs?source=board&retrieval=bm25f&sort=relevance&q=Java&size=1'
```

两个服务应均为 `healthy`，响应的 `ranking.model` 为 `bm25f`，`ranking.corpus` 等于导出条数。应用只映射回环端口，排序服务没有主机端口。若设置了 `JOBFIT_STAGE_PORT`，还需同步更改代理的上游端口和本机检查地址。不要对公网开放这两个服务的端口。

每次换批次时使用新路径，同时重建两个容器。保留前一批文件、版本和镜像用于回退。文件缺失时 Compose 拒绝启动，索引与主站的摘要不一致时 BM25F 拒绝混用结果。岗位搜索、评分和收藏不需要原文文件。没有精简文件时，单独运行基础配置会得到空岗位库。

## 保存测试站账号和记录

上面的双文件配置只用于临时检查，重启会清空 H2。要持续保存数据，首次部署前在服务器源码目录外指定私有目录，用下面的三份配置启动。项目名和目录在升级时保持不变。切换前先确认旧内存库中没有需要迁移的内容。

```sh
export JOBFIT_STAGE_SECRETS=/opt/jobfit-staging/secrets
python3 deploy/staging/init_db.py --secrets "$JOBFIT_STAGE_SECRETS"
stage() {
  docker compose -p jobfit-staging -f deploy/staging/compose.yaml \
    -f deploy/staging/board.yaml -f deploy/staging/mysql.yaml "$@"
}
stage config --quiet
stage up -d --build --wait --wait-timeout 200
stage ps
```

`init_db.py` 只在新环境生成随机密钥与 `jobfit-staging_accounts` 外部卷。它拒绝在缺失一方时覆盖或重新生成。密钥目录仅限主机所有者访问。应用只读自己的密码文件，数据库另有独立的 root 密钥。MySQL 不发布主机端口，仅应用能通过隔离网络连接。不要在课程站上复用本目录、卷或数据库。

容器重建后需重新登录。验证时可在下方的 `verify.py` 命令后加 `--persistent`。如需复验数据保留，在本机源码根目录运行 `python deploy/staging/check_storage.py`。它为虚构数据新建随机命名的临时项目，用回环端口写入记录，重建容器后逐项比对，并清理本次测试资源。持久卷可应对容器重建，服务器损坏时仍需要独立的数据库备份和密钥备份。

## 接入现有 Nginx

先备份正在使用的站点配置。下面以[已有的 HTTPS 配置](../ip/https.conf)为例，将 `/srv/jobfit-stage` 替换为这次发布的源码绝对路径。两条指令分别放在以下位置。

1. 在 `http` 内、`server` 外加载一次[限流配置](limits.conf)。如果站点文件本身由 `http` 引入，可放在该文件的 `server` 块之前。

   ```nginx
   include /srv/jobfit-stage/deploy/staging/limits.conf;
   ```

2. 在已有的 HTTPS `server` 内、原 `location /` 之前加载[测试路径](route.conf)。保留原站点的证书、上游和访问日志配置。示例日志使用 `$uri`，不会记录搜索词所在的查询串。

   ```nginx
   include /srv/jobfit-stage/deploy/staging/route.conf;
   ```

`proxy_pass` 的上游地址末尾不要加斜杠。前端资源路径和 Spring 上下文都带 `/staging`。测试流量单独计数，每个 IP 每秒 15 个请求，允许突发 50 个。登录与注册另有每分钟 20 个请求、突发 10 个的限制。

```sh
nginx -t && systemctl reload nginx
```

## 验证和回退

用 Python 3.11+ 在客户端运行[只读检查](verify.py)，参数是 HTTPS 根地址。脚本会自动加上 `/staging/`，默认使用系统证书库。自行部署时替换下方地址。

```sh
python -B -X utf8 deploy/staging/verify.py https://119.29.135.147
```

可追加 `--expect-board 17073` 和 `--expect-batch <批次号>` 核对指定批次。脚本检查静态资源、会话隔离、示例岗位清零、标签数量、搜索分页、广州筛选、按匹配度重排、逐词得分、链接编号和技能出处。仅请求测试站，不访问招聘方网站。另按[根站访客检查](../../docs/testing.md#以访客身份检查线上演示站)复核原站点。

更新时保留上一个可用版本，核对两个 `include` 都指向预期版本。若需回到上一版，在它的源码目录用当时的文件路径、Compose 配置和镜像启动同名测试项目并恢复对应的代理配置。若需撤下测试站，只移除这两条测试 `include`，验证 Nginx 配置、平滑重载并复核根站，再在测试版源码目录运行下面的命令。停止临时 H2 版会清空练习记录，持久版仍保留 MySQL 卷。

```sh
stage stop
```
