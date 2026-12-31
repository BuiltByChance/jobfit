# 在一台 Linux 服务器运行 JobFit

[正式站](https://119.29.135.147/)由 Nginx 提供 HTTPS，Docker Compose 运行 Spring Boot、MySQL、Python 检索服务和岗位更新服务。[测试环境部署](staging/)说明首次建站，[正式切换与回退](staging/PROMOTION.md)说明怎样保留账号、数据和模型权限。

下文使用 JAR、systemd 和 MySQL。若服务器已支持 Docker，可以用 [Compose 运行应用和 MySQL](source/)，也可以让应用容器连接已有数据库。只需短期展示虚构数据时，可使用[独立的 Linux 演示包](tour/)，练习记录随进程退出而清空。

这是单机部署示例。只要服务器保持运行，访客就可以直接用浏览器访问。开发电脑可以关机。GitHub 保存源码，运行网站的是服务器上的 Java 进程。

```text
访客浏览器
  └─ https://jobs.example.com
       └─ Caddy 接收 HTTPS 请求
            └─ 127.0.0.1:8080   jobfit.jar（网页和 /api）
                 └─ 127.0.0.1:3306   MySQL（独立的 jobfit_prod 库）
```

图中域名为占位符。这里可以选 Caddy 或 Nginx 作为唯一的 HTTPS 入口。方案假设反向代理、Java、MySQL 在同一台服务器上。使用托管 MySQL 时，换成服务商提供的内网地址和 TLS 配置。在不同容器里运行服务时，容器各有自己的回环地址，不能照抄这里的 127.0.0.1。

## 1. 本机生成程序文件

运行根目录的 `Build-JobFit.cmd`，或按[构建说明](../README.md)分别执行前端构建和后端 `mvn -Pweb clean package`。将生成的 `jobfit-backend/target/web/jobfit.jar` 上传到服务器的 `/opt/jobfit/jobfit.jar`。JAR 包含网页、Spring Boot 和数据库迁移，真实岗位快照另行提供。服务器有 Java 21 或 25 即可直接运行，无须启动 Vite。要启用 BM25F 和精简岗位，参阅[检索服务部署](staging/)。

请勿上传开发机的 `.secrets`、`.jobfit`、数据库备份、原始简历或其他本地资料。Windows 演示启动脚本只用于本机，不用于线上服务。

## 2. 配置独立数据库

在云服务器上准备专用的非登录系统账号及同名组 `jobfit`。让它可以读取 JAR、配置和可选的导入文件，避免给它改写程序文件的权限。创建空的 MySQL 8.4 数据库 `jobfit_prod`，字符集使用 utf8mb4。分配一个只在该库具有应用读写及 Flyway 迁移所需权限的数据库账号。

复制 [application-mysql.properties.example](application-mysql.properties.example) 为服务器上的 `/etc/jobfit/application-mysql.properties`，填入服务器数据库地址、账号和密码。建议由 root 持有，属组为 jobfit，权限设为 0640。只在服务器保存填写后的文件。Spring Boot 可以[从外部位置加载设置](https://docs.spring.io/spring-boot/3.5/reference/features/external-config.html)。

- 启动时自动执行数据库迁移。普通安装从 V7 起移除虚构岗位。用旧版数据库升级前请先备份。需要练习固定样本时使用[独立演练环境](tour/)。
- 展示公开招聘信息前，确认有权在外网展示对应内容。将允许发布的记录单独导出为 JSON，再在配置中指定 `JOBFIT_IMPORT_FILE`。应用启动时按来源链接去重。见[来源字段与更新规则](../jobfit-backend/README.md#接入自行核对的招聘信息)。
- 用户、简历和收藏保存在服务器数据库中。替换 JAR 会重启内存会话，用户可能需要重新登录，数据库里的记录仍然保留。更新前请备份数据库并检查迁移。

## 3. 让服务随服务器启动

示例使用 [Spring Boot 的 systemd 部署方式](https://docs.spring.io/spring-boot/3.5/how-to/deployment/installing.html)。将 [jobfit.service](jobfit.service) 放到 `/etc/systemd/system/jobfit.service`。确认服务器的 Java 路径与示例一致。以下命令在服务器执行。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now jobfit
sudo systemctl status jobfit
curl -fsS http://127.0.0.1:8080/api/jobs/options
```

响应应包含 `publicCount`、`sample` 和 `bySource`。可用 `sudo journalctl -u jobfit -n 80` 排查启动错误。Java 仅监听本机 8080，HTTPS 由同机代理接入。示例开启了安全 Cookie，并按 [Spring Boot 代理设置](https://docs.spring.io/spring-boot/3.5/how-to/webserver.html)识别代理传递的请求协议。直接通过 HTTP 做本机检查时只测试公开接口，登录请走 HTTPS。

## 4. 接入域名和 HTTPS

两个方案使用同一份 JAR 和数据库。新建单机站点时，Caddy 能减少证书管理工作。沿用已有 Nginx 和企业证书管理流程的团队可以直接选择方案 B。两个方案都保留浏览器的同源访问，按实际环境选择其一，避免两个服务争用同一组端口。

### A. Caddy 自动管理 HTTPS

将你控制的域名解析到这台服务器的公网地址。把 [Caddyfile](Caddyfile) 里的示例域名改为实际域名，放入服务器 Caddy 配置。若该服务器已有其他站点，将该站点块合并到现有配置并保留原有站点。网站流量只需把 80 和 443 端口交给 Caddy，保持应用 8080 和数据库 3306 不对公网开放。单独限制服务器管理入口。

已安装 Caddy 并启用其 systemd 服务时，可以先检查再加载配置。

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Caddy 在满足域名解析和端口要求时可自动申请和更新证书。参见 [Caddy 反向代理快速入门](https://caddyserver.com/docs/quick-starts/reverse-proxy) 和 [自动 HTTPS 条件](https://caddyserver.com/docs/automatic-https)。页面和接口共用同一域名，此配置不需要另开接口域名或放宽跨域限制。

### B. Nginx 使用已配置的证书

将域名指向服务器，向 Nginx 开放 80 和 443 端口，让 8080 和 3306 仅在内部可用。将 [jobfit.nginx.conf](jobfit.nginx.conf) 添加到 Nginx 的 `http` 配置上下文中，例如已启用的 `/etc/nginx/conf.d/jobfit.conf`。替换两处服务器名称、重定向域名和证书路径，保留现有站点。该模板假定 Nginx 是直接面向访客的第一层代理，按真实连接地址设置转发头。前面还有负载均衡器时，先单独配置可信代理范围。

模板使用已经签发的完整证书链和私钥。私钥只允许必要的服务账号读取，不能提交到仓库。通过原有证书管理服务或自动化客户端安排续期，成功换证后检查并重载服务。Nginx 的 [ACME 模块](https://nginx.org/en/docs/http/ngx_http_acme_module.html)也支持申请和续期，需要单独安装及配置。参见 [HTTPS 配置](https://nginx.org/en/docs/http/configuring_https_servers.html) 和 [代理设置](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)。

```sh
sudo nginx -t && sudo systemctl reload nginx
```

### 本地对照测试

在 Windows 的 Docker Desktop、PowerShell 7.4+ 和 Edge 环境中，先构建完整包，再准备 `nginx:stable-alpine` 和 `caddy:2-alpine` 两个镜像。在仓库根目录运行以下命令。

```powershell
pwsh -File ./deploy/Test-Proxies.ps1
```

脚本将模板中的域名、证书和上游地址替换为本地测试值，再分别校验配置、启动临时容器、执行浏览器用例。测试端口为 127.0.0.1 上的 18443 和 18444，应用端口为 18081。可用 `-Proxy nginx` 或 `-Proxy caddy` 单独执行。每轮都启动独立的 H2 内存库。测试仅在 Playwright 上下文中允许本次自签名证书，不安装系统证书。退出时删除临时文件并停止测试容器。该测试验证反向代理与应用配合，公网解析、真实证书颁发和续期需要在实际站点另行检查。

## 5. 验证并更新

1. 用手机移动网络访问正式域名，检查证书、首页和岗位详情。浏览器应访问相同域名下的 `/api/jobs`。
2. 注册测试账号，保存测试简历并收藏岗位。退出后确认其他账号看不到这些内容。重启服务后重新登录，检查记录是否保留。
3. 更新时先在本机构建，保留上一个 JAR 和可恢复的数据库备份，部署新 JAR 后运行 `sudo systemctl restart jobfit`。若本次包含不兼容的数据库迁移，仅回退旧 JAR 可能不足以恢复服务。
4. 课程演示可用虚构数据并限制访问。若准备面向陌生用户长期开放，还应落实注册和登录频率限制、隐私告知、数据删除、备份恢复、日志管理和监控。当前仓库未配置这些运营措施。
