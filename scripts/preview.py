"""Local-only preview with disposable data, never shipped in the API image."""

import os
import sys
import tempfile
from pathlib import Path

import uvicorn
from fastapi import Request
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "backend"))
tmp = tempfile.TemporaryDirectory()
# Local previews never start a delivery worker, even with a configured shell.
os.environ.update(DATA_DIR=tmp.name, LOCAL_HTTP="1", WEB_PUSH_ENABLED="0")
import main

app = main.app
if path := os.getenv("LOCAL_PUSH_PUBLIC_FILE"):
    import re

    public = Path(path).read_text().strip()
    if not re.fullmatch(r"B[A-Za-z0-9_-]{86}", public):
        raise ValueError("Expected a Web Push public component")
    app.state.preview_public = public
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


@app.get("/demo/{uid}")
def demo(uid: int, request: Request):
    main.check(uid in (1, 2))
    # Tabs share host cookies. Keep one loopback host per role, on the same server.
    host = "127.0.0.1" if uid == 1 else "localhost"
    if request.url.hostname != host:
        return RedirectResponse(str(request.url.replace(hostname=host)))
    response = RedirectResponse("/")
    main.login(main.Login(token=main.invite(uid)), response, request)
    return response


@app.get("/trial/{uid}")
def trial(uid: int):
    main.check(uid in (1, 2))
    return RedirectResponse("/#invite=" + main.invite(uid))


if __name__ == "__main__":
    app.mount("/", StaticFiles(directory=root / "frontend/dist", html=True))
    uvicorn.run(
        app, host="127.0.0.1", port=int(os.getenv("PORT", "8035")), access_log=False
    )
