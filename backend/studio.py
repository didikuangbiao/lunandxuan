"""Shared room and turn-based drawing. Writes run in the session transaction."""

import io
import json
import re
from datetime import datetime, timedelta
from typing import Annotated, Literal

import push
from fastapi import HTTPException, Response
from PIL import Image, ImageDraw
from pydantic import BaseModel, Field, model_validator


class Weather(BaseModel):
    mode: Literal["auto", "autumn", "night", "rain", "snow"]


class Frame(BaseModel):
    item: str | None = Field(max_length=80)
    version: int


class Start(BaseModel):
    title: str = Field(min_length=1, max_length=32)
    blind: bool


Coord = Annotated[int, Field(strict=True, ge=0, lt=900)]


class Stroke(BaseModel):
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    width: int = Field(ge=2, le=60)
    points: list[tuple[Coord, Coord]] = Field(min_length=1, max_length=4000)


class Move(BaseModel):
    rounds: int
    action: Literal["pass", "finish", "accept", "continue"]
    lines: list[Stroke] = Field(default_factory=list, max_length=500)

    @model_validator(mode="after")
    def validate_size(self):
        if sum(len(line.points) for line in self.lines) > 24000:
            raise ValueError("too many points")
        return self


def snapshot(db, local):
    mode, expires = db.execute("SELECT mode,expires FROM room").fetchone()
    if expires <= local.timestamp():
        mode = "auto"
    scene = ("autumn" if 6 <= local.hour < 18 else "night") if mode == "auto" else mode
    return {
        "mode": mode,
        "scene": scene,
        "frames": [
            dict(row) for row in db.execute("SELECT * FROM frames ORDER BY slot")
        ],
        "drawings": [
            dict(row)
            for row in db.execute(
                "SELECT * FROM drawings ORDER BY finished IS NOT NULL, finished DESC,id DESC"
            )
        ],
    }


def get(db, key):
    row = db.execute("SELECT * FROM drawings WHERE id=?", (key,)).fetchone()
    if not row:
        raise HTTPException(404, "没有这幅画")
    return row


def render(db, work, rounds):
    blind = work["blind"]
    height = 300 if blind else 900
    picture = Image.new("RGB", (900, 900), "#fff9eb")
    for index, lines in db.execute(
        "SELECT round,lines FROM strokes WHERE drawing=? AND round<=? ORDER BY round",
        (work["id"], rounds),
    ):
        layer = Image.new("RGB", (900, height), "#fff9eb") if blind else picture
        pen = ImageDraw.Draw(layer)
        for line in json.loads(lines):
            pts = [tuple(p) for p in line["points"]]
            width = line["width"]
            pen.line(pts, line["color"], width, joint="curve")
            for x, y in [pts[0], pts[-1]]:
                r = width // 2
                pen.ellipse((x - r, y - r, x + r, y + r), line["color"])
        if blind:
            picture.paste(layer, (0, (index - 1) * height))
    return picture


def valid_item(db, item):
    if not item:
        return False
    if item.startswith("art:") and re.fullmatch(r"[0-9]{1,16}", item[4:]):
        return get(db, int(item[4:]))["status"] == "done"
    if item.startswith("photo:"):
        return db.execute("SELECT 1 FROM diaries WHERE photo=?", (item[6:],)).fetchone()
    if item.startswith("day:"):
        return db.execute("SELECT 1 FROM diaries WHERE day=?", (item[4:],)).fetchone()
    return False


def register(app, auth, now, zone):
    @app.put("/api/room/weather")
    def weather(data: Weather, user=auth):
        local = datetime.fromtimestamp(now(), zone)
        expires = (local + timedelta(days=1)).replace(hour=6, minute=0, second=0)
        user[0].execute(
            "UPDATE room SET mode=?,expires=?", (data.mode, int(expires.timestamp()))
        )

    @app.put("/api/room/frames/{slot}")
    def frame(slot: int, data: Frame, user=auth):
        db, _ = user
        if data.item is not None and not valid_item(db, data.item):
            raise HTTPException(400, "请重新选择已保存的作品")
        if not db.execute(
            "UPDATE frames SET item=?,version=version+1 WHERE slot=? AND version=?",
            (data.item, slot, data.version),
        ).rowcount:
            raise HTTPException(409, "对方刚换了相框，请确认后再替换")

    @app.post("/api/drawings")
    def start(data: Start, user=auth):
        db, u = user
        if not data.title.strip():
            raise HTTPException(400, "给画取个名字吧")
        return db.execute(
            "INSERT INTO drawings(title,blind,turn,created) VALUES(?,?,?,?)",
            (data.title.strip(), data.blind, u, now()),
        ).lastrowid

    @app.get("/api/drawings/{key}/picture")
    def picture(key: int, step: int | None = None, thumb: bool = False, user=auth):
        db, u = user
        work = get(db, key)
        hidden = work["blind"] and work["status"] != "done"
        rounds = work["rounds"]
        if hidden and (work["turn"] != u or rounds == 0 or step is not None or thumb):
            raise HTTPException(403, "盲盒还没揭晓")
        if step is not None and (work["status"] != "done" or not 1 <= step <= rounds):
            raise HTTPException(403, "暂不可回放")
        image = render(db, work, step or rounds)
        if hidden:
            bottom = rounds * 300
            image = image.crop((0, bottom - 20, 900, bottom))
        if thumb:
            image.thumbnail((320, 320))
        out = io.BytesIO()
        image.save(out, "PNG")
        return Response(out.getvalue(), media_type="image/png")

    @app.put("/api/drawings/{key}")
    def play(key: int, data: Move, user=auth):
        db, u = user
        work = get(db, key)
        rounds = work["rounds"]
        status = work["status"]
        blind = work["blind"]
        if status == "done" or rounds != data.rounds:
            raise HTTPException(409, "画作已更新，请刷新")
        if u != work["turn"]:
            raise HTTPException(403, "还没轮到你")
        if status == "confirm":
            if data.action not in ("accept", "continue") or data.lines:
                raise HTTPException(409, "请先确认是否完成")
            status = "done" if data.action == "accept" else "open"
            turn = u
        else:
            if data.action not in ("finish", "pass") or (
                blind and data.action != "pass"
            ):
                raise HTTPException(400, "操作无效")
            if not data.lines and not (rounds >= 2 and data.action == "finish"):
                raise HTTPException(400, "请先画几笔")
            if blind and any(y >= 300 for line in data.lines for _, y in line.points):
                raise HTTPException(400, "超出画布")
            if data.lines:
                rounds += 1
                db.execute(
                    "INSERT INTO strokes VALUES(?,?,?,?,?)",
                    (
                        key,
                        rounds,
                        u,
                        json.dumps([s.model_dump() for s in data.lines]),
                        now(),
                    ),
                )
            if data.action == "finish":
                if rounds < 2:
                    raise HTTPException(400, "等两个人都画过再完成吧")
                status = "confirm"
            if blind and rounds == 3:
                status = "done"
            turn = 3 - u
        db.execute(
            "UPDATE drawings SET rounds=?,status=?,turn=?,finished=? WHERE id=?",
            (rounds, status, turn, now() if status == "done" else None, key),
        )
        if status == "done":
            push.enqueue(db, u, "art", now())
        elif turn != u:
            push.enqueue(db, u, "drawing", now())
