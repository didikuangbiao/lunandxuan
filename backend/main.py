import asyncio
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
from contextlib import asynccontextmanager, closing, suppress
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

import accounts
import companions
import idempotent
import migrate
import push
import studio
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


@asynccontextmanager
async def lifespan(app):
    send = push.configured()
    app.state.push = send
    task = asyncio.create_task(push.worker(connect, now, send)) if send else asyncio.create_task(push.capsule_worker(connect, now))
    try:
        yield
    finally:
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.state.push = None
app.state.preview_public = None


def now():
    return int(time.time())


def today():
    return datetime.fromtimestamp(now(), zone).date()


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def connect():
    db = sqlite3.connect(dbfile, timeout=10, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA busy_timeout=5000")
    return db


def init():
    dbfile.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as db:
        migrate.initialize(db)


init()


def invite(uid):
    token = secrets.token_urlsafe(32)
    with closing(connect()) as db, db:
        check(
            not db.execute("SELECT 1 FROM accounts WHERE uid=?", (uid,)).fetchone(),
            "已绑定账号请使用 recover",
        )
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
    if result.status_code == 422 and request.url.path.startswith(
        ("/api/account", "/api/login")
    ):
        result = JSONResponse({"detail": "请检查输入格式"}, 422)
    result.headers["Cache-Control"] = "private, no-store"
    result.headers["X-Content-Type-Options"] = "nosniff"
    return result


def limit(request: Request):
    path = request.url.path.rstrip("/")
    if request.method != "POST" or not (
        path.startswith("/api/account/") or path == "/api/login"
    ):
        return
    action = path.split("/")[-1]
    if action in ("read", "cancel", "exchange"):
        return
    ip = request.headers.get("x-real-ip") if os.getenv("LOCAL_HTTP") != "1" else None
    ip = ip or (request.client.host if request.client else "local")
    with closing(connect()) as db, db:
        accounts.throttle(db, ip + "|" + action, now(), 4 if action == "assist" else 12)
        accounts.throttle(db, "global|" + action, now(), 40)


app.router.dependencies.append(Depends(limit))


def auth(request: Request):
    with closing(connect()) as db, db:
        db.execute("BEGIN" if request.method == "GET" else "BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT uid,id,active FROM sessions WHERE hash=? AND expires>?",
            (digest(request.cookies.get("home", "")), now()),
        ).fetchone()
        check(row, "请使用有效邀请链接进入", 401)
        request.state.device = row["id"]
        if (
            request.method != "GET" and request.url.path != "/api/visit"
        ) or now() - row["active"] > 60:
            if request.method == "GET":
                db.commit()
                db.execute("BEGIN IMMEDIATE")
            check(
                db.execute(
                    "UPDATE sessions SET active=? WHERE id=? AND expires>?",
                    (now(), row["id"], now()),
                ).rowcount,
                "请重新登录",
                401,
            )
            db.execute(
                "UPDATE users SET last_seen=? WHERE id=?", (now(), row["uid"])
            )
        yield db, row[0]


AUTH = Depends(auth)


class Login(BaseModel):
    token: str


@app.post("/api/login")
def login(data: Login, response: Response, request: Request):
    with closing(connect()) as db, db:
        row = db.execute(
            "DELETE FROM invites WHERE hash=? AND expires>? RETURNING uid",
            (digest(data.token), now()),
        ).fetchone()
        check(
            row
            and not db.execute(
                "SELECT 1 FROM accounts WHERE uid=?", (row[0],)
            ).fetchone(),
            "邀请已使用或已过期",
            403,
        )
        accounts.issue(db, row[0], request, response, now())


@app.post("/api/logout")
def logout(request: Request, response: Response, user=AUTH):
    db, _u = user
    db.execute("DELETE FROM sessions WHERE id=?", (request.state.device,))
    response.delete_cookie("home")


@app.get("/api/push")
def push_status(request: Request, user=AUTH):
    db, _uid = user
    active = db.execute(
        "SELECT endpoint FROM push_subscriptions WHERE device=?",
        (request.state.device,),
    ).fetchone()
    return {
        "subscribed": bool(active),
        "endpointHash": digest(active[0]) if active else None,
        "publicKey": app.state.push.public
        if app.state.push
        else app.state.preview_public,
        "subscriptionOnly": bool(app.state.preview_public),
    }


@app.put("/api/push")
def register_push(request: Request, data: push.Subscription, user=AUTH):
    check(app.state.push is not None or app.state.preview_public, "手机推送未启用", 503)
    check(push.ENDPOINT.fullmatch(data.endpoint), "暂不支持这个推送服务")
    push.subscribe(*user, data, now(), request.state.device)


@app.delete("/api/push")
def disable_push(request: Request, user=AUTH):
    db, _uid = user
    db.execute("DELETE FROM push_subscriptions WHERE device=?", (request.state.device,))



DAILY_QUESTIONS = [
    "今天有什么小事让你想起我？", "最近一次偷偷笑，是因为什么？",
    "如果今晚能一起吃一顿饭，你想吃什么？", "你最喜欢我哪一个小习惯？",
    "异地最难熬的时刻，你是怎么撑过去的？", "下次见面，你最想先做什么？",
    "我做过什么让你觉得很被爱？", "你手机里最舍不得删的一张照片是什么？",
    "如果能瞬间移动到我身边一小时，你想干嘛？", "最近有什么烦恼想让我分担？",
    "你希望我们老了以后还一起做什么？", "哪首歌一听就会想起我？",
    "你觉得我们最默契的一件事是什么？", "今天的你，需要一个抱抱还是奶茶？",
    "有什么话你一直想当面告诉我？", "你理想中的周末二人世界是什么样？",
    "我哪句话让你记到现在？", "如果给我们的故事起个标题，会叫什么？",
    "你最想和我一起去的城市是哪里？", "最近学到了什么新东西想教我？",
    "你难过的时候，希望我怎么做？", "我们之间最搞笑的一次误会是什么？",
    "你觉得我最可爱的瞬间是什么时候？", "如果明天放假一天，你想怎么安排我们？",
    "有什么小愿望希望我帮你实现？", "你最珍惜我们哪一段回忆？",
    "今天夸我一句吧，你想夸什么？", "你希望我们的家是什么样子？",
    "哪一刻让你确定就是我了？", "睡前最后一个念头，今晚会是什么？",
]


def daily_question(db, stamp):
    """每天 09:00 后首次 snapshot 生成今日一问（uid=0、blind=1 两人都答）。"""
    dt = datetime.fromtimestamp(stamp, zone)
    if dt.hour < 9:
        return
    day = dt.date().isoformat()
    used = {r[0] for r in db.execute("SELECT body FROM questions")}
    start = dt.date().toordinal() % len(DAILY_QUESTIONS)
    body = next(
        (DAILY_QUESTIONS[(start + i) % len(DAILY_QUESTIONS)]
         for i in range(len(DAILY_QUESTIONS))
         if DAILY_QUESTIONS[(start + i) % len(DAILY_QUESTIONS)] not in used),
        DAILY_QUESTIONS[start],
    )
    try:
        cur = db.execute(
            """INSERT INTO questions(uid,day,body,blind)
            SELECT 0,?,?,1 WHERE NOT EXISTS(SELECT 1 FROM questions WHERE day=?)""",
            (day, body, day),
        )
    except sqlite3.OperationalError:
        return
    if cur.rowcount:
        qid = cur.lastrowid
        for uid in (1, 2):
            push.notify(db, uid, "question", stamp, "q" + str(qid))

def snapshot(db, u):
    stamp = now()
    daily_question(db, stamp)

    def rows(sql, *args):
        return [dict(r) for r in db.execute(sql, args)]

    def page(items, floor, cursor):
        """Trim a 301-row fetch to the snapshot page + boundary meta.

        complete: every visible record is in the snapshot. floor:
        ordering key of the oldest record in the window. cursor:
        history paging cursor for older records, None when complete.
        """
        complete = len(items) <= 300
        items = items[:300]
        oldest = items[-1] if items else None
        return items, {
            "complete": complete,
            "floor": floor(oldest) if oldest else None,
            "cursor": None if complete or not oldest else cursor(oldest),
        }

    questions, questions_page = page(
        rows("SELECT * FROM questions ORDER BY id DESC LIMIT 301"),
        lambda q: f"{q['id']:012d}",
        lambda q: str(q["id"]),
    )
    diaries, diaries_page = page(
        rows("SELECT uid,day,body,photo FROM diaries ORDER BY day DESC, uid LIMIT 301"),
        lambda d: f"{d['day']}|{99 - d['uid']:02d}",
        lambda d: f"{d['day']}|{d['uid']}",
    )
    moods, moods_page = page(
        rows("SELECT * FROM moods ORDER BY day DESC, uid LIMIT 301"),
        lambda m: f"{m['day']}|{99 - m['uid']:02d}",
        lambda m: f"{m['day']}|{m['uid']}",
    )
    letters, letters_page = page(
        rows(
            "SELECT * FROM letters WHERE uid=? OR due<=? ORDER BY due DESC, id DESC LIMIT 301",
            u, stamp,
        ),
        lambda l: f"{l['due']:012d}|{l['id']:012d}",
        lambda l: f"{l['due']}|{l['id']}",
    )
    answers = rows(
        """SELECT a.* FROM answers a JOIN questions q ON q.id=a.qid
        WHERE q.id IN (SELECT id FROM questions ORDER BY id DESC LIMIT 300)
        AND (a.uid=? OR q.status='done') ORDER BY a.uid""",
        u,
    )
    grouped = {}
    for a in answers:
        grouped.setdefault(a["qid"], []).append(a)
    for q in questions:
        q["answers"] = grouped.get(q["id"], [])
    return {
        "me": u,
        "chatTheme": (lambda r: {"theme": r[0] or "A", "rev": r[1] or 0})(db.execute("SELECT chat_theme,chat_theme_rev FROM users WHERE id=?", (u,)).fetchone()),
        "now": stamp,
        "today": today(),
        "couple": rows("SELECT * FROM couples")[0],
        "users": rows("SELECT id,name,animal,city,outfit,last_seen FROM users ORDER BY id"),
        "alerts": rows(
            "SELECT id,kind,at FROM alerts WHERE uid=? ORDER BY id DESC LIMIT 100", u
        ),
        "diaries": diaries,
        "moods": moods,
        "questions": questions,
        "letters": letters,
        "pages": {
            "diaries": diaries_page,
            "moods": moods_page,
            "questions": questions_page,
            "letters": letters_page,
        },
        "deletions": rows(
            "SELECT kind, item_key AS key FROM deletions ORDER BY kind, item_key"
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
        "wishList": rows("SELECT * FROM wish_list ORDER BY done, id DESC"),
        "life": companions.snapshot(db, u, datetime.fromtimestamp(stamp, zone)),
        "room": studio.snapshot(db, datetime.fromtimestamp(stamp, zone)),
    }


@app.get("/api/state")
def state(user=AUTH):
    return snapshot(*user)


@app.get("/api/history")
def history(kind: str, cursor: str = "", limit: int = 50,
            day: str = "", month_day: str = "", user=AUTH):
    """Cursor paging over older records; snapshot only carries the first page.

    Days are Beijing dates as stored. Visibility rules match snapshot:
    blind answers stay hidden until done, timed letters/keepsakes stay
    hidden from the recipient until due.
    """
    db, u = user
    stamp = now()
    limit = max(1, min(limit, 100))

    def rows(sql, *args):
        return [dict(r) for r in db.execute(sql, args)]

    def page(items, key):
        nxt = key(items[limit - 1]) if len(items) > limit else None
        return {"items": items[:limit], "next_cursor": nxt}

    if kind in ("diaries", "moods"):
        cols = "uid,day,body,photo" if kind == "diaries" else "*"
        where, args = [], []
        if day:
            check(len(day) == 10, "日期无效")
            where.append("day=?")
            args.append(day)
        if month_day:
            check(len(month_day) == 5, "日期无效")
            where.append("substr(day,6,5)=?")
            args.append(month_day)
        if cursor:
            c_day, _, c_uid = cursor.partition("|")
            where.append("(day<? OR (day=? AND uid>?))")
            args += [c_day, c_day, int(c_uid or 0)]
        sql = f"SELECT {cols} FROM {kind}"
        if where:
            sql += " WHERE " + " AND ".join(where)
        items = rows(sql + " ORDER BY day DESC, uid LIMIT ?", *args, limit + 1)
        return page(items, lambda r: f"{r['day']}|{r['uid']}")
    if kind == "questions":
        where, args = "", []
        if cursor:
            where, args = "WHERE id<?", [int(cursor)]
        items = rows(
            f"SELECT * FROM questions {where} ORDER BY id DESC LIMIT ?",
            *args, limit + 1,
        )
        if items:
            ids = [q["id"] for q in items]
            marks = ",".join("?" * len(ids))
            grouped = {}
            for a in rows(
                f"""SELECT a.* FROM answers a JOIN questions q ON q.id=a.qid
                WHERE a.qid IN ({marks}) AND (a.uid=? OR q.status='done')
                ORDER BY a.uid""",
                *ids, u,
            ):
                grouped.setdefault(a["qid"], []).append(a)
            for q in items:
                q.pop("client_id", None)
                q["answers"] = grouped.get(q["id"], [])
        return page(items, lambda r: str(r["id"]))
    if kind == "letters":
        where = "(uid=? OR due<=?)"
        args = [u, stamp]
        if cursor:
            c_due, _, c_id = cursor.partition("|")
            where += " AND (due<? OR (due=? AND id<?))"
            args += [int(c_due), int(c_due), int(c_id or 0)]
        items = rows(
            f"SELECT id,uid,body,at,due,seen FROM letters WHERE {where} "
            "ORDER BY due DESC, id DESC LIMIT ?",
            *args, limit + 1,
        )
        return page(items, lambda r: f"{r['due']}|{r['id']}")
    if kind in ("keepsakes", "voice", "gifts"):
        where = "(uid=? OR due<=?)"
        args = [u, stamp]
        if kind != "keepsakes":
            where += " AND kind=?"
            args.append("voice" if kind == "voice" else "gift")
        if cursor:
            where += " AND id<?"
            args.append(int(cursor))
        items = rows(
            "SELECT id,uid,kind,spot,body,at,due,seen,mime,transcript "
            f"FROM keepsakes WHERE {where} ORDER BY id DESC LIMIT ?",
            *args, limit + 1,
        )
        return page(items, lambda r: str(r["id"]))
    if kind == "favorites":
        items = rows(
            "SELECT item FROM favorites WHERE uid=? AND item>? ORDER BY item LIMIT ?",
            u, cursor, limit + 1,
        )
        return page(items, lambda r: r["item"])
    if kind == "flowers":
        where, args = "", []
        if cursor:
            where, args = "WHERE id<?", [int(cursor)]
        items = rows(
            f"SELECT * FROM flowers {where} ORDER BY id DESC LIMIT ?",
            *args, limit + 1,
        )
        return page(items, lambda r: str(r["id"]))
    raise HTTPException(400, "不支持的历史类型")


class Dates(BaseModel):
    start: date | None = None
    meet: date | None = None


class CharacterChoice(BaseModel):
    animal: str


@app.put("/api/character")
def character(data: CharacterChoice, user=AUTH):
    check(
        data.animal in ("bear", "bunny", "cat", "fox", "penguin"),
        "没有这个角色",
    )
    user[0].execute("UPDATE users SET animal=? WHERE id=?", (data.animal, user[1]))


class OutfitChoice(BaseModel):
    outfit: str


@app.put("/api/outfit")
def outfit(data: OutfitChoice, user=AUTH):
    check(
        data.outfit in ("", "hat-knit", "hat-straw", "hat-flower", "hat-party"),
        "没有这件服装",
    )
    user[0].execute(
        "UPDATE users SET outfit=? WHERE id=?", (data.outfit or None, user[1])
    )


class CityChoice(BaseModel):
    city: str


@app.put("/api/city")
def city(data: CityChoice, user=AUTH):
    name = data.city.strip()[:20]
    check(bool(name), "城市不能为空")
    user[0].execute("UPDATE users SET city=? WHERE id=?", (name, user[1]))


_weather_cache = {}


@app.get("/api/weather")
def weather(lat: float, lon: float, user=AUTH):
    import json as _json
    import time as _time
    import urllib.request

    check(-90 <= lat <= 90 and -180 <= lon <= 180, "坐标无效")
    key = (round(lat, 2), round(lon, 2))
    hit = _weather_cache.get(key)
    if hit and _time.time() - hit[0] < 1800:
        return hit[1]
    url = (
        "https://api.open-meteo.com/v1/forecast?latitude=%s&longitude=%s"
        "&current=weather_code,temperature_2m" % (lat, lon)
    )
    try:
        with urllib.request.urlopen(url, timeout=10) as r:
            data = _json.loads(r.read())
        out = {
            "code": data["current"]["weather_code"],
            "temp": round(data["current"]["temperature_2m"]),
        }
    except Exception:
        return JSONResponse({"detail": "天气服务暂时不可用"}, 502)
    _weather_cache[key] = (_time.time(), out)
    return out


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
    # A recreated diary is alive again; drop any earlier deletion info.
    db.execute(
        "DELETE FROM deletions WHERE kind='diaries' AND item_key=?",
        (f"{day}|{u}",),
    )
    if old and old[0] and old[0] != key:
        clear_frame(db, "photo:" + old[0])
    push.enqueue(db, u, "diary", now())


def clear_frame(db, item):
    db.execute("UPDATE frames SET item=NULL, version=version+1 WHERE item=?", (item,))


@app.delete("/api/diaries/{day}")
def erase(day: date, user=AUTH):
    db, u = user
    old = db.execute(
        "SELECT photo FROM diaries WHERE uid=? AND day=?", (u, day)
    ).fetchone()
    if old and old[0]:
        clear_frame(db, "photo:" + old[0])
    if db.execute(
        "DELETE FROM diaries WHERE uid=? AND day=?", (u, day)
    ).rowcount:
        db.execute(
            "INSERT OR REPLACE INTO deletions VALUES('diaries',?,?)",
            (f"{day}|{u}", now()),
        )
    if not db.execute("SELECT 1 FROM diaries WHERE day=?", (day,)).fetchone():
        clear_frame(db, "day:" + str(day))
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
    push.enqueue(db, u, "mood", now())


class Text(BaseModel):
    body: str = Field(min_length=1, max_length=500, pattern=r"\S")


class Question(Text):
    blind: bool = False
    request_id: str | None = None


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
    rid = idempotent.request_id(data.request_id)
    old = idempotent.existing(db, "questions", u, rid)
    if old:
        check(old["body"] == data.body, "这个问题已保存", 409)
        return {"id": old["id"], "duplicate": True}
    cur = db.execute(
        "INSERT INTO questions(uid,day,body,blind,client_id) VALUES(?,?,?,?,?)",
        (u, today(), data.body, data.blind, rid),
    )
    push.enqueue(db, u, "question", now(), "q" + str(cur.lastrowid))
    return {"id": cur.lastrowid, "duplicate": False}


@app.put("/api/questions/{key}")
def answer(key: int, data: Text | None = None, user=AUTH):
    db, u = user
    q = db.execute("SELECT * FROM questions WHERE id=?", (key,)).fetchone()
    check(q and q["status"] == "open", "问题已关闭", 409)
    check(q["blind"] or q["uid"] != u, "只有对方能回答", 403)
    db.execute("DELETE FROM alerts WHERE uid=? AND item=?", (u, "q" + str(key)))
    if not data:
        db.execute("UPDATE questions SET status='skip' WHERE id=?", (key,))
        return
    db.execute("REPLACE INTO answers VALUES(?,?,?,?)", (key, u, data.body, now()))
    if (
        db.execute("SELECT count(*) FROM answers WHERE qid=?", (key,)).fetchone()[0]
        == 1 + q["blind"]
    ):
        db.execute("UPDATE questions SET status='done' WHERE id=?", (key,))
        push.enqueue(db, u, "answer", now())


class Letter(BaseModel):
    body: str = Field(max_length=3000, pattern=r"\S")
    due: int
    request_id: str | None = None


@app.post("/api/letters")
def seal(data: Letter, user=AUTH):
    db, u = user
    stamp = now()
    check(stamp < data.due < 253402271999, "请选择未来的送达时间")
    rid = idempotent.request_id(data.request_id)
    old = idempotent.existing(db, "letters", u, rid)
    if old:
        check(old["body"] == data.body and old["due"] == data.due,
              "这封信已保存", 409)
        return {"id": old["id"], "duplicate": True}
    cur = db.execute(
        "INSERT INTO letters(uid,body,at,due,client_id) VALUES(?,?,?,?,?)",
        (u, data.body, stamp, data.due, rid),
    )
    return {"id": cur.lastrowid, "duplicate": False}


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
    db.execute(
        "INSERT OR REPLACE INTO deletions VALUES('letters',?,?)",
        (str(key), now()),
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


def record_interaction(db, u, kind, request_id):
    rid = idempotent.request_id(request_id)
    old = idempotent.existing(db, "interactions", u, rid)
    if old:
        check(old["status"] == kind, "这个互动已记录", 409)
        return {"id": old["id"], "duplicate": True}
    cur = db.execute(
        "INSERT INTO interactions(uid,status,client_id) VALUES(?,?,?)", (u, kind, rid)
    )
    push.enqueue_throttled(db, u, kind, now(), "e" + str(cur.lastrowid))
    return {"id": cur.lastrowid, "duplicate": False}


@app.post("/api/hug")
def hug(data: dict | None = None, user=AUTH):
    db, u = user
    return record_interaction(db, u, "hug", (data or {}).get("request_id"))


class Interact(BaseModel):
    kind: str
    request_id: str | None = None


@app.post("/api/interact")
def interact(data: Interact, user=AUTH):
    check(data.kind in ("pat", "kiss"), "没有这个互动")
    db, u = user
    return record_interaction(db, u, data.kind, data.request_id)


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
    push.enqueue(
        db,
        u,
        "card",
        now(),
        "e" + str(db.execute("SELECT last_insert_rowid()").fetchone()[0]),
    )


class Action(BaseModel):
    action: Literal["accept", "wait", "reply", "seen"]
    body: str = Field("", max_length=500)


@app.put("/api/events/{key}")
def respond(key: int, data: Action, user=AUTH):
    db, u = user
    db.execute("DELETE FROM alerts WHERE uid=? AND item=?", (u, "e" + str(key)))
    if data.action == "seen":
        row = db.execute(
            """SELECT uid,status,seen FROM interactions WHERE id=?
            AND status!='pending'
            AND ((status='hug' AND uid!=?) OR (status!='hug' AND uid=?))""",
            (key, u, u),
        ).fetchone()
        check(row)
        if not row[2]:
            db.execute("UPDATE interactions SET seen=1 WHERE id=?", (key,))
            if row[1] == "hug":
                push.notify(db, row[0], "hug_seen", now(), "h" + str(key))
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
    if status != "pending":
        push.enqueue(db, u, "reply", now(), "e" + str(key))


@app.put("/api/favorites/{item}")
def favorite(item: str, active: bool, user=AUTH):
    db, u = user
    if not active:
        db.execute("DELETE FROM favorites WHERE uid=? AND item=?", (u, item))
        return
    sql = {
        "v": "SELECT 1 FROM keepsakes WHERE kind='voice' AND id=?",
        "a": "SELECT 1 FROM drawings WHERE id=? AND status='done'",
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


studio.register(app, AUTH, lambda: now(), zone)

accounts.register(app, AUTH, connect, lambda: now())
companions.register(app, AUTH, lambda: now(), zone, clean_photo)
