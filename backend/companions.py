"""Private shared cottage and daily rituals. All deadlines use the server clock."""

from datetime import datetime, timedelta
from math import hypot
from threading import Lock
from typing import Literal

import idempotent
import push
from fastapi import Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field


_whisper = None
_whisper_lock = Lock()
_transcribe_lock = Lock()


def require(condition, msg="操作无效", status=400):
    if not condition:
        raise HTTPException(status, msg)


class Visit(BaseModel):
    tab: str = Field(pattern=r"^[a-zA-Z0-9-]{1,48}$")
    place: Literal["home", "room", "sky", "away"]
    x: float | None = Field(None, ge=0, le=1)
    y: float | None = Field(None, ge=0, le=1)
    invite: bool = False


# One API worker. Each tab replaces its last point, never persist a trajectory.
class Presence:
    def __init__(self):
        self.lock = Lock()
        self.tabs = {}
        self.burst = 0

    def visit(self, db, u, device, v, t):
        with self.lock:
            key = (device, v.tab)
            active = {
                r[0]
                for r in db.execute("SELECT id FROM sessions WHERE expires>?", (t,))
            }
            for k, row in list(self.tabs.items()):
                if (
                    row["at"] <= t - 10
                    or k[0] not in active
                    or k == key
                    and v.place == "away"
                ):
                    del self.tabs[k]
            old = self.tabs.get(key, {})
            point = (
                (v.x, v.y)
                if v.place == "sky" and v.x is not None and v.y is not None
                else None
            )
            invited = v.place == "sky" and old.get("invited", False)
            if v.invite and not invited and v.place == "sky":
                push.enqueue(db, u, "sky", t, v.tab)
                invited = True
            if v.place != "away":
                self.tabs[key] = {
                    "uid": u,
                    "place": v.place,
                    "at": t,
                    "point": point,
                    "invited": invited,
                }
            for row in db.execute(
                "SELECT id,item FROM alerts WHERE kind='sky'"
            ).fetchall():
                if not any(
                    k[1] == row["item"] and a["invited"] for k, a in self.tabs.items()
                ):
                    db.execute("DELETE FROM alerts WHERE id=?", (row["id"],))
            others = [a for a in self.tabs.values() if a["uid"] != u]
            peer = next(
                (a["point"] for a in others if a["point"] and a["at"] > t - 2), None
            )
            touching = bool(
                point and peer and hypot(point[0] - peer[0], point[1] - peer[1]) < 0.067
            )
            if touching and not old.get("touching"):
                self.burst = t
            if key in self.tabs:
                self.tabs[key]["touching"] = touching
            return {
                "online": bool(others),
                "room": any(a["place"] == "room" for a in others),
                "sky": any(a["place"] == "sky" for a in others),
                "invited": any(a["invited"] for a in others),
                "peer": peer if v.place == "sky" else None,
                "burst": self.burst if t - self.burst < 2 else 0,
                "pulse": db.execute(
                    "SELECT count(*) FROM pulses WHERE uid!=? AND seen=0", (u,)
                ).fetchone()[0],
            }


class Ritual(BaseModel):
    action: Literal[
        "heart",
        "read",
        "miss",
        "sleep",
        "wake",
        "review",
        "盖被子",
        "摸摸头",
        "晚安吻",
        "关灯",
        "喂食",
        "抚摸",
        "陪玩",
        "换装",
        "领养",
        "plant",
        "water",
        "reveal",
        "alarm",
    ]
    value: int = Field(0, ge=0, le=2147483647)
    day: str | None = Field(None, max_length=10)
    clock: str = Field("09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")


class Decor(BaseModel):
    slot: Literal["sofa", "lamp", "rug", "shelf", "table"]
    style: int = Field(ge=0, le=3)
    x: float = Field(0.5, ge=0, le=1)


def rps_rows(db, u):
    """Peer choice is masked until both sides of a round have played."""
    rows = [dict(r) for r in db.execute(
        "SELECT id,uid,choice,at,round FROM rps ORDER BY id DESC LIMIT 40")]
    by_round = {}
    for r in rows:
        by_round.setdefault(r["round"], set()).add(r["uid"])
    for r in rows:
        if r["uid"] != u and len(by_round[r["round"]]) < 2:
            r["choice"] = None
    return rows


def snapshot(db, u, dt):
    def rows(sql, *args):
        return [dict(r) for r in db.execute(sql, args)]

    stamp = int(dt.timestamp())
    push.expire_capsules(db, stamp)
    day = dt.date().isoformat()
    house = rows("SELECT * FROM cottage")[0]
    nights = rows(
        "SELECT * FROM nights WHERE wake>? OR (uid=? AND reviewed=0) ORDER BY id DESC",
        stamp,
        u,
    )
    for n in nights:
        n["actions"] = rows("SELECT action,at FROM comforts WHERE night=?", n["id"])
        if n["uid"] == u:
            args = (u, n["start"], min(stamp + 1, n["wake"]))
            n["hearts"] = db.execute(
                "SELECT count(*) FROM pulses WHERE uid!=? AND at>=? AND at<?", args
            ).fetchone()[0]
            n["letters"] = db.execute(
                "SELECT count(*) FROM letters WHERE uid!=? AND due>=? AND due<?", args
            ).fetchone()[0]
    return dict(
        **house,
        alarm=rows("SELECT wake FROM bedtime WHERE uid=?", u)[0]["wake"],
        nights=nights,
        wishes=rows(
            "SELECT * FROM wishes WHERE day<? OR uid=? OR ? >= ? ORDER BY day DESC",
            day,
            u,
            dt.strftime("%H:%M"),
            house["reveal"],
        ),
        revealed=dt.strftime("%H:%M") >= house["reveal"],
        decorations=rows("SELECT * FROM decorations"),
        care=rows("SELECT * FROM care ORDER BY id DESC LIMIT 80"),
        flowers=rows("SELECT * FROM flowers ORDER BY id DESC"),
        capsules=rows(
            "SELECT id,uid,at,due,opened,CASE WHEN due<=? THEN body ELSE '' END AS body FROM capsules ORDER BY due",
            stamp,
        ),
        rps=rps_rows(db, u),
        **keepsakes_page(rows, u, stamp),
    )


def keepsakes_page(rows, u, stamp):
    """First snapshot page plus its completeness/boundary meta.

    Fetching one extra row distinguishes a complete snapshot from a
    full window; floor/cursor name the oldest record in the window
    so the client can page older records and tell deletions inside
    the window apart from loaded history below it.
    """
    items = rows(
        "SELECT id,uid,kind,spot,body,at,due,seen,mime,transcript FROM keepsakes WHERE uid=? OR due<=? ORDER BY id DESC LIMIT 301",
        u,
        stamp,
    )
    complete = len(items) <= 300
    items = items[:300]
    oldest = items[-1]["id"] if items else None
    return {
        "keepsakes": items,
        "keepsakes_page": {
            "complete": complete,
            "floor": f"{oldest:012d}" if oldest is not None else None,
            "cursor": None if complete else str(oldest),
        },
    }


def register(app, auth, now, zone, clean_photo):
    presence = Presence()

    @app.post("/api/visit")
    def visit(request: Request, v: Visit, user=auth):
        return presence.visit(*user, request.state.device, v, now())

    @app.put("/api/decor")
    def decorate(d: Decor, user=auth):
        user[0].execute(
            "REPLACE INTO decorations VALUES(?,?,?)", (d.slot, d.style, d.x)
        )

    @app.post("/api/ritual")
    def ritual(r: Ritual, user=auth):
        db, u = user
        t = now()
        dt = datetime.fromtimestamp(t, zone)
        day = dt.date().isoformat()
        a = r.action
        if a == "heart":
            db.execute("INSERT INTO pulses(uid,at) VALUES(?,?)", (u, t))
            if not db.execute(
                "SELECT 1 FROM alerts WHERE uid=? AND kind='heart' AND at>?",
                (3 - u, t - 30),
            ).fetchone():
                push.enqueue(db, u, "heart", t)
        elif a == "read":
            db.execute("UPDATE pulses SET seen=1 WHERE uid!=? AND seen=0", (u,))
            db.execute("DELETE FROM alerts WHERE uid=? AND kind='heart'", (u,))
        elif a == "miss":
            db.execute(
                "INSERT INTO wishes VALUES(?,?,1) ON CONFLICT(day,uid) DO UPDATE SET total=total+1",
                (day, u),
            )
        elif a == "reveal":
            require(r.clock >= "18:00", "请选择晚间时间")
            require(
                dt.strftime("%H:%M")
                < db.execute("SELECT reveal FROM cottage").fetchone()[0]
                or r.clock <= dt.strftime("%H:%M"),
                "今天已揭晓",
            )
            db.execute("UPDATE cottage SET reveal=?", (r.clock,))
        elif a == "alarm":
            db.execute("UPDATE bedtime SET wake=? WHERE uid=?", (r.clock, u))
        elif a == "sleep":
            require(
                not db.execute(
                    "SELECT 1 FROM nights WHERE uid=? AND wake>?", (u, t)
                ).fetchone(),
                "已经睡下啦",
                409,
            )
            clock = db.execute("SELECT wake FROM bedtime WHERE uid=?", (u,)).fetchone()[
                0
            ]
            wake = datetime.fromisoformat(day + "T" + clock).replace(tzinfo=zone)
            if wake <= dt:
                wake += timedelta(days=1)
            db.execute(
                "INSERT INTO nights(uid,start,wake) VALUES(?,?,?)",
                (u, t, int(wake.timestamp())),
            )
        elif a == "wake":
            db.execute("UPDATE nights SET wake=? WHERE uid=? AND wake>?", (t, u, t))
        elif a == "review":
            db.execute(
                "UPDATE nights SET reviewed=1 WHERE uid=? AND wake<=? AND id=?",
                (u, t, r.value),
            )
        elif a in ("盖被子", "摸摸头", "晚安吻", "关灯"):
            night = db.execute(
                "SELECT id FROM nights WHERE uid!=? AND wake>?", (u, t)
            ).fetchone()
            require(night, "对方还没睡下")
            db.execute("INSERT OR IGNORE INTO comforts VALUES(?,?,?)", (night[0], a, t))
        elif a == "plant":
            require(r.value <= 3)
            if r.day is not None:
                require(
                    db.execute(
                        "SELECT 1 FROM diaries WHERE day=?", (r.day,)
                    ).fetchone(),
                    "请选择已有日记",
                )
            require(
                db.execute(
                    "INSERT OR IGNORE INTO flowers(uid,type,day,at) VALUES(?,?,?,?)",
                    (u, r.value, r.day, t),
                ).rowcount,
                "这天已经开花了",
                409,
            )
        elif a == "water":
            require(
                db.execute(
                    "UPDATE flowers SET watered=?,water=water+1 WHERE id=? AND watered IS NOT ?",
                    (day, r.value, day),
                ).rowcount,
                "今天已浇水",
            )
        else:
            born = db.execute("SELECT born FROM cottage").fetchone()[0]
            if a == "领养":
                require(not born, "小猫已经回家了", 409)
                db.execute("UPDATE cottage SET born=?", (t,))
            else:
                require(born, "先领养小猫吧")
            if a == "换装":
                require(r.value <= 3)
                db.execute("UPDATE cottage SET outfit=?", (r.value,))
            db.execute("INSERT INTO care(uid,action,at) VALUES(?,?,?)", (u, a, t))


    @app.post("/api/capsule")
    def capsule(data: dict, user=auth):
        db, u = user
        body = str(data.get("body", "")).strip()[:2000]
        due = int(data.get("due", 0))
        require(body and due > now(), "写点什么，并选未来的日期")
        rid = idempotent.request_id(data.get("request_id"))
        old = idempotent.existing(db, "capsules", u, rid)
        if old:
            require(old["body"] == body and old["due"] == due,
                    "这份胶囊已保存，内容不同请重新填写", 409)
            return {"id": old["id"], "duplicate": True}
        cur = db.execute(
            "INSERT INTO capsules(uid,body,at,due,client_id) VALUES(?,?,?,?,?)",
            (u, body, now(), due, rid),
        )
        push.enqueue_throttled(db, u, "capsule", now(), "c" + str(cur.lastrowid))
        return {"id": cur.lastrowid, "duplicate": False}

    @app.post("/api/rps")
    def rps(data: dict, user=auth):
        db, u = user
        choice = int(data.get("choice", -1))
        require(choice in (0, 1, 2), "出拳无效")
        rid = idempotent.request_id(data.get("request_id"))
        old = idempotent.existing(db, "rps", u, rid)
        if old:
            require(old["choice"] == choice, "这一拳已记录", 409)
            return {"id": old["id"], "round": old["round"], "duplicate": True}
        latest = db.execute(
            "SELECT round FROM rps ORDER BY round DESC, id DESC LIMIT 1"
        ).fetchone()
        rnd = latest[0] if latest and latest[0] else 0
        players = {r[0]: r for r in db.execute(
            "SELECT uid,id,choice FROM rps WHERE round=?", (rnd,))} if rnd else {}
        if len(players) >= 2 or not players:
            rnd += 1
        elif u in players:  # repeat submission cannot break the open round
            mine = players[u]
            return {"id": mine["id"], "round": rnd, "duplicate": True}
        cur = db.execute(
            "INSERT INTO rps(uid,choice,at,client_id,round) VALUES(?,?,?,?,?)",
            (u, choice, now(), rid, rnd),
        )
        push.enqueue_throttled(db, u, "rps", now(), "r" + str(cur.lastrowid))
        return {"id": cur.lastrowid, "round": rnd, "duplicate": False}

    @app.post("/api/wish-list")
    def wish_add(data: dict, user=auth):
        db, u = user
        body = str(data.get("body", "")).strip()[:200]
        require(body, "写下想一起做的事")
        rid = idempotent.request_id(data.get("request_id"))
        old = idempotent.existing(db, "wish_list", u, rid)
        if old:
            require(old["body"] == body, "这个愿望已保存", 409)
            return {"id": old["id"], "duplicate": True}
        cur = db.execute(
            "INSERT INTO wish_list(uid,body,done,at,client_id) VALUES(?,?,0,?,?)",
            (u, body, now(), rid),
        )
        return {"id": cur.lastrowid, "duplicate": False}

    @app.put("/api/wish-list/{key}")
    def wish_toggle(key: int, data: dict, user=auth):
        db, u = user
        done = 1 if data.get("done") else 0
        require(
            db.execute(
                "UPDATE wish_list SET done=? WHERE id=?", (done, key)
            ).rowcount,
            "愿望不存在",
            404,
        )

    @app.delete("/api/wish-list/{key}")
    def wish_delete(key: int, user=auth):
        db, u = user
        require(
            db.execute("DELETE FROM wish_list WHERE id=?", (key,)).rowcount,
            "愿望不存在",
            404,
        )


    def chat_meta(db, u):
        row = db.execute("SELECT last_read FROM chat_reads WHERE uid=?", (u,)).fetchone()
        read = row[0] if row else 0
        unread = db.execute(
            "SELECT count(*) FROM chat_messages WHERE uid!=? AND id>?", (u, read)
        ).fetchone()[0]
        return read, unread

    @app.get("/api/chat")
    def chat_list(after: int = 0, before: int = 0, limit: int = 50,
                  day: str = "", user=auth):
        db, u = user
        limit = max(1, min(limit, 100))
        bounds = None
        if day:
            try:
                d = datetime.strptime(day, "%Y-%m-%d")
                require(d.strftime("%Y-%m-%d") == day, "日期格式无效")
            except ValueError:
                require(False, "日期格式无效")
            start = int(datetime(d.year, d.month, d.day, tzinfo=zone).timestamp())
            bounds = (start, start + 86400)
        if bounds:
            start, end = bounds
            if before:
                rows = db.execute(
                    "SELECT id,uid,kind,body,created FROM chat_messages "
                    "WHERE id<? AND created>=? AND created<? ORDER BY id DESC LIMIT ?",
                    (before, start, end, limit + 1),
                ).fetchall()[::-1]
                has_more = len(rows) > limit
                rows = rows[-limit:] if has_more else rows
                day_more = False
            elif after:
                rows = db.execute(
                    "SELECT id,uid,kind,body,created FROM chat_messages "
                    "WHERE id>? AND created>=? AND created<? ORDER BY id LIMIT ?",
                    (after, start, end, limit + 1),
                ).fetchall()
                day_more = len(rows) > limit
                rows = rows[:limit]
                has_more = False
            else:  # start of the requested day, ascending
                rows = db.execute(
                    "SELECT id,uid,kind,body,created FROM chat_messages "
                    "WHERE created>=? AND created<? ORDER BY id LIMIT ?",
                    (start, end, limit + 1),
                ).fetchall()
                day_more = len(rows) > limit
                rows = rows[:limit]
                # has_more = earlier history exists, so upward scroll can continue
                if rows:
                    has_more = bool(db.execute(
                        "SELECT 1 FROM chat_messages WHERE id<? LIMIT 1",
                        (rows[0]["id"],),
                    ).fetchone())
                else:
                    has_more = bool(db.execute(
                        "SELECT 1 FROM chat_messages WHERE created<? LIMIT 1",
                        (start,),
                    ).fetchone())
        elif before:
            rows = db.execute(
                "SELECT id,uid,kind,body,created FROM chat_messages WHERE id<? ORDER BY id DESC LIMIT ?",
                (before, limit + 1),
            ).fetchall()[::-1]
            has_more = len(rows) > limit
            rows = rows[-limit:] if has_more else rows
            day_more = False
        elif after:
            rows = db.execute(
                "SELECT id,uid,kind,body,created FROM chat_messages WHERE id>? ORDER BY id LIMIT ?",
                (after, limit),
            ).fetchall()
            has_more = False
            day_more = False
        else:  # first screen: latest page, not the oldest 200
            rows = db.execute(
                "SELECT id,uid,kind,body,created FROM chat_messages ORDER BY id DESC LIMIT ?",
                (limit + 1,),
            ).fetchall()[::-1]
            has_more = len(rows) > limit
            rows = rows[-limit:] if has_more else rows
            day_more = False
        read, unread = chat_meta(db, u)
        return {"messages": [dict(r) for r in rows], "read": read,
                "unread": unread, "has_more": has_more, "day_more": day_more}

    @app.get("/api/chat/days")
    def chat_days(user=auth):
        db, _ = user
        off = int(zone.utcoffset(None).total_seconds())
        tz_mod = f"{'+' if off >= 0 else '-'}{abs(off)//3600:02d}:{abs(off)%3600//60:02d}"
        rows = db.execute(
            "SELECT date(created, 'unixepoch', ?) AS day, count(*) AS count "
            "FROM chat_messages GROUP BY day ORDER BY day DESC LIMIT 2000",
            (tz_mod,),
        ).fetchall()
        return {"days": [dict(r) for r in rows]}

    @app.get("/api/chat/images")
    def chat_images(before: int = 0, before_id: int = 0, limit: int = 90, user=auth):
        db, _ = user
        limit = max(1, min(limit, 200))
        if before:
            rows = db.execute(
                "SELECT id,uid,kind,body,created FROM chat_messages "
                "WHERE kind='image' AND (created<? OR (created=? AND id<?)) "
                "ORDER BY created DESC, id DESC LIMIT ?",
                (before, before, before_id, limit + 1),
            ).fetchall()
        else:
            rows = db.execute(
                "SELECT id,uid,kind,body,created FROM chat_messages "
                "WHERE kind='image' ORDER BY created DESC, id DESC LIMIT ?",
                (limit + 1,),
            ).fetchall()
        has_more = len(rows) > limit
        return {"messages": [dict(r) for r in rows[:limit]], "has_more": has_more}

    @app.put("/api/chat/read")
    def chat_read(data: dict, user=auth):
        db, u = user
        try:
            wanted = int(data.get("last_read", 0))
        except (TypeError, ValueError):
            raise HTTPException(400, "已读位置无效")
        # Never mark beyond messages that exist; monotonic per identity.
        top = db.execute("SELECT coalesce(max(id),0) FROM chat_messages").fetchone()[0]
        wanted = max(0, min(wanted, top))
        db.execute(
            "INSERT INTO chat_reads(uid,last_read) VALUES(?,?) "
            "ON CONFLICT(uid) DO UPDATE SET last_read=max(last_read,excluded.last_read)",
            (u, wanted),
        )
        read, unread = chat_meta(db, u)
        return {"read": read, "unread": unread}

    AUDIO_SIG = {
        "audio/webm": lambda b: b.startswith(b"\x1aE\xdf\xa3"),
        "audio/mp4": lambda b: b[4:8] == b"ftyp",
        "audio/x-m4a": lambda b: b[4:8] == b"ftyp",
        "audio/ogg": lambda b: b.startswith(b"OggS"),
        "audio/mpeg": lambda b: b.startswith(b"ID3") or b[:2] in (b"\xff\xfb", b"\xff\xf3"),
        "audio/wav": lambda b: b.startswith(b"RIFF"),
        "audio/x-wav": lambda b: b.startswith(b"RIFF"),
    }

    @app.post("/api/chat")
    def chat_send(kind: str = Form("text"), body: str = Form("", max_length=2000),
                  request_id: str = Form(""),
                  file: UploadFile | None = None, user=auth):
        db, u = user
        require(kind in ("text", "image", "voice", "sticker"), "消息类型不支持")
        rid = idempotent.request_id(request_id)
        old = idempotent.existing(db, "chat_messages", u, rid)
        if old:
            return {"id": old["id"], "uid": u, "kind": old["kind"],
                    "body": old["body"], "created": old["created"], "duplicate": True}
        t = now(); mime = media = None
        body = body.strip()
        if kind == "sticker":
            require(not file and body.replace("-", "").isalnum() and len(body) <= 40,
                    "贴纸无效")
        elif file:
            mime = (file.content_type or "").split(";")[0].strip().lower()
            if kind == "voice" or mime.startswith("audio/"):
                require(mime in AUDIO_SIG, "录音格式不支持")
                require(0 < (file.size or 0) <= 5 * 1024**2, "录音需在 5 MB 以内")
                media = file.file.read()
                require(0 < len(media) <= 5 * 1024**2 and AUDIO_SIG[mime](media),
                        "录音格式不支持")
                kind = "voice"; body = ""
            else:
                require(kind == "image" and mime.startswith("image/"), "图片格式不支持")
                media = clean_photo(file); mime = "image/jpeg"; body = ""
        require(body or media, "消息不能为空")
        cur = db.execute(
            "INSERT INTO chat_messages(uid,kind,body,created,mime,media,client_id) VALUES(?,?,?,?,?,?,?)",
            (u, kind, body, t, mime, media, rid))
        push.enqueue(db, u, "chat", t)
        return {"id": cur.lastrowid, "uid": u, "kind": kind, "body": body,
                "created": t, "duplicate": False}

    @app.get("/api/chat/{key}/media")
    def chat_media(key: int, user=auth):
        db, u = user
        row = db.execute("SELECT mime,media FROM chat_messages WHERE id=?", (key,)).fetchone()
        require(row and row["media"], "暂不可用", 404)
        return Response(row["media"], media_type=row["mime"])

    @app.post("/api/keepsakes")
    def save(
        kind: Literal["voice", "gift"] = Form(),
        spot: Literal["沙发", "窗台", "书桌"] = Form("沙发"),
        body: str = Form("", max_length=600),
        due: int = Form(0, ge=0, le=4102444800),
        request_id: str = Form(""),
        file: UploadFile | None = None,
        user=auth,
    ):
        db, u = user
        t = now()
        mime = media = None
        if file:
            mime = (file.content_type or "").split(";")[0]
            if mime.startswith("audio/"):
                require(0 < (file.size or 0) <= 5 * 1024**2, "录音大小需在 5 MB 以内")
                media = file.file.read()
                require(mime in AUDIO_SIG and AUDIO_SIG[mime](media),
                        "录音格式不支持")
            else:
                media = clean_photo(file)
                mime = "image/jpeg"
        if kind == "voice":
            require(mime and mime.startswith("audio/") and not due, "请先录音")
        require(body.strip() or media, "请放入礼物")
        rid = idempotent.request_id(request_id)
        old = idempotent.existing(db, "keepsakes", u, rid)
        if old:
            # Same id is only a duplicate when the whole snapshot
            # matches, attachment bytes included. Different content
            # under a reused id is a conflict: store nothing, notify
            # nobody, and let the client keep its draft for resubmit.
            same_due = (
                old["due"] == due
                or (due <= old["at"] and old["due"] == old["at"])
            )
            require(
                old["kind"] == kind
                and old["spot"] == spot
                and old["body"] == body.strip()
                and same_due
                and old["mime"] == mime
                and old["media"] == media,
                "这份内容已保存，内容不同请重新提交",
                409,
            )
            return {"id": old["id"], "duplicate": True}
        cur = db.execute(
            "INSERT INTO keepsakes(uid,kind,spot,body,at,due,mime,media,client_id) VALUES(?,?,?,?,?,?,?,?,?)",
            (u, kind, spot, body.strip(), t, max(t, due), mime, media, rid),
        )
        # Notify only after the new record is confirmed inserted;
        # duplicates and conflicts above never reach the push queue.
        if kind == "voice":
            push.enqueue(db, u, "voice", t)
        return {"id": cur.lastrowid, "duplicate": False}

    @app.get("/api/keepsakes/{key}")
    def attachment(key: int, user=auth):
        db, u = user
        row = db.execute(
            "SELECT mime,media FROM keepsakes WHERE id=? AND (uid=? OR due<=?)",
            (key, u, now()),
        ).fetchone()
        require(row and row["media"], "暂不可用", 404)
        return Response(row["media"], media_type=row["mime"])


    @app.post("/api/keepsakes/{key}/transcribe")
    def transcribe(key: int, user=auth):
        db, u = user
        row = db.execute(
            "SELECT mime,media,transcript FROM keepsakes WHERE id=? AND (uid=? OR due<=?)",
            (key, u, now()),
        ).fetchone()
        require(row and row["media"] and (row["mime"] or "").startswith("audio/"), "暂不可用", 404)
        if row["transcript"]:
            return {"transcript": row["transcript"]}
        media = row["media"]
        db.commit()  # never hold the SQLite write transaction during inference
        import io

        global _whisper
        # Serialize transcription: one at a time, avoids OOM on the 2 GiB box.
        with _transcribe_lock:
            cached = db.execute(
                "SELECT transcript FROM keepsakes WHERE id=?", (key,)
            ).fetchone()
            if cached and cached["transcript"]:
                return {"transcript": cached["transcript"]}
            model = _whisper
            if model is None:
                with _whisper_lock:
                    if _whisper is None:
                        try:
                            from faster_whisper import WhisperModel
                        except Exception:
                            raise HTTPException(503, "转写暂不可用，请稍后再试")

                        _whisper = WhisperModel("small", device="cpu", compute_type="int8", download_root="/data/whisper", local_files_only=True)
                    model = _whisper
            segments, _ = model.transcribe(
                io.BytesIO(media), language="zh", vad_filter=True, initial_prompt="以下是简体中文的普通话录音。"
            )
            text = "".join(s.text for s in segments).strip()
            try:
                from zhconv import convert

                text = convert(text, "zh-cn")
            except Exception:
                pass
            require(text, "没听清，再录一次试试")
            db.execute("UPDATE keepsakes SET transcript=? WHERE id=?", (text, key))
            return {"transcript": text}

    @app.put("/api/keepsakes/{key}")
    def seen(key: int, user=auth):
        db, u = user
        require(
            db.execute(
                "UPDATE keepsakes SET seen=1 WHERE id=? AND uid!=? AND due<=?",
                (key, u, now()),
            ).rowcount,
            "暂不可用",
            404,
        )

    @app.delete("/api/keepsakes/{key}")
    def delete(key: int, user=auth):
        db, u = user
        require(
            db.execute("DELETE FROM keepsakes WHERE id=? AND uid=?", (key, u)).rowcount,
            "只可删除自己的内容",
            403,
        )
        db.execute(
            "INSERT OR REPLACE INTO deletions VALUES('keepsakes',?,?)",
            (str(key), now()),
        )
        db.execute("DELETE FROM favorites WHERE item=?", ("v" + str(key),))
