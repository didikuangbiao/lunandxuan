import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]


def run(*args, cwd=root):
    subprocess.run(args, cwd=cwd, check=True)


if "--frontend-only" not in sys.argv:
    run(sys.executable, "-m", "unittest", "discover", "-s", "backend", "-v")
for cmd in ["test", "build"]:
    run("pnpm", "run", cmd, cwd=root / "frontend")
if "--browser" in sys.argv:
    server = subprocess.Popen(
        [sys.executable, "scripts/preview.py"],
        cwd=root,
        env={**os.environ, "PORT": "8037"},
    )
    try:
        for i in range(60):
            if server.poll() is not None:
                raise RuntimeError("预览服务启动失败")
            try:
                urllib.request.urlopen("http://127.0.0.1:8037/", timeout=1).close()
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise TimeoutError()
        # Every suite runs against the disposable preview data;
        # run() raises on the first failure, so verify exits nonzero
        # if any suite fails. chat-read (read-position regressions)
        # and night (fullscreen alignment at fixed clocks) are part
        # of the standard regression, not optional extras. accounts
        # runs last: it binds credentials, after which demo entry
        # no longer lands on the home nav.
        for suite in [
            "flow", "room", "companions", "chat-read", "chat-layout", "chat-voice", "chat-theme", "skins", "doodles", "night", "accounts",
        ]:
            run("node", f"tests/{suite}.mjs", cwd=root / "frontend")
    finally:
        server.terminate()
        server.wait()
