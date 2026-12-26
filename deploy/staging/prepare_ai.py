"""Prepare a dedicated key for one existing staging account. No key arguments, env or TAT input."""

import getpass
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import warnings

FOLDER = Path("/opt/jobfit-staging/secrets")
MARKER = "jobfit-staging"
APP_GROUP = 10001


def private_folder(folder: Path) -> None:
    if (not folder.is_absolute() or not folder.is_dir() or folder.resolve() != folder
            or folder.stat().st_uid != 0 or folder.stat().st_mode & 0o077):
        raise ValueError("需要现有的 root 私有目录，不能是链接")


def run(*args: str, stdin: str = "") -> str:
    result = subprocess.run(["docker", "--host", "unix:///var/run/docker.sock", *args],
                            input=stdin, text=True, capture_output=True,
                            check=False, timeout=15)
    if result.returncode:
        raise ValueError("检查不到本机测试环境，未写入凭据")
    return result.stdout.strip()


def account_id(username: str) -> int:
    if not re.fullmatch(r"[a-zA-Z0-9_]{3,32}", username):
        raise ValueError("请输入测试站已有的登录账号")
    container = run("ps", "-q", "--no-trunc",
                    "--filter", f"label=com.docker.compose.project={MARKER}",
                    "--filter", "label=com.docker.compose.service=db",
                    "--filter", "health=healthy")
    if not re.fullmatch("[0-9a-f]{64}", container):
        raise ValueError("没有找到唯一且健康的测试数据库")
    # Only a validated username goes into this read-only query. No passwords in arguments or output.
    sql = "SELECT id FROM account WHERE username = '" + username.lower() + "' LIMIT 1;\n"
    value = run("exec", "-i", container, "sh", "-ec",
                'MYSQL_PWD="$(cat /run/secrets/stage_app)" exec mysql --protocol=tcp '
                '-h127.0.0.1 -ujobfit_stage -Djobfit_stage -BN', stdin=sql)
    if not re.fullmatch("[1-9][0-9]{0,17}", value):
        raise ValueError("没有匹配的测试站账号，请先完成注册")
    return int(value)


def save(folder: Path, owner: int, token: str, *, rotate: bool) -> None:
    if not re.fullmatch(r"[!-~]{12,512}", token):
        raise ValueError("密钥格式无效，未写入")
    if not 1 <= owner < 10**18:
        raise ValueError("账号编号无效")
    private_folder(folder)
    dest = folder / "coach"
    settings = f"JOBFIT_AI_ACCOUNT_IDS={owner}\n".encode("ascii")
    if rotate:
        private_folder(dest)
        access, old = dest / "access.env", dest / "key"
        if (access.is_symlink() or old.is_symlink() or not old.is_file()
                or not access.is_file() or access.read_bytes() != settings):
            raise ValueError("轮换时只能更新原账号的密钥，配置不一致")
    elif dest.exists() or dest.is_symlink():
        raise ValueError("已有配置。只更新同一账号的密钥时用 --rotate")

    # Use a private sibling for atomic publication. Compose bind mounts must be recreated after rotation.
    with tempfile.TemporaryDirectory(prefix=".jobfit-key-", dir=folder) as tmp:
        stage = Path(tmp)
        key = stage / "key"
        with key.open("xb") as stream:
            os.fchmod(stream.fileno(), 0o600)
            stream.write(token.encode("ascii"))
            stream.flush()
            os.fsync(stream.fileno())
        os.chown(key, 0, APP_GROUP)
        key.chmod(0o440)
        if rotate:
            key.replace(dest / "key")
        else:
            new = stage / "coach"
            new.mkdir(mode=0o700)
            (new / "access.env").write_bytes(settings)
            (new / "access.env").chmod(0o600)
            key.rename(new / "key")
            new.rename(dest)


def main() -> int:
    if sys.argv[1:] not in ([], ["--rotate"]):
        print("参数无效。密钥只能在交互终端的隐藏输入框内填写。", file=sys.stderr)
        return 2
    if (os.name != "posix" or os.geteuid() != 0 or not sys.stdin.isatty()
            or not sys.stderr.isatty() or os.environ.get("DOCKER_HOST") or os.environ.get("DOCKER_CONTEXT")):
        print("请在测试服务器上使用 sudo 和交互式终端，不能使用远程命令表单或管道。", file=sys.stderr)
        return 2
    try:
        os.umask(0o077)
        private_folder(FOLDER)
        username = input("你已注册的 JobFit 测试站登录名（不是昵称） ").strip()
        owner = account_id(username)
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            token = getpass.getpass("百炼北京地域的 JobFit 专用密钥（输入不回显） ")
        save(FOLDER, owner, token.strip(), rotate="--rotate" in sys.argv)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (OSError, EOFError, getpass.GetPassWarning, KeyboardInterrupt, subprocess.SubprocessError):
        print("操作未完成。请检查当前终端、文件权限和测试数据库。", file=sys.stderr)
        return 1
    print("已准备独立密钥文件，没有调用模型。只重建测试站 app 后生效。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
