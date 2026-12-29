import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]
os.environ.setdefault("PYTHON", sys.executable)


def run(*args, cwd=root):
    subprocess.run(args, cwd=cwd, check=True)


def run_pnpm(*args, cwd=root):
    exe = (shutil.which("pnpm.cmd") if os.name == "nt" else None) or shutil.which("pnpm") or "pnpm"
    run(exe, *args, cwd=cwd)


if "--frontend-only" not in sys.argv:
    run(sys.executable, "-m", "unittest", "discover", "-s", "backend", "-v")
for cmd in ["test", "build"]:
    run_pnpm("run", cmd, cwd=root / "frontend")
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
            "flow", "room", "companions", "chat-read", "chat-layout", "chat-voice", "chat-theme", "skins", "doodles", "night", "chat-search", "accounts",
        ]:
            run("node", f"tests/{suite}.mjs", cwd=root / "frontend")
    finally:
        server.terminate()
        server.wait()
