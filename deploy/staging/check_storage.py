"""Exercise a new, disposable MySQL staging stack. Never point at an existing site."""

import argparse
from contextlib import contextmanager
import hashlib
from datetime import datetime, timedelta, timezone
import http.client
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import time
from urllib.parse import urlencode

from init_db import docker, provision

HERE = Path(__file__).resolve().parent
COOKIE = "JOBFIT_STAGING_SESSION"


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


class Client:
    """Loopback only. No redirects, environment proxy, real credentials or cookie jar."""

    def __init__(self, port, *, live=False):
        self.port = int(port)
        self.cookie = "JOBFIT_LIVE_SESSION" if live else COOKIE
        self.prefix = "" if live else "/staging"
        self.session = None
        self.csrf = None

    def call(self, path, method="GET", body=None):
        headers = {}
        if self.session:
            headers["Cookie"] = f"{self.cookie}={self.session}"
        data = None
        if method != "GET":
            headers["X-CSRF-TOKEN"] = self.csrf
            if path == "auth/login":
                headers["Content-Type"] = "application/x-www-form-urlencoded"
                data = urlencode(body)
            elif body is not None:
                headers["Content-Type"] = "application/json"
                data = json.dumps(body).encode()
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            conn.request(method, self.prefix + "/api/" + path, data, headers)
            res = conn.getresponse()
            check(200 <= res.status < 300, f"{method} {path} HTTP {res.status}")
            cookies = SimpleCookie()
            for name, value in res.getheaders():
                if name.lower() == "set-cookie":
                    cookies.load(value)
            if self.cookie in cookies:
                cookie = cookies[self.cookie]
                check(cookie["path"] == (self.prefix or "/") and cookie["secure"] and cookie["httponly"],
                      "会话范围异常")
                self.session = cookie.value
            raw = res.read()
            result = json.loads(raw) if raw else None
            if path == "session":
                check(result["persistent"] and not result["guidedDemo"], "未启用持久化存储")
                self.csrf = result["csrfToken"]
            return result
        finally:
            conn.close()

    def login(self, account, *, create=False):
        check(self.call("session")["user"] is None, "应以访客开始")
        if create:
            self.call("auth/register", "POST", dict(account, displayName="测试同学"))
        self.call("auth/login", "POST", account)
        return self.call("session")["user"]

    def records(self):
        return (self.call("resumes"), self.call("jobs?saved=true")["items"], self.call("applications"))


def account():
    return dict(username="qa_" + secrets.token_hex(7), password=secrets.token_hex(20))


def exercise(port, recreate):
    owner = account()
    before = Client(port)
    profile = before.login(owner, create=True)
    before.call("account", "PUT", {"displayName": "复测同学"})
    for title in ["后端方向", "前端方向"]:
        before.call("resumes", "POST", dict(title=title, targetRole="研发", city="广州",
                    expectedSalary=9000, education="本科", experienceMonths=3,
                    skills=["Java", "Vue"], projectText="虚构练习"))
    job = before.call("jobs?size=1")["items"][0]["job"]
    check(job["board"] and not job["sample"], "需要精简岗位")
    before.call(f"favorites/{job['id']}", "PUT")
    progress = dict(stage="INTERVIEW", note="保留面试笔记\n复习 SQL 'JOIN' 和索引", resumeTitle="后端方向",
                    appliedOn="2026-01-12", followUp="2026-01-15")
    before.call("applications", "POST", dict(postingId=job["id"], progress=progress))
    snapshot = before.records()
    check([len(items) for items in snapshot] == [2, 1, 1], "写入计数有误")
    check(all(snapshot[2][0][k] == v for k, v in progress.items()), "进度写入有误")
    after = Client(recreate())
    after.session = before.session
    actual = after.login(owner)
    check(actual["id"] == profile["id"] and actual["displayName"] == "复测同学", "账号未保留")
    check(after.records() == snapshot, "重建后简历、收藏、匹配或投递记录有变化")
    outsider = Client(after.port)
    second = account()
    outsider.login(second, create=True)
    check(outsider.records() == ([], [], []), "其他用户可见个人记录")
    print("通过  会话失效、重新登录、昵称、两份简历、收藏、投递日期与笔记、账号隔离")
    return after, job, owner, second


def fixture(work, version, retired=None):
    day = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    rows = []
    for index in range(4 if not retired else 6):
        url = f"https://example.org/position/{index}"
        if retired == url:
            continue
        key = (1 << 52) + (int.from_bytes(hashlib.sha256(url.encode()).digest()[:7], "big") >> 4)
        rows.append(dict(id=key, title="Java 开发 " + version, company="测试公司", cities=["广州"],
                         category="后端", jobType="校招", education="本科", requiredTags=["Java"],
                         dutyTags=[], titleTags=[], url=url, observed=day, deadline=None))
    header = dict(format="jobfit-board-v1", batch=version * 20, asOf=day, count=len(rows))
    raw = "".join(json.dumps(line) + "\n" for line in [header, *rows]).encode()
    digest = hashlib.sha256(raw).hexdigest()
    (work / "files" / f"{digest}.board.jsonl").write_bytes(raw)
    return digest


def exercise_refresh(work, client, job, recreate, read_active):
    current = work / "state/active"
    previous = current.read_text().strip()
    new = fixture(work, "2", job["sourceUrl"])
    records = client.records()
    (work / "files/candidate").write_text(f"{previous} {new}\n", encoding="ascii")
    deadline = time.monotonic() + 65
    while time.monotonic() < deadline:
        found = client.call("jobs?source=board&q=Java&retrieval=bm25f&size=6")
        count = found["ranking"]["corpus"]
        check(count in (4, 5) and count == found["total"] == len(found["items"]),
              "切换期间检索与岗位列表不一致")
        check(all(r["job"]["title"] == ("Java 开发 1" if count == 4 else "Java 开发 2")
                  for r in found["items"]), "响应混用两个批次")
        if count == 5:
            break
        time.sleep(0.4)
    else:
        raise RuntimeError("新批次没有生效")
    check(read_active().split() == [new, previous], "持久化指针不符")
    resumes, saved, progress = client.records()
    check(resumes == records[0] and progress == records[2], "会话、简历或投递丢失")
    check(len(saved) == 1 and saved[0]["job"]["id"] == job["id"]
          and "历史收藏" in saved[0]["job"]["sourceName"], "下架岗位的历史收藏丢失")
    restarted = Client(recreate())
    check(restarted.call("jobs/options")["board"]["batch"] == "2" * 20, "未恢复新批次")
    check(restarted.call("jobs?q=Java&retrieval=bm25f")["ranking"]["corpus"] == 5, "索引未恢复")
    print("通过  在线换批、同次查询版本一致、登录保持、下架收藏与投递快照、重建后恢复索引")
    return resumes, saved, progress


@contextmanager
def sandbox(work):
    project = "jobfit-qa-" + secrets.token_hex(8)
    volume = project + "_accounts"
    folder = work / project
    env = dict(os.environ, JOBFIT_STAGE_PORT="0", JOBFIT_STAGE_SECRETS=str(folder),
               JOBFIT_STAGE_CATALOG=str(work))
    args = ["docker", "compose", "-p", project, "-f", "compose.yaml", "-f", "mysql.yaml", "-f", "catalog.yaml"]

    def compose(*opts):
        return subprocess.check_output([*args, *opts], cwd=HERE, env=env, text=True).strip()

    def start(*opts):
        compose("up", "-d", "--wait", "--wait-timeout", "200", *opts)
        address, port = compose("port", "app", "8080").split(":")
        check(address == "127.0.0.1", "仅允许在回环地址测试")
        return int(port)

    def recreate():
        previous = [compose("ps", "-q", s) for s in ("app", "db")]
        port = start("--no-build", "--force-recreate")
        check(all(old and old != compose("ps", "-q", s) for s, old in zip(("app", "db"), previous)),
              "应用与数据库容器必须重建")
        return port

    def mysql(*command, data=b""):
        # Never use a user-supplied project, a published port or the host's MySQL.
        db = compose("ps", "-q", "db")
        mounted = '{{range .Mounts}}{{if eq .Destination "/var/lib/mysql"}}{{.Name}}{{end}}{{end}}'
        check(db and docker("inspect", "-f", mounted, db) == volume, "数据库挂载与临时卷不符")
        check(docker("volume", "inspect", "-f", '{{index .Labels "jobfit.accounts"}}', volume) == project,
              "拒绝读写非本次创建的数据库")
        script = 'export MYSQL_PWD="$(cat /run/secrets/stage_app)"; exec "$@"'
        # Keep the SQL in memory, including on Windows. Do not log credential hashes.
        call = [*args, "exec", "-T", "db", "sh", "-ec", script, "qa", *command,
                "--default-character-set=utf8mb4", "-ujobfit_stage", "jobfit_stage"]
        return subprocess.run(call, input=data, capture_output=True, check=True,
                              timeout=60, cwd=HERE, env=env).stdout

    check(volume not in docker("volume", "ls", "-q").splitlines(), "测试卷已存在")
    provision(project, folder)
    try:
        yield start, recreate, compose, mysql, folder
    finally:
        compose("down", "--rmi", "local")
        check(docker("volume", "inspect", "-f", '{{index .Labels "jobfit.accounts"}}', volume) == project,
              "仅清理本次新建的临时测试卷")
        docker("volume", "rm", volume)


def exercise_coach(folder, compose, client, owner, second, records):
    """Mount a synthetic placeholder. Only GET the options endpoint. Never contact a model."""
    uid = client.call("session")["user"]["id"]
    check(not client.call("review/options")["available"], "未配置时不应允许模型调用")
    db = compose("ps", "-q", "db")
    ranker = compose("ps", "-q", "ranker")
    fake = "fixture-only-" + secrets.token_hex(12)
    settings = folder / "coach"
    settings.mkdir(mode=0o700)
    (settings / "access.env").write_text(f"JOBFIT_AI_ACCOUNT_IDS={uid}\n", encoding="ascii")
    (settings / "key").write_text(fake, encoding="ascii")
    if os.name == "posix":
        # Fake key only, test host may be running rootless Docker.
        (settings / "key").chmod(0o444)

    for on in (True, False):
        overlay = ("-f", "ai.yaml") if on else ()
        compose(*overlay, "up", "-d", "--no-deps", "--no-build", "--pull", "never", "--force-recreate",
                "--wait", "--wait-timeout", "160", "app")
        check(db == compose("ps", "-q", "db") and ranker == compose("ps", "-q", "ranker"),
              "切换模型配置不能重启数据库或检索服务")
        for service in ("app", "db", "ranker"):
            container = compose("ps", "-q", service)
            details = json.loads(docker("inspect", container))[0]
            check(fake not in json.dumps(details), "模型密钥不应出现在容器配置或命令里")
            mounts = [m for m in details["Mounts"] if m["Destination"] == "/run/secrets/coach_key"]
            check(len(mounts) == int(on and service == "app") and all(not m["RW"] for m in mounts),
                  "密钥只能只读挂载给启用后的应用")
        host, port = compose("port", "app", "8080").split(":")
        check(host == "127.0.0.1", "仅允许回环地址")
        allowed = Client(port)
        allowed.login(owner)
        options = allowed.call("review/options")
        check(options["available"] == on and options["remaining"] == (12 if on else 0),
              "授权账号的模型状态或额度不正确")
        check(allowed.records() == records and fake not in str(options), "已有记录发生变化或密钥泄露")
        visitor = Client(port)
        visitor.login(second)
        check(not visitor.call("review/options")["available"], "未授权账号获得模型使用权")
    print("通过  无模型调用、只读密钥挂载、单账号权限、启停后记录不变、数据库与索引服务持续运行")


def exercise_promotion(compose, owner, second, records):
    """Both deployments use the disposable database. Exercise a rollback before discarding it."""
    stable = [compose("ps", "-q", s) for s in ("db", "ranker")]
    options = None
    for live in (False, True, False):
        overlays = ("-f", "ai.yaml") + (("-f", "live.yaml") if live else ())
        compose(*overlays, "up", "-d", "--wait", "--wait-timeout", "200", "--no-deps", "--build", "app")
        host, port = compose(*overlays, "port", "app", "8080").split(":")
        check(host == "127.0.0.1", "只允许在回环地址测试")
        check([compose("ps", "-q", s) for s in ("db", "ranker")] == stable, "数据库或排序服务被替换")
        client = Client(port, live=live)
        check(client.login(owner)["displayName"] == "复测同学" and client.records() == records,
              "账号或历史记录未随应用保留")
        current = client.call("review/options")
        check(current["available"] and len(current["digest"]) == 64 and current["remaining"] == 12
              and (options is None or options == current), "模型、版本、权限或额度不一致")
        options = current
        visitor = Client(port, live=live)
        visitor.login(second)
        check(not visitor.call("review/options")["available"] and visitor.records() == ([], [], []),
              "另一账号获得了 AI 权限或他人记录")
        check(client.call("jobs?q=Java&retrieval=bm25f")["ranking"]["corpus"] == 5, "检索版本不符")
        print("通过  登录、账号权限、历史记录、检索和独立会话", client.prefix or "/", current["version"])


def run(work, *, promotion=False):
    # Only the public-format synthetic job snapshot is shared between sandboxes.
    (work / "files").mkdir()
    (work / "state").mkdir()
    (work / "state").chmod(0o733)
    (work / "state/active").write_text(fixture(work, "1") + "\n", encoding="ascii")
    with sandbox(work) as (start, recreate, compose, mysql, _):
        client, posting, owner, second = exercise(start("--build"), recreate)
        records = exercise_refresh(work, client, posting, recreate,
                                   lambda: compose("exec", "-T", "app", "cat", "/catalog/state/active"))
        backup = mysql("mysqldump", "--single-transaction", "--no-tablespaces", "--set-gtid-purged=OFF",
                       "--skip-add-drop-table", "--skip-add-locks", "--hex-blob")
        check(b"flyway_schema_history" in backup and b"candidate_resume" in backup
              and b"DROP TABLE" not in backup, "导出不完整或包含删表指令")

    # The old containers and volume no longer exist. Restore before Flyway starts.
    with sandbox(work) as (start, _, compose, mysql, folder):
        compose("up", "-d", "--wait", "--wait-timeout", "200", "db")
        check(not mysql("mysql", "-BN", "-e", "SHOW TABLES").strip(), "还原目标必须是空库")
        mysql("mysql", "--binary-mode", data=backup)
        restored = Client(start("--build"))
        check(restored.login(owner)["displayName"] == "复测同学", "还原后的昵称发生变化")
        check(restored.records() == records, "还原后简历、历史收藏或投递记录发生变化")
        other = Client(restored.port)
        other.login(second)
        check(other.records() == ([], [], []), "还原后两账号的记录未隔离")
        print("通过  独立空卷、全新数据库密钥、逻辑备份还原、重新登录、历史快照和账号隔离")
        exercise_coach(folder, compose, restored, owner, second, records)
        if promotion:
            exercise_promotion(compose, owner, second, records)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--promotion", action="store_true", help="用同一批虚构记录再验证根目录发布和回退")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="jobfit-qa-") as temp:
        run(Path(temp).resolve(), promotion=args.promotion)
