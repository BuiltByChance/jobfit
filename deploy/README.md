# 在一台 Linux 服务器运行 JobFit

这是单机部署示例。只要服务器保持运行，访客就可以直接用浏览器访问。开发电脑可以关机。GitHub 保存源码，运行网站的是服务器上的 Java 进程。

```text
访客浏览器
  └─ https://jobs.example.com
       └─ Caddy 接收 HTTPS 请求
            └─ 127.0.0.1:8080   jobfit.jar（网页和 /api）
                 └─ 127.0.0.1:3306   MySQL（独立的 jobfit_prod 库）
```

图中域名为占位符。方案假设 Caddy、Java、MySQL 在同一台服务器上。使用托管 MySQL 时，换成服务商提供的内网地址和 TLS 配置。在不同容器里运行服务时，容器各有自己的回环地址，不能照抄这里的 127.0.0.1。

## 1. 本机生成程序文件

运行根目录的 `Build-JobFit.cmd`，或按[构建说明](../README.md)分别执行前端构建和后端 `mvn -Pweb clean package`。将生成的 `jobfit-backend/target/web/jobfit.jar` 上传到服务器的 `/opt/jobfit/jobfit.jar`。JAR 里包括网页、Spring Boot、数据库迁移和虚构示例岗位。服务器有 Java 21 或 25 即可运行，无须单独安装 Node.js 或启动 Vite。

请勿上传开发机的 `.secrets`、`.jobfit`、数据库备份、原始简历或其他本地资料。Windows 演示启动脚本只用于本机，不用于线上服务。

## 2. 配置独立数据库

在云服务器上准备专用的非登录系统账号及同名组 `jobfit`。让它可以读取 JAR、配置和可选的导入文件，避免给它改写程序文件的权限。创建空的 MySQL 8.4 数据库 `jobfit_prod`，字符集使用 utf8mb4。分配一个只在该库具有应用读写及 Flyway 迁移所需权限的数据库账号。

复制 [application-mysql.properties.example](application-mysql.properties.example) 为服务器上的 `/etc/jobfit/application-mysql.properties`，填入服务器数据库地址、账号和密码。建议由 root 持有，属组为 jobfit，权限设为 0640。只在服务器保存填写后的文件。Spring Boot 可以[从外部位置加载设置](https://docs.spring.io/spring-boot/3.5/reference/features/external-config.html)。

- 首次启动会自动执行数据库迁移，导入 24 条虚构示例，适合课程展示。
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

将你控制的域名解析到这台服务器的公网地址。把 [Caddyfile](Caddyfile) 里的示例域名改为实际域名，放入服务器 Caddy 配置。若该服务器已有其他站点，将该站点块合并到现有配置并保留原有站点。网站流量只需把 80 和 443 端口交给 Caddy，保持应用 8080 和数据库 3306 不对公网开放。单独限制服务器管理入口。

已安装 Caddy 并启用其 systemd 服务时，可以先检查再加载配置。

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Caddy 在满足域名解析和端口要求时可自动申请和更新证书。参见 [Caddy 反向代理快速入门](https://caddyserver.com/docs/quick-starts/reverse-proxy) 和 [自动 HTTPS 条件](https://caddyserver.com/docs/automatic-https)。页面和接口共用同一域名，此配置不需要另开接口域名或放宽跨域限制。

## 5. 验证并更新

1. 用手机移动网络访问正式域名，检查证书、首页和岗位详情。浏览器应访问相同域名下的 `/api/jobs`。
2. 注册测试账号，保存测试简历并收藏岗位。退出后确认其他账号看不到这些内容。重启服务后重新登录，检查记录是否保留。
3. 更新时先在本机构建，保留上一个 JAR 和可恢复的数据库备份，部署新 JAR 后运行 `sudo systemctl restart jobfit`。若本次包含不兼容的数据库迁移，仅回退旧 JAR 可能不足以恢复服务。
4. 课程演示可用虚构数据并限制访问。若准备面向陌生用户长期开放，还应落实注册和登录频率限制、隐私告知、数据删除、备份恢复、日志管理和监控。当前仓库未配置这些运营措施。
