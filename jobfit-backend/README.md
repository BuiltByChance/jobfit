# JobFit 后端

使用 JDK 21 或 25、Maven 3.9+，下列命令均在 `jobfit-backend` 目录执行。默认 HTTP 地址为 `http://127.0.0.1:8080`。Flyway 在启动时执行 `src/main/resources/db/migration` 中尚未执行的数据库变更。

| 用途 | 命令 | 数据存放 |
| --- | --- | --- |
| 本机演示 | `mvn spring-boot:run` | H2 文件库，工作目录下的 .jobfit/ |
| MySQL 开发 | `mvn spring-boot:run "-Dspring-boot.run.profiles=mysql"` | 自备独立的 MySQL 8.4 数据库 |
| 快速测试 | `mvn test` | H2 内存库 |
| MySQL 集成测试 | `mvn test "-Djobfit.test.mysql=true"` | 单独的 MySQL 测试库 |

## 本机 MySQL 配置

为开发和测试分别创建 UTF-8 数据库和独立用户。应用账号仅需在自己的库内执行建表及迁移、读写操作。不要使用 root 作为应用账号。开发环境可设置 `JOBFIT_DB_URL`、`JOBFIT_DB_USER` 和 `JOBFIT_DB_PASSWORD`，或在仓库根目录下创建 `.secrets/mysql.properties`。测试使用 `.secrets/mysql-test.properties`。两份文件格式相同，测试库不能与开发库共用。

```properties
spring.datasource.url=jdbc:mysql://127.0.0.1:3306/jobfit_dev?connectionTimeZone=UTC&characterEncoding=UTF-8
spring.datasource.username=<开发库用户名>
spring.datasource.password=<开发库密码>
```

请替换占位符，测试配置改用单独的库名和账号。不要提交这些文件。管理员可在首次启动时用环境变量 `JOBFIT_ADMIN_NAME` 和 `JOBFIT_ADMIN_PASSWORD` 创建。若已有同名普通用户，服务会拒绝启动，避免意外提权。已有管理员不会被重置。未配置时无需管理员也能启动。

## 浏览器会话

先请求 `GET /api/session`，保留会话 Cookie。写入时以 `X-CSRF-TOKEN` 请求头发送返回的 `csrfToken`。注册使用 `POST /api/auth/register` 和 JSON 字段 `username`、`displayName`、`password`。登录使用 `POST /api/auth/login` 和表单字段 `username`、`password`。退出使用 `POST /api/auth/logout`。登录或退出后重新获取会话。部署时使用同源代理、HTTPS 和 `JOBFIT_SECURE_COOKIE=true`。
