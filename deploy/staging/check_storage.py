"""Exercise a new, disposable MySQL staging stack. Never point at an existing site."""

import hashlib
import http.client
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
from urllib.parse import urlencode

from init_db import docker, provision

HERE = Path(__file__).resolve().parent
COOKIE = "JOBFIT_STAGING_SESSION"


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


class Client:
    """Loopback only. No redirects, environment proxy, real credentials or cookie jar."""

    def __init__(self, port):
        self.port = int(port)
        self.session = None
        self.csrf = None

    def call(self, path, method="GET", body=None):
        headers = {}
        if self.session:
            headers["Cookie"] = f"{COOKIE}={self.session}"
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
            conn.request(method, "/staging/api/" + path, data, headers)
            res = conn.getresponse()
            check(200 <= res.status < 300, f"{method} {path} HTTP {res.status}")
            cookies = SimpleCookie()
            for name, value in res.getheaders():
                if name.lower() == "set-cookie":
                    cookies.load(value)
            if COOKIE in cookies:
                cookie = cookies[COOKIE]
                check(cookie["path"] == "/staging" and cookie["secure"] and cookie["httponly"],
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
    progress = dict(stage="INTERVIEW", note="保留面试笔记", resumeTitle="后端方向",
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
    outsider.login(account(), create=True)
    check(outsider.records() == ([], [], []), "其他用户可见个人记录")
    print("通过  会话失效、重新登录、昵称、两份简历、收藏、投递日期与笔记、账号隔离")
    return after, job


def fixture(path):
    url = "https://example.org/position/1"
    key = (1 << 52) + (int.from_bytes(hashlib.sha256(url.encode()).digest()[:7], "big") >> 4)
    header = dict(format="jobfit-board-v1", batch="1" * 20, asOf="2026-12-26", count=1)
    row = dict(id=key, title="Java 开发", company="测试公司", cities=["广州"], category="后端",
               jobType="校招", education="本科", requiredTags=["Java"], dutyTags=[], titleTags=[],
               url=url, observed=header["asOf"], deadline=None)
    path.write_text("".join(json.dumps(line) + "\n" for line in [header, row]), encoding="utf8")


def run(work):
    project = "jobfit-qa-" + secrets.token_hex(8)
    volume = project + "_accounts"
    folder = work / "secrets"
    board = work / "qa.board.jsonl"
    fixture(board)
    env = dict(os.environ, JOBFIT_STAGE_PORT="0", JOBFIT_STAGE_SECRETS=str(folder),
               JOBFIT_BOARD_PATH=str(board))
    args = ["docker", "compose", "-p", project, "-f", "compose.yaml", "-f", "mysql.yaml", "-f", "board.yaml"]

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

    check(volume not in docker("volume", "ls", "-q").splitlines(), "测试卷已存在")
    provision(project, folder)
    try:
        exercise(start("--build"), recreate)
    finally:
        compose("down", "--rmi", "local")
        check(docker("volume", "inspect", "-f", '{{index .Labels "jobfit.accounts"}}', volume) == project,
              "仅清理本次新建的临时测试卷")
        docker("volume", "rm", volume)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="jobfit-qa-") as temp:
        run(Path(temp).resolve())
