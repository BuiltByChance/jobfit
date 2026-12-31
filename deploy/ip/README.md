# 使用独立公网 IPv4 访问 JobFit

这份配置适合有独立公网 IPv4、暂时没有域名的 Linux 主机。访问地址形如 `https://192.0.2.1/`。下文的 `192.0.2.1` 是文档占位地址，必须替换。已有平台 HTTPS 地址时可直接用平台入口。已有域名时优先参考[域名部署](../README.md)。

[Let's Encrypt 的 IP 证书](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)有效期约 6 天。确认能自动续期、续期后能让 Nginx 加载新证书，才适合长期提供链接。

## 部署前确认

- 确认服务商与所在地区允许该主机按此方式对外提供网站，公网 IPv4 归这台主机使用且能保持不变。IP 变更后必须重新申请证书并更新分享地址。
- 使用专用主机。外部的 TCP 80 和 443 应由这台主机上的 Nginx 处理。不要覆盖已有站点或在共享的 443 端口上增加第二个默认站点。访问者直接用 IP 时，TLS 客户端可能不发送域名，需由[默认 HTTPS 站点](https://nginx.org/en/docs/http/configuring_https_servers.html)提供对应证书。
- 完成 [Compose 和 MySQL](../source/) 的启动检查。应用只监听宿主机回环地址 `127.0.0.1:18094`，数据库不对外发布端口。只用虚构资料开放课程体验。
- 以下命令在目标主机的仓库根目录运行，假定使用 systemd、Nginx、Certbot 5.4 或更新版本。先检查 `nginx -T` 使用的配置目录和 `certbot --version`，确认没有同名证书或配置。

## 1. 给证书验证保留路径

在 [http.conf](http.conf) 中把两处示例 IP 替换成实际公网 IPv4。将配置单独放入 Nginx 的 `http` 上下文，例如 `/etc/nginx/conf.d/jobfit-ip-http.conf`。此时只启用这一份配置。

```sh
sudo install -d -m 755 /var/lib/jobfit-acme/.well-known/acme-challenge
sudo nginx -t && sudo systemctl reload nginx
```

[HTTP-01 验证](https://letsencrypt.org/docs/challenge-types/#http-01-challenge)会通过 80 端口读取 Certbot 写入的验证文件。这里通过普通 HTTP 访问首页和接口均返回 404。保留这个路径用于后续续期。

## 2. 验证公网可达性并签发

将下面变量改成实际公网 IPv4。在验证阶段只执行第一组命令。Certbot 的 `--dry-run` 会联系测试服务，并验证公网控制权。出现错误时先检查主机地址、安全组、系统防火墙、Nginx 站点与验证目录。

```sh
PUBLIC_IP=192.0.2.1
sudo certbot certonly --dry-run --cert-name jobfit-ip \
  --preferred-profile shortlived --ip-address "$PUBLIC_IP" \
  --webroot -w /var/lib/jobfit-acme
```

确认验证通过、允许向证书机构提交该 IP 并接受对应条款后，再进行正式签发。证书会进入[公开的证书透明度日志](https://letsencrypt.org/docs/ct-logs/)。

```sh
sudo certbot certonly --cert-name jobfit-ip \
  --preferred-profile shortlived --ip-address "$PUBLIC_IP" \
  --webroot -w /var/lib/jobfit-acme
sudo certbot certificates --cert-name jobfit-ip
```

## 3. 接入 HTTPS

核对证书目录、证书覆盖的 IP 与有效期。在 [https.conf](https.conf) 中替换两处示例 IP。核对 `ssl_certificate`、`ssl_certificate_key` 和上游地址后，放入单独的 `/etc/nginx/conf.d/jobfit-ip-https.conf`。私钥留在服务器上。

```sh
sudo nginx -t && sudo systemctl reload nginx
curl -fsS "https://$PUBLIC_IP/api/jobs/options"
```

验证证书时不加 `-k`。从另一台设备、另一个网络打开 HTTPS 首页，确认浏览器信任证书，再测试注册、保存简历、收藏、投递记录和退出。

## 4. 核对续期和证书加载

按 [Certbot 续期说明](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates) 确认主机上已有定时续期机制，并检查最近一次执行结果。还需保证成功续期后重载 Nginx。例如，将以下内容存为 `/etc/letsencrypt/renewal-hooks/deploy/50-jobfit`，由 root 持有，权限设为 `0750`。

```sh
#!/bin/sh
set -eu
[ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/jobfit-ip ] || exit 0
nginx -t
systemctl reload nginx
```

```sh
sudo certbot renew --cert-name jobfit-ip --dry-run --run-deploy-hooks
```

该命令会演练续期和重载，服务仍使用当前正式证书。首次真实续期后，从外网再次检查浏览器显示的有效期是否更新。演练通过无法代替对真实续期的检查。

## 验证范围

本机使用隔离的测试证书和回环 IP，验证了 HTTP 文件路径、错误主机名拒绝、HTTPS 证书中的 IP、代理转发、证书替换与重新加载，以及重建容器后的账号和记录。每个部署都需要单独检查公网可达性与证书续期。

[JobFit](https://119.29.135.147/)于 2026 年 12 月 26 日首次使用受信任的 IP 证书提供 HTTPS 服务。2027 年 1 月 1 日切换应用后，复查线上证书的签发日期为 2026 年 12 月 30 日，证书链及 IP 校验通过，自动续期计时器处于运行状态。正式入口沿用已有的证书和监听端口，路由配置见[切换步骤](../staging/PROMOTION.md)。

[正式站访客检查](../../docs/testing.md#以访客身份检查正式站)使用真实岗位摘要核对搜索、评分明细与原文链接。
