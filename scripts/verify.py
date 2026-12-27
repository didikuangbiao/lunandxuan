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
        run("node", "tests/flow.mjs", cwd=root / "frontend")
        run("node", "tests/room.mjs", cwd=root / "frontend")
        run("node", "tests/companions.mjs", cwd=root / "frontend")
        run("node", "tests/accounts.mjs", cwd=root / "frontend")
    finally:
        server.terminate()
        server.wait()
