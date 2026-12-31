# 岗位检索、自动更新和持久化部署

2027 年 1 月 1 日，原测试站切到正式网址。原测试入口 `/staging/` 现在跳转到首页，旧接口返回 410。原测试站用户需要在正式站重新登录，原账号、记录和权限保留。后续维护时，在原有配置最后加上 `live.yaml`，用 `--live` 校验。参见[正式切换与回退](PROMOTION.md)。

访客在[正式站](https://119.29.135.147/)可以搜索 **Java**、筛选广州、切换 BM25F 和关键词全匹配。详情提供技能出处和招聘原文链接。收藏、简历管理和投递记录需要登录。进度只保存在 JobFit。

## 独立测试环境

下文介绍在另一套环境先部署到 `/staging/` 的方法。示例中的 `example.org` 要换成自己的测试主机。正式站的检验命令见[正式站验收](../../docs/testing.md#验证岗位发现的-bm25f-搜索)。

| 请求或数据 | 去向 |
| --- | --- |
| `/staging/` 页面、静态文件和 API | Nginx 保留前缀，转发到 `127.0.0.1:18095` 的 Spring Boot 应用 |
| 站内 BM25F 计算 | 应用通过 Compose 内部网络调用 `ranker:8767`。浏览器只请求站内 API |
| 测试账号、简历、收藏、投递 | 持久版使用独立 MySQL 8.4 和外部数据卷。临时检查可用 H2 内存库 |
| 岗位来源 | 应用和排序服务只读加载同一份精简快照。后台检查新发布，校验通过后在线切换 |
| 根路径下的演示站 | 保持原来的应用和 MySQL，不连接测试网络 |

请使用虚构资料和单独的练习密码。测试站使用 `JOBFIT_STAGING_SESSION`，作用域为 `/staging`，设置了 `Secure`、`HttpOnly` 和 `SameSite=Lax`。代理只向测试应用转发该 Cookie，测试版不读写根站保留的简历编号。两个路径仍在同一个浏览器源下。需要运行不受信任的代码时，应另用独立的域名和环境。

## 自动更新测试站

运行四个容器。`app` 保存会话并提供前端和接口，`db` 持久保存用户记录，`ranker` 提供 BM25F，`refresh` 从 [Job Radar](https://github.com/lijiaqi-AI-Product-Manager/job_radar/releases/tag/data-latest) 获取公开发布文件。测试站数据库不接入课程站。更新服务没有数据库连接、Docker 控制权限或对外端口，也不接收用户的简历和搜索词。

每天按北京时间 **13:30 和 21:30** 检查。首次启动和错过检查时间时立即补查。相同清单会跳过两个大文件。下载中断时，可在 GitHub 的文件地址和资产 API 之间切换并续传。失败后按 30、90、180 分钟间隔重试，遇到下个固定时间则提前检查。需要复核的批次等下个固定时间再检查。

午后检查覆盖上午发布的清单，夜间补查当天较晚的发布。实际发布时间以来源清单为准。GitHub 发布接口遇到配额用尽、网络中断或服务器错误时，更新程序会读取同一仓库、同一标签的公开文件列表。程序只认固定路径下带摘要的清单名，核对同一行的 SHA-256 前缀和发布时间，再按原有规则验证清单、两个文件和岗位变化。列表残缺、清单损坏或版本倒退时保留原批次。备用入口无需配置令牌。

清单中大小达到 8 MiB 的文件会先试读一个字节。支持分段时，程序复用 GitHub 返回的临时地址，最多同时读取 6 段，每段最多 2 MiB。中断后从缺失字节重试，临时地址失效后重新申请，同一轮已收齐的分段保留。文件源忽略分段时改用完整响应。每个大文件的所有尝试共用 20 分钟，日志仅记录进度，不记录临时地址。进度达到 100% 仅说明接收完毕，文件长度、SHA-256 和岗位质量检查通过后才能发布。整轮失败会清理内存盘，下轮重新检查最新清单。

### 首次启用

1. 按下方「固定岗位文件与临时检查」准备已核验的精简文件。记录文件摘要、对应来源清单名和该清单的发布时间（含时区）。核对旧内存版是否有需要迁移的记录。下面命令在 Linux 上从新版本的源码根目录运行，需 Docker Compose、Python 3.11+ 和私有部署目录的管理权限。
2. 只在首次部署时执行初始化。将占位符替换为已确认的值。`seed` 遇到已有目录会停止。现有数据库和精简库升级时直接复用，不重复初始化。

```sh
set -eu
base=/opt/jobfit-staging
digest='<精简文件 SHA-256>'
manifest='<来源 manifest-...json 文件名>'
published='<清单的 ISO 8601 发布时间>'
export JOBFIT_STAGE_SECRETS="$base/secrets"
export JOBFIT_STAGE_CATALOG="$base/catalog"
python3 -B deploy/staging/init_db.py --secrets "$JOBFIT_STAGE_SECRETS"
(
  cd jobfit-retrieval
  python3 -B -m jobfit_ir.refresh --root "$JOBFIT_STAGE_CATALOG" seed \
    --source "$base/data/$digest.board.jsonl" --sha256 "$digest" \
    --manifest "$manifest" --published "$published"
)
chown 10001:10001 "$JOBFIT_STAGE_CATALOG/files" "$JOBFIT_STAGE_CATALOG/state" \
  "$JOBFIT_STAGE_CATALOG/files/$digest.board.jsonl" "$JOBFIT_STAGE_CATALOG/files/$digest.release.json" \
  "$JOBFIT_STAGE_CATALOG/state/active"
```

### 启动、检查与升级

以后始终使用同一项目名、外部卷和两条目录路径。下面的 `stage` 函数也适用于后续升级。自动版使用 `catalog.yaml`，固定文件版使用 `board.yaml`，不能同时启用。

```sh
export JOBFIT_STAGE_SECRETS=/opt/jobfit-staging/secrets
export JOBFIT_STAGE_CATALOG=/opt/jobfit-staging/catalog
stage() {
  docker compose -p jobfit-staging -f deploy/staging/compose.yaml \
    -f deploy/staging/mysql.yaml -f deploy/staging/catalog.yaml -f deploy/staging/refresh.yaml "$@"
}
stage config --quiet
stage build
# 需要逐文件核对时，在这里按下文“核对候选镜像与在线资源”检查候选 JAR。
stage up -d --no-build --wait --wait-timeout 200
stage ps
stage exec -T refresh python -B -m jobfit_ir.refresh status
python3 -B deploy/staging/verify.py https://example.org --persistent --auto
```

将验证命令中的地址换成对应站点。`checking` 期间可先查看 `stage logs --tail 12 refresh`。`unchanged` 或 `activated` 表示检查成功，`lastSuccess` 和 `nextCheck` 记录检查时间，`latest` 才是岗位最近观察日。`failed` 会重试，`blocked` 需查看 `reason`。`large-removal` 表示新批次中缺少超过四分之一的原链接，即使总量增长也暂停发布。`coverage` 表示技能识别量过低或某类岗位全部消失。`stale` 表示数据已过旧或日期异常。服务失败时原批次继续提供检索。

要手动触发同样的检查，运行 `stage exec -T refresh python -B -m jobfit_ir.refresh once`。用 `audit` 替代 `once` 会强制下载和复算，只输出校验结果，保留在线批次。两者与定时检查共用文件锁。更新进程中断时锁随进程释放。

### 数据流与恢复

1. 工作容器在限额内存盘中核对清单、文件大小和 SHA-256，筛选近 7 天仍有记录的技术类校招、实习，排除关闭、缺席、已过期、正文不足和重复项。用前端共享词表提取技能，只把精简记录、摘要与计数写入持久目录。下载文件、原始正文和临时 SQLite 库在此轮处理结束后移除。不要把该目录放入仓库或静态目录。
2. 新文件按摘要命名。更新服务写入 `files/candidate`，只读挂载 `state`。应用每 15 秒检查一次，验证文件摘要、日期、技能、历史链接保留率，再让排序服务预建索引并试搜 Java。仅当试搜成功、候选与旧版本都没变时，应用原子替换 `state/active`。首个摘要指向当前版本，第二个用于回退。排序服务同时支持切换前已发出的请求。
3. 新批次不重启应用。链接相同的岗位沿用原编号。下架时保留原用户的历史收藏和投递快照。清理缓存时保留当前、前一版、待处理版本和最近三个导出。账号、简历、收藏和投递记录保存在外部 MySQL 卷，应用重启后需重新登录。
4. 若发布后确认新批次有问题，先 `stage stop refresh`。核验 `state/active` 中第二个摘要对应的精简文件、元数据和 SHA-256。在没有正在写入的候选时停止 `app` 和 `ranker`，备份指针，交换两个摘要后通过同目录重命名原子替换指针，保持文件属主为 10001。只启动 `ranker` 与 `app`，复查批次和搜索结果。核清问题后再启用更新服务。整个过程不用重建数据库。

## 为已有测试账号启用整份简历对照

公开测试网址上的付费调用共用站点额度。部署者按账号编号控制使用范围，匿名访客和没有开通的账号仍可在浏览器里做本地对照。脚本只用登录名在测试库定位一次账号编号。给这个账号改昵称或密码无需重配密钥。AI 权限和用量按编号保留。不要在授权脚本中输入 JobFit 登录密码。

四份基础配置不启用付费模型。可选的 [ai.yaml](ai.yaml) 只向测试站应用挂载专用密钥。用户仍需在每次分析前检查并确认两份文本，详见[分析与评测说明](../../docs/ai-review.md)。

1. 先确认持久化测试站已正常工作，授权对象已在测试站注册。使用专门的[阿里云百炼北京地域 API Key](https://help.aliyun.com/zh/model-studio/get-api-key)，建议限制模型和服务器出口 IP。浏览器、代码、构建参数、仓库、运行环境变量、云助手命令和命令历史中都不填写密钥。
2. 在服务器自己的交互式终端进入已核对的发布目录。运行 `sudo python3 -B deploy/staging/prepare_ai.py`。按提示输入登录名和专用密钥。密钥输入不回显。脚本从本机 Docker 的测试库只读查找账号，拒绝同名项目中有多个数据库、非交互输入及覆盖已有设置。同一账号换密钥时加 `--rotate`。
3. 脚本将允许的账号编号放在 `/opt/jobfit-staging/secrets/coach/access.env`，将密钥放在旁边的 `key`。父目录归 root 私有，文件仅 root 和容器应用组 10001 可读。应用通过只读挂载的 `/run/secrets/coach_key` 读取。具体挂载机制见 [Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/)。
4. 在已导出两个测试站目录变量并定义上文 `stage` 函数的管理终端运行下列命令。使用相同的四份基础配置，加上第五份配置。只重建应用，已登录用户需重新登录。密钥采用文件替换，轮换后同样需要重建。

~~~sh
stage -f deploy/staging/ai.yaml config --quiet
stage -f deploy/staging/ai.yaml up -d --no-build --no-deps --pull never --force-recreate --wait --wait-timeout 180 app
~~~

重新登录后，用已授权账号和未授权账号分别查看 `GET /staging/api/review/options`。只有前者可用。默认每个账号每天上限 12 次，全站每天 60 次，按北京时间计算。每天的首次请求会刷新当日额度。一次最多两条并发请求，同一账号不能同时发起两次。应用仅记录用量，额度不会因重建而恢复。

今后升级应用需继续带上 `-f deploy/staging/ai.yaml`。已切换到根路径的站点还需在最后加 `-f deploy/staging/live.yaml`，对应接口为 `GET /api/review/options`。需要暂停时，去掉可选配置重建应用。该步骤不会删除密钥或业务数据。密钥泄露时还需在提供方停用旧密钥。

~~~sh
stage up -d --no-build --no-deps --pull never --force-recreate --wait --wait-timeout 180 app
~~~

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

容器重建后需重新登录。验证时可在下方的 `verify.py` 命令后加 `--persistent`。

### 用虚构数据验证恢复能力

在有 Docker Compose 的本机源码根目录运行 `python -B -X utf8 deploy/staging/check_storage.py`。脚本只使用本次随机创建的项目、卷、密钥和回环端口，无需提供线上地址或账号。

1. 在第一套临时环境中创建两个账号，写入两份简历、收藏和带有中文、多行笔记的面试记录。重建应用和 MySQL 容器，重新登录并逐项核对。切换岗位批次后，验证下架岗位的历史快照和另一账号的数据隔离。
2. 使用 `mysqldump --single-transaction` 导出临时库。SQL 在进程内存中传递，不写入日志或工作区。清理第一套容器和数据卷后，再创建使用新密钥的第二套临时环境。
3. 对照项目标签和实际挂载核验目标卷，仅在确认空库后导入。应用启动时由 Flyway 校验迁移记录。分别用原来的两个虚构账号登录，逐项比对简历、历史收藏、投递备注和账号隔离，随后清理临时资源。

持久卷可以应对容器重建。整机或磁盘损坏时，还需要单独保存的备份。上述演练只处理虚构数据，不会备份线上用户记录。实际恢复时应使用受保护的独立备份，先还原到隔离的新库并复验，保留原库供回退。精简岗位、批次指针和数据源元信息由文件目录管理，未包含在 MySQL 导出中。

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

从 V8 升级前，先给测试库做独立备份并验证备份可读。应用启动时，[V9 迁移](../../jobfit-backend/src/main/resources/db/migration/V9__password_version.sql)给已有账号增加初值为 0 的密码版本号。重建应用后需重新登录。升级时保持原来的数据库卷和已启用的配置，尤其要保留已启用站点的 `ai.yaml`。

用两个虚构账号在隔离的 MySQL 8.4 上完成了 V8 升级、改密、切回旧应用和再次升级。两次升级后，已授权账号的编号、简历、收藏、投递和模型权限保持不变，另一账号没有获得权限。演练使用测试密钥，没有调用模型。若回退到旧应用，保留 V9 列和迁移记录。旧版不提供改密入口。

用 Python 3.11+ 在客户端运行[只读检查](verify.py)，参数是 HTTPS 根地址。脚本默认加上 `/staging/`，指定 `--live` 时检查正式站根路径和独立会话。两者都使用系统证书库。自行部署时替换下方地址。

传入 `--dist` 时，脚本逐一核对构建文件。直连时，同一条 HTTPS 连接最多读取 64 个文件。检测到 HTTPS 代理时继续使用系统的代理和例外规则。静态文件请求不带用户会话，也不跟随重定向。

若 HTTPS 连接意外中断、读取超时或响应未读完，脚本会提示错误类型，间隔 1 秒、2 秒各重试一次相同的 GET。证书校验失败、HTTP 错误或内容不符合预期时会立即中止。可在仓库根目录用 `python -B -m unittest deploy.staging.test_verify` 离线复现这些情况。

```sh
python -B -X utf8 deploy/staging/verify.py https://example.org
```

切换后仅检查正式入口。已启用 MySQL 和定时更新的站点可运行

```sh
python -B -X utf8 deploy/staging/verify.py https://example.org --live --persistent --auto
```

### 核对候选镜像与在线资源

曾有一次本机与镜像使用了同一个提交，Windows 工作目录中练习简历的换行符却变成了 CRLF。它作为文本打进页面，导致脚本和首页摘要都发生变化。为了在切换服务前发现这类差异，先从 Git 提交导出源码，构建一份独立的核对目录。这样也能检查延迟加载的对照页、Word 导出模块和 PDF 字体。

在仓库根目录使用 Python 3.11+、Git、Node.js 和项目指定的 pnpm。若候选镜像使用其他版本，请将 `HEAD` 换成候选的完整 Git 提交号。脚本在临时目录按锁文件安装依赖、检查类型并构建 `/staging/`，只将前端文件复制到新的输出目录。

```powershell
$out = Join-Path (Get-Location) ("work/staging-dist-" + (New-Guid))
python -B -X utf8 -m deploy.staging.artifacts build HEAD $out
if ($LASTEXITCODE -ne 0) { throw '前端构建失败' }
```

在 `stage build` 后、`stage up` 前核对候选镜像内的 `/app/jobfit.jar`。可从候选镜像用 `docker create` 创建未启动的临时容器，用 `docker cp` 取出文件，再用 `docker rm` 移除该临时容器。核对时输入上一步的**清单 SHA-256**，首页摘要只覆盖一个文件。可以在有候选 JAR 和本仓库检查脚本的机器上直接执行，无需运行 JAR 或安装前端依赖。

```powershell
$jar = Read-Host '候选镜像中取出的 jobfit.jar 路径'
$manifest = Read-Host '构建命令输出的清单 SHA-256'
python -B -X utf8 -m deploy.staging.artifacts check-jar $jar $manifest
if ($LASTEXITCODE -ne 0) { throw '校验未通过，请保留原服务' }
```

[核对脚本](artifacts.py)按相对路径排序，将各文件的路径、空格、十六进制 SHA-256 和换行符逐条写入摘要。增删文件、路径重复、内容变化都会使检查失败。可以用 `python -B -X utf8 -m unittest discover -s deploy/staging` 离线复测。

切换完成后，在保存了 `$out` 的终端运行下面的命令，检查持久化、自动更新和线上实际返回的文件。

```powershell
python -B -X utf8 deploy/staging/verify.py https://example.org --persistent --auto --dist $out
```

脚本只接受预期的 JobFit 构建文件，并在联网前拒绝无关目录、链接、空文件或错误的入口路径。它先核对首页，再用同源 GET 依次取回本地构建列出的公开资源，在本机比较 SHA-256，最后再次检查首页。不会上传本地文件。资源请求间隔至少 0.2 秒，建议等它结束再跑浏览器检查。此项验证覆盖本地清单所列的前端文件，无法证明后端镜像版本或远端是否有额外文件。

可追加 `--expect-board <岗位数>` 和 `--expect-batch <批次号>` 核对指定批次。脚本检查静态资源、会话隔离、示例岗位清零、标签数量、搜索分页、广州筛选、按匹配度重排、逐词得分、链接编号和技能出处。仅请求指定站点，不访问招聘方网站。若原站保留 24 个固定样本，可用[旧版访客脚本](../../jobfit-frontend/scripts/check-online.mjs)独立复核。

更新时保留上一个可用版本，核对两个 `include` 都指向预期版本。若需回到上一版，在它的源码目录用当时的文件路径、Compose 配置和镜像启动同名测试项目并恢复对应的代理配置。若需撤下测试站，只移除这两条测试 `include`，验证 Nginx 配置、平滑重载并复核根站，再在测试版源码目录运行下面的命令。停止临时 H2 版会清空练习记录，持久版仍保留 MySQL 卷。

```sh
stage stop
```
