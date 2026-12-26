# 在已有 HTTPS 站点下部署 BM25F 测试版

[测试入口](https://119.29.135.147/staging/)使用路径 `/staging/`。在「岗位发现」输入 **云帆 Java** 即可试用，访客无需注册。本次[测试站版本 2bf8a06](https://github.com/BuiltByChance/jobfit/tree/2bf8a0663d3fa3dae67f48d7cbefa67dee41606c)与[根站版本 8b2cc59](https://github.com/BuiltByChance/jobfit/tree/8b2cc59ea225301c944567bfd0dda0d9f8f901a2)独立运行。

| 请求或数据 | 去向 |
| --- | --- |
| `/staging/` 页面、静态文件和 API | Nginx 保留前缀，转发到 `127.0.0.1:18095` 的 Spring Boot 应用 |
| 站内 BM25F 计算 | 应用通过 Compose 内部网络调用 `ranker:8767`。浏览器只请求站内 API |
| 测试账号、简历、收藏、投递 | 测试应用的 H2 内存库，初始只有 24 条虚构岗位。重启应用即清空练习记录 |
| 根路径下的演示站 | 保持原来的应用和 MySQL，不连接测试网络 |

请使用虚构资料和单独的练习密码。测试站使用 `JOBFIT_STAGING_SESSION`，作用域为 `/staging`，设置了 `Secure`、`HttpOnly` 和 `SameSite=Lax`。代理只向测试应用转发该 Cookie，测试版不读写根站保留的简历编号。两个路径仍在同一个浏览器源下。需要运行不受信任的代码时，应另用独立的域名和环境。

## 启动应用和排序服务

准备一份从公开提交导出的独立源码目录，不要带入本机的环境文件、凭据、招聘数据或数据库。下面的命令在该版本的仓库根目录执行。主机需要 Docker、Compose 插件，以及已可用的 Nginx HTTPS 入口。

```sh
docker compose -p jobfit-staging -f deploy/staging/compose.yaml build
docker compose -p jobfit-staging -f deploy/staging/compose.yaml up -d --no-build --wait --wait-timeout 135
docker compose -p jobfit-staging -f deploy/staging/compose.yaml ps
curl -fsS 'http://127.0.0.1:18095/staging/api/jobs?source=sample&retrieval=bm25f&sort=relevance&q=%E4%BA%91%E5%B8%86%20Java'
```

应看到两个服务均为 `healthy`，响应中的 `ranking.model` 为 `bm25f`，`total` 为 9。应用只映射回环端口，排序服务没有主机端口。若设置了 `JOBFIT_STAGE_PORT`，还需同步更改下文代理的上游端口和本机检查地址。不要对公网开放这两个服务的端口。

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

脚本核对静态资源、访客会话、示例数据、两种搜索方式、分页、广州筛选和按匹配度重排。还会逐条核对贡献之和，验证首条结果的相关度为 4.8321、简历匹配度为 90%。可另按[根站访客检查](../../docs/testing.md#以访客身份检查线上演示站)复核原站点。

更新时保留上一个可用版本，核对两个 `include` 都指向预期版本。若需回到上一版，在它的源码目录启动同名测试项目并恢复对应的代理配置。若需撤下测试站，只移除这两条测试 `include`，验证 Nginx 配置、平滑重载并复核根站，再在测试版源码目录运行下面的命令。停止测试应用会清空练习记录。

```sh
docker compose -p jobfit-staging -f deploy/staging/compose.yaml stop
```
