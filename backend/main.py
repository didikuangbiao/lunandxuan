import functools
import hashlib
import io
import json
import operator
import os
import random
import secrets
import sqlite3
import time
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener
from pydantic import BaseModel, Field

register_heif_opener()
sqlite3.register_adapter(date, lambda d: d.isoformat())
root = Path(__file__).parent
dbfile = Path(os.getenv("DATA_DIR", root / "data")) / "home.sqlite"
bank = json.loads((root / "questions.json").read_text())
zone = timezone(timedelta(hours=8))
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def now():
    return int(time.time())


def today():
    return datetime.fromtimestamp(now(), zone).date()


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def connect():
    db = sqlite3.connect(dbfile, timeout=10, check_same_thread=False)
    db.row_factory = sqlite3.Row
    return db


def init():
    dbfile.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as db:
        db.executescript((root / "schema.sql").read_text())


init()


def invite(uid):
    token = secrets.token_urlsafe(32)
    with closing(connect()) as db, db:
        db.execute(
            "REPLACE INTO invites VALUES(?,?,?)", (digest(token), uid, now() + 86400)
        )
    return token


def check(ok, msg="操作无效", status=400):
    if not ok:
        raise HTTPException(status, msg)


@app.middleware("http")
async def privacy(request: Request, call_next):
    if request.method not in ("GET", "HEAD") and request.headers.get("x-home") != "1":
        return JSONResponse({"detail": "请求无效"}, 403)
    result = await call_next(request)
    result.headers["Cache-Control"] = "private, no-store"
    result.headers["X-Content-Type-Options"] = "nosniff"
    return result


def auth(request: Request):
    with closing(connect()) as db, db:
        db.execute("BEGIN" if request.method == "GET" else "BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT uid FROM sessions WHERE hash=? AND expires>?",
            (digest(request.cookies.get("home", "")), now()),
        ).fetchone()
        check(row, "请使用有效邀请链接进入", 401)
        yield db, row[0]


AUTH = Depends(auth)


class Login(BaseModel):
    token: str


@app.post("/api/login")
def login(data: Login, response: Response):
    with closing(connect()) as db, db:
        row = db.execute(
            "DELETE FROM invites WHERE hash=? AND expires>? RETURNING uid",
            (digest(data.token), now()),
        ).fetchone()
        check(row, "邀请已使用或已过期", 403)
        token = secrets.token_urlsafe(32)
        age = 180 * 86400
        db.execute(
            "REPLACE INTO sessions VALUES(?,?,?)", (digest(token), row[0], now() + age)
        )
        response.set_cookie(
            "home",
            token,
            max_age=age,
            httponly=True,
            secure=os.getenv("LOCAL_HTTP") != "1",
            samesite="lax",
        )


@app.post("/api/logout")
def logout(response: Response, user=AUTH):
    db, u = user
    db.execute("DELETE FROM sessions WHERE uid=?", (u,))
    response.delete_cookie("home")


def snapshot(db, u):
    stamp = now()

    def rows(sql, *args):
        return [dict(r) for r in db.execute(sql, args)]

    questions = rows("SELECT * FROM questions ORDER BY id DESC")
    answers = rows(
        """SELECT a.* FROM answers a JOIN questions q ON q.id=a.qid
        WHERE a.uid=? OR q.status='done' ORDER BY a.uid""",
        u,
    )
    grouped = {}
    for a in answers:
        grouped.setdefault(a["qid"], []).append(a)
    for q in questions:
        q["answers"] = grouped.get(q["id"], [])
    return {
        "me": u,
        "now": stamp,
        "today": today(),
        "couple": rows("SELECT * FROM couples")[0],
        "users": rows("SELECT * FROM users ORDER BY id"),
        "diaries": rows("SELECT uid,day,body,photo FROM diaries"),
        "moods": rows("SELECT * FROM moods"),
        "questions": questions,
        "letters": rows(
            "SELECT * FROM letters WHERE uid=? OR due<=? ORDER BY due DESC", u, stamp
        ),
        "events": rows(
            """SELECT * FROM interactions WHERE status='pending' OR
            (seen=0 AND ((status='hug' AND uid!=?) OR (status!='hug' AND uid=?))) ORDER BY id DESC""",
            u,
            u,
        ),
        "favorites": [
            r[0] for r in db.execute("SELECT item FROM favorites WHERE uid=?", (u,))
        ],
        "categories": list(bank),
    }


@app.get("/api/state")
def state(user=AUTH):
    return snapshot(*user)


class Dates(BaseModel):
    start: date | None = None
    meet: date | None = None


@app.put("/api/dates")
def settings(data: Dates, user=AUTH):
    check(not data.start or data.start <= today(), "相爱日期不能在未来")
    user[0].execute("UPDATE couples SET start=?,meet=?", (data.start, data.meet))


@app.get("/api/photos/{key}")
def photo(key: str, user=AUTH):
    row = user[0].execute("SELECT image FROM diaries WHERE photo=?", (key,)).fetchone()
    check(row, "照片不存在", 404)
    return Response(row[0], media_type="image/jpeg")


def clean_photo(file):
    check((file.size or 0) <= 20 * 1024**2, "图片超过 20 MB")
    try:
        with Image.open(file.file, formats=["JPEG", "PNG", "WEBP", "HEIF"]) as img:
            if img.width * img.height > 52000000:
                raise ValueError()
            img.thumbnail((2400, 2400))
            clean = ImageOps.exif_transpose(img).convert("RGB")
            clean.info.clear()
            buf = io.BytesIO()
            clean.save(buf, "JPEG", quality=88)
            return buf.getvalue()
    except (ValueError, OSError, RuntimeError, Image.DecompressionBombError):
        raise HTTPException(400, "请使用有效的 JPEG、PNG、WebP 或 HEIC 照片")


@app.put("/api/diaries/{day}")
def diary(
    day: date,
    body: str = Form("", max_length=500),
    remove: bool = Form(False),
    file: UploadFile | None = None,
    user=AUTH,
):
    db, u = user
    check(day <= today(), "不能记录未来")
    old = db.execute(
        "SELECT photo,image FROM diaries WHERE uid=? AND day=?", (u, day)
    ).fetchone()
    key, image = old if old and not remove else (None, None)
    if file:
        key, image = secrets.token_hex(16), clean_photo(file)
    check(body.strip() or image, "请写一句话或上传照片")
    db.execute(
        "REPLACE INTO diaries VALUES(?,?,?,?,?)", (u, day, body.strip(), key, image)
    )


@app.delete("/api/diaries/{day}")
def erase(day: date, user=AUTH):
    db, u = user
    db.execute("DELETE FROM diaries WHERE uid=? AND day=?", (u, day))
    if not db.execute("SELECT 1 FROM diaries WHERE day=?", (day,)).fetchone():
        db.execute("DELETE FROM favorites WHERE item=?", ("d" + str(day),))


class Mood(BaseModel):
    weather: int = Field(ge=0, le=6)
    body: str = Field("", max_length=80)


@app.put("/api/mood")
def mood(data: Mood, user=AUTH):
    db, u = user
    db.execute(
        "REPLACE INTO moods VALUES(?,?,?,?)", (u, today(), data.weather, data.body)
    )


class Text(BaseModel):
    body: str = Field(min_length=1, max_length=500, pattern=r"\S")


class Question(Text):
    blind: bool = False


@app.get("/api/random")
def draw(category: str = "", exclude: str = "", user=AUTH):
    check(not category or category in bank)
    pool = (
        bank[category]
        if category
        else functools.reduce(operator.iadd, bank.values(), [])
    )
    used = {r[0] for r in user[0].execute("SELECT body FROM questions")}
    choices = [v for v in pool if v != exclude]
    return random.choice([v for v in choices if v not in used] or choices)


@app.post("/api/questions")
def ask(data: Question, user=AUTH):
    db, u = user
    db.execute(
        "INSERT INTO questions(uid,day,body,blind) VALUES(?,?,?,?)",
        (u, today(), data.body, data.blind),
    )


@app.put("/api/questions/{key}")
def answer(key: int, data: Text | None = None, user=AUTH):
    db, u = user
    q = db.execute("SELECT * FROM questions WHERE id=?", (key,)).fetchone()
    check(q and q["status"] == "open", "问题已关闭", 409)
    check(q["blind"] or q["uid"] != u, "只有对方能回答", 403)
    if not data:
        db.execute("UPDATE questions SET status='skip' WHERE id=?", (key,))
        return
    db.execute("REPLACE INTO answers VALUES(?,?,?,?)", (key, u, data.body, now()))
    if (
        db.execute("SELECT count(*) FROM answers WHERE qid=?", (key,)).fetchone()[0]
        == 1 + q["blind"]
    ):
        db.execute("UPDATE questions SET status='done' WHERE id=?", (key,))


class Letter(BaseModel):
    body: str = Field(max_length=3000, pattern=r"\S")
    due: int


@app.post("/api/letters")
def seal(data: Letter, user=AUTH):
    db, u = user
    stamp = now()
    check(stamp < data.due < 253402271999, "请选择未来的送达时间")
    db.execute(
        "INSERT INTO letters(uid,body,at,due) VALUES(?,?,?,?)",
        (u, data.body, stamp, data.due),
    )


@app.delete("/api/letters/{key}")
def recall(key: int, user=AUTH):
    db, u = user
    check(
        db.execute(
            "DELETE FROM letters WHERE id=? AND uid=? AND due>?", (key, u, now())
        ).rowcount,
        "无法撤回",
        409,
    )


@app.put("/api/letters/{key}")
def read(key: int, user=AUTH):
    db, u = user
    check(
        db.execute(
            "UPDATE letters SET seen=1 WHERE id=? AND uid!=? AND due<=?",
            (key, u, now()),
        ).rowcount
    )


@app.post("/api/hug")
def hug(user=AUTH):
    db, u = user
    db.execute("INSERT INTO interactions(uid,status) VALUES(?,'hug')", (u,))


@app.post("/api/cards")
def card(data: Text, user=AUTH):
    db, u = user
    check(
        db.execute(
            "INSERT OR IGNORE INTO interactions(uid,body,status) VALUES(?,?,'pending')",
            (u, data.body),
        ).rowcount,
        "已有一张待处理的卡",
        409,
    )


class Action(BaseModel):
    action: Literal["accept", "wait", "reply", "seen"]
    body: str = Field("", max_length=500)


@app.put("/api/events/{key}")
def respond(key: int, data: Action, user=AUTH):
    db, u = user
    if data.action == "seen":
        check(
            db.execute(
                """UPDATE interactions SET seen=1 WHERE id=? AND status!='pending'
           AND ((status='hug' AND uid!=?) OR (status!='hug' AND uid=?))""",
                (key, u, u),
            ).rowcount
        )
        return
    stamp = now()
    check(data.action != "reply" or data.body.strip(), "请写下回复")
    status = "pending" if data.action == "wait" else data.action
    check(
        db.execute(
            """UPDATE interactions SET status=?,until=?,reply=? WHERE id=? AND uid!=?
      AND status='pending' AND until<=?""",
            (
                status,
                stamp + 600 if status == "pending" else 0,
                data.body,
                key,
                u,
                stamp,
            ),
        ).rowcount,
        "暂时不能回应",
        409,
    )


@app.put("/api/favorites/{item}")
def favorite(item: str, active: bool, user=AUTH):
    db, u = user
    if not active:
        db.execute("DELETE FROM favorites WHERE uid=? AND item=?", (u, item))
        return
    sql = {
        "d": "SELECT 1 FROM diaries WHERE day=?",
        "q": 'SELECT 1 FROM questions WHERE id=? AND status="done"',
        "l": "SELECT 1 FROM letters WHERE id=? AND due<=?",
    }
    kind = item[0]
    check(
        kind in sql
        and db.execute(
            sql[kind], (item[1:], now()) if kind == "l" else (item[1:],)
        ).fetchone()
    )
    db.execute("INSERT OR IGNORE INTO favorites VALUES(?,?)", (u, item))
