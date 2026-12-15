"""Local-only preview with disposable data, never shipped in the API image."""

import os
import sys
import tempfile
from pathlib import Path

import uvicorn
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "backend"))
tmp = tempfile.TemporaryDirectory()
os.environ.update(DATA_DIR=tmp.name, LOCAL_HTTP="1")
import main

app = main.app
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


@app.get("/demo/{uid}")
def demo(uid: int):
    main.check(uid in (1, 2))
    response = RedirectResponse("/")
    main.login(main.Login(token=main.invite(uid)), response)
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
