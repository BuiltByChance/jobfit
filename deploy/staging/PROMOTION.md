# 从独立测试站切换到正式网址

目标是让测试账号、已授权的模型、额度、简历和历史记录随应用一起启用。测试站的 MySQL、检索服务、精简岗位目录和定时更新程序继续工作。原课程站使用另一套数据库，保持原样以便回退。两边的账号 ID 只在各自数据库内有效，不能把一边的授权名单交给另一边。

## 切换之前

1. 先用 `python deploy/staging/check_storage.py --promotion` 演练。脚本创建带随机名称的独立 Compose 项目、练习数据库和虚构账号，核对备份恢复、站点切换、切回测试路径以及账号隔离。它使用占位密钥，只查询授权状态，不请求模型。
2. 选定同一个完整 Git 提交，分别运行 `python -m deploy.staging.artifacts build <提交> <测试输出>` 和 `python -m deploy.staging.artifacts build <提交> <正式输出> --live`。两次都使用全新输出目录。记录各自的清单摘要。根路径和测试路径的静态资源不能互换。
3. 核对服务器的项目名、容器健康状态、应用镜像 ID、数据卷名、磁盘和内存。对现有应用镜像打保留标签，记录源码位置，备份 Nginx 的实际配置和数据库。备份只放在有访问控制的服务器目录中。检查备份完整性，不输出账号内容、口令、名单或密钥。
4. 按[部署说明](README.md)使用原来的项目名和环境文件，在新源码目录构建 `app`。先验证测试站，再构建根路径版本。两次都先从候选镜像提取 `/app/jobfit.jar`，运行 `python3 -m deploy.staging.artifacts check-jar <候选包> <对应清单摘要>`。核对镜像中的提示词与版本登记。通过后才替换应用。

## 同一套数据库只运行一个对外服务

以下命令以服务器的独立部署目录为例。沿用原有的路径、端口与五份配置。若模型原先关闭，则省略 `ai.yaml` 并保持关闭。不要用 `docker compose config` 在共享终端打印展开的配置。

```sh
stack() {
  docker compose --env-file /opt/jobfit-staging/runtime.env -p jobfit-staging \
    -f deploy/staging/compose.yaml -f deploy/staging/mysql.yaml \
    -f deploy/staging/catalog.yaml -f deploy/staging/refresh.yaml \
    -f deploy/staging/ai.yaml "$@"
}
live() { stack -f deploy/staging/live.yaml "$@"; }
```

- 测试路径使用 `stack build app`。核验后执行 `stack up -d --no-deps --no-build --wait --wait-timeout 180 app`。用多个独立访客会话检查检索、简历对照、错误率、容器重启次数和版本一致性。若跨越定时更新窗口，按同一批次比较。出现问题先恢复原测试站，正式网址不动。
- 正式路径使用 `live build app`。核验后执行 `live up -d --no-deps --no-build --wait --wait-timeout 180 app`。应用仍只监听主机回环地址。数据库不迁移，旧会话失效。测试入口会短暂停止服务，根路径完成自检前保留课程站。
- 使用 `/api/session`、`/api/jobs/options` 和一次 BM25F 查询检查回环端口上的根路径。核对岗位数量、是否连接持久库、是否设置独立的安全 Cookie。测试版用 `JOBFIT_STAGING_SESSION`，正式版改用 `JOBFIT_LIVE_SESSION`，原课程站的 Cookie 不会被转发。
- 在现有的 HTTPS 配置里保留证书、域名检查、请求大小和日志限制。在 http 层加载一次 [live-limits.conf](live-limits.conf)，在 HTTPS 的 server 层用 [live-route.conf](live-route.conf) 代替旧的根路径和测试路径代理。执行 `nginx -t` 成功后再平滑重载。旧测试站首页临时跳转到根路径，旧 API 返回 410，浏览器不会把未完成的写操作重放到正式站。
- 验收后记录当前源码位置、正式版与测试版镜像 ID 和部署方式。下次更新正式版继续带上 `live.yaml`。保留旧课程站和数据库的回退资料。切换前后核对数据库、检索和更新容器的 ID 和启动时间。

## 只读验收与回退

```sh
python -m deploy.staging.verify https://example.org --persistent --auto --dist <测试输出>
node jobfit-frontend/scripts/check-staging.mjs https://example.org/staging/
python -m deploy.staging.verify https://example.org --live --persistent --auto --dist <正式输出>
node jobfit-frontend/scripts/check-staging.mjs https://example.org/
```

前两项在测试期运行，后两项在正式切换后运行。脚本验证 HTTPS、登录会话范围、全量静态文件、数据状态、排序、对照入口和访客材料不外传。不会注册公网账号。另检查旧测试路径的跳转、模型开关和错误日志。

若根路径应用检查失败，把保留的测试镜像重新标记为该项目的应用镜像，使用原测试配置与 `--no-build` 只重建 `app`。若 Nginx 已切换，先确认旧课程站在原端口健康，恢复 Nginx 备份，检查语法再平滑重载。两个数据库均保留。普通应用回退不需要覆盖数据卷。
