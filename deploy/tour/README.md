# JobFit · Linux 临时演示

这份演示适合短期展示。Vue 主应用、React 评分卡和 Spring Boot API 通过同一站点提供服务。H2 在一个 Java 进程内保存数据，启动时载入 24 条虚构示例和 1 条自建实习岗。只使用虚构资料。**重启、更新、休眠销毁或停止容器都会清空演示账号与记录**，请保持单实例。需要长期保存时，使用仓库的 [MySQL 部署指南](https://github.com/BuiltByChance/jobfit/blob/main/deploy/README.md)。

## 生成发布包

如果拿到的是压缩包，直接从下一节开始。从源码构建时，先在干净的项目目录按 [构建说明](https://github.com/BuiltByChance/jobfit#第一次运行) 生成完整 Web JAR，再在仓库根目录用 Python 3.11 或以上版本运行以下命令。

```sh
python -m unittest discover -s deploy/tour -v
python deploy/tour/bundle.py work/jobfit-tour.tar.gz
```

用 `--jar` 可以指定刚构建的另一个完整 Web JAR。打包器检查网页入口、后端资源和配置版本，按文件清单打包，并拒绝覆盖已有压缩包。它无法鉴别编译产物中硬编码的内容。请在仅含公开源码的工作区构建，不要把开发机的配置、数据库、简历或项目根目录传给服务器。

## 先验证本机入口

在装有 Docker Engine 及 Compose v2 或以上版本的 Linux 主机，新建空目录，放入发布包。以下命令均在这个目录执行。文件名不同可相应调整。

```sh
tar -xzf jobfit-tour.tar.gz
cd jobfit-tour
sha256sum -c SHA256SUMS
docker compose up -d --build
docker compose logs --tail=30 app
curl -fsS http://127.0.0.1:18084/api/jobs/options
```

首次运行需要下载 Java 21 运行镜像。看到 `Started JobFitApplication` 后再发请求，期望 `publicCount` 等于 0。应用限用 1 核、512 MiB 内存，运行时以非特权用户启动，临时目录单独挂载。主机入口只绑定回环地址。如 18084 已被占用，先设置 `export JOBFIT_LOCAL_PORT=18094`，验收命令和现有代理的上游端口也要改成 18094。

已有 Java 21 或以上版本时，也可在解压后执行 `PORT=18084 sh ./start.sh`，默认只监听本机。托管平台使用随包的 Dockerfile 构建时，容器监听环境变量 `PORT` 指定的端口，默认 8080，由平台提供外部 HTTPS 入口。不要向容器注入开发库配置。

## 发布时选一个 HTTPS 入口

- **已有反向代理**。在独立主机名下把整站转发至 `127.0.0.1:18084`，包括 `/api/`，保留请求方法和 Cookie。不要覆盖已有站点。可参照仓库里的 [Caddy](https://github.com/BuiltByChance/jobfit/blob/main/deploy/Caddyfile) 或 [Nginx](https://github.com/BuiltByChance/jobfit/blob/main/deploy/jobfit.nginx.conf) 配置，替换域名及端口。
- **全新主机**。确认有权对外发布，具备可用域名和所需备案，域名已解析到主机，TCP 80 与 443 可达且空闲。将下方示例域名改成自己的主机名，运行合并后的 Compose 配置。Caddy 接收外部请求并转发到容器内部的 8080 端口。不要单独开放 18084、8080 或数据库端口。

```sh
export JOBFIT_DOMAIN=jobs.example.com
docker compose -f compose.yaml -f compose.https.yaml up -d --build
docker compose -f compose.yaml -f compose.https.yaml logs --tail=30 caddy
curl -fsS "https://$JOBFIT_DOMAIN/api/jobs/options"
```

本包强制使用 Secure 会话 Cookie。登录和练习资料生成请通过受信任的 HTTPS 入口验证。服务端不提供管理员演示账号。公开前应按预计人数设置访问范围、流量限制和到期下线时间。这个演示没有为长期运营或大规模注册做容量设计。

## 从另一台设备复验

1. 打开网站，应看到「临时演示」和 90% 的示例匹配度。选择「自建岗位」，确认唯一一个实习岗为 150–200 元/天。切回「示例岗位」。
2. 点「登录 / 注册」和「填写练习资料」，再确认注册。收藏云帆科技的 Java 岗，从示例创建简历，载入练习简历，勾选 Docker 并保存。
3. 在「我的收藏」点「对比简历」，应看到 100% 和 90%，差异来自 Docker。再按[固定样本练习](https://github.com/BuiltByChance/jobfit/tree/main/demo/tour)核对投递记录。刷新后记录保留，新开的无痕窗口无权读取旧账号的简历。
4. 退出登录，确认个人页面恢复登录提示。不要用重新部署来代替刷新测试。

## 停止演示

使用自带 Caddy 时，在原目录保留 `JOBFIT_DOMAIN` 后执行 `docker compose -f compose.yaml -f compose.https.yaml down`。单独启动的应用执行 `docker compose down`。这些命令会结束当前演练，默认保留 Caddy 的证书卷。采用已有反向代理时，还要按原方案撤下该站点的路由。
