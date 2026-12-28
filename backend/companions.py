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


def snapshot(db, u, dt):
    def rows(sql, *args):
        return [dict(r) for r in db.execute(sql, args)]

    stamp = int(dt.timestamp())
    for cap in db.execute(
        "SELECT id,uid FROM capsules WHERE due<=? AND opened=0", (stamp,)
    ).fetchall():
        if db.execute(
            "UPDATE capsules SET opened=1 WHERE id=? AND opened=0", (cap["id"],)
        ).rowcount:
            push.notify(db, 3 - cap["uid"], "capsule", stamp, "c" + str(cap["id"]))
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
        rps=rows("SELECT * FROM rps ORDER BY id DESC LIMIT 40"),
        keepsakes=rows(
            "SELECT id,uid,kind,spot,body,at,due,seen,mime,transcript FROM keepsakes WHERE uid=? OR due<=? ORDER BY id DESC LIMIT 300",
            u,
            stamp,
        ),
    )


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
            return {"id": old["id"], "duplicate": True}
        cur = db.execute(
            "INSERT INTO rps(uid,choice,at,client_id) VALUES(?,?,?,?)",
            (u, choice, now(), rid),
        )
        push.enqueue_throttled(db, u, "rps", now(), "r" + str(cur.lastrowid))
        return {"id": cur.lastrowid, "duplicate": False}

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


    @app.get("/api/chat")
    def chat_list(after: int = 0, user=auth):
        db, u = user
        rows = db.execute(
            "SELECT id,uid,kind,body,created FROM chat_messages WHERE id>? ORDER BY id LIMIT 200",
            (after,),
        ).fetchall()
        return [dict(r) for r in rows]

    @app.post("/api/chat")
    def chat_send(kind: str = Form("text"), body: str = Form("", max_length=2000),
                  file: UploadFile | None = None, user=auth):
        db, u = user
        require(kind in ("text", "image", "voice", "sticker"), "消息类型不支持")
        t = now(); mime = media = None
        if file:
            mime = (file.content_type or "").split(";")[0]
            if mime.startswith("audio/"):
                require(0 < (file.size or 0) <= 5 * 1024**2, "录音需在 5 MB 以内")
                media = file.file.read(); kind = "voice"
            else:
                media = clean_photo(file); mime = "image/jpeg"; kind = "image"
        require(body.strip() or media, "消息不能为空")
        cur = db.execute(
            "INSERT INTO chat_messages(uid,kind,body,created,mime,media) VALUES(?,?,?,?,?,?)",
            (u, kind, body.strip(), t, mime, media))
        push.enqueue(db, u, "chat", t)
        db.commit()
        return {"id": cur.lastrowid, "uid": u, "kind": kind, "body": body.strip(), "created": t}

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
                require(
                    (mime == "audio/webm" and media.startswith(b"\x1aE\xdf\xa3"))
                    or (mime == "audio/mp4" and media[4:8] == b"ftyp")
                    or (mime == "audio/ogg" and media.startswith(b"OggS")),
                    "录音格式不支持",
                )
            else:
                media = clean_photo(file)
                mime = "image/jpeg"
        if kind == "voice":
            require(mime and mime.startswith("audio/") and not due, "请先录音")
            push.enqueue(db, u, "voice", t)
        require(body.strip() or media, "请放入礼物")
        rid = idempotent.request_id(request_id)
        old = idempotent.existing(db, "keepsakes", u, rid)
        if old:
            return {"id": old["id"], "duplicate": True}
        cur = db.execute(
            "INSERT INTO keepsakes(uid,kind,spot,body,at,due,mime,media,client_id) VALUES(?,?,?,?,?,?,?,?,?)",
            (u, kind, spot, body.strip(), t, max(t, due), mime, media, rid),
        )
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
                        from faster_whisper import WhisperModel

                        _whisper = WhisperModel("small", device="cpu", compute_type="int8", download_root="/data/whisper", local_files_only=True)
                    model = _whisper
            segments, _ = model.transcribe(
                io.BytesIO(row["media"]), language="zh", vad_filter=True, initial_prompt="以下是简体中文的普通话录音。"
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
        db.execute("DELETE FROM favorites WHERE item=?", ("v" + str(key),))
