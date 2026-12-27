import io
import os
import sqlite3
import tempfile
import unittest
import zipfile
from pathlib import Path

tmp = tempfile.TemporaryDirectory()
os.environ["DATA_DIR"] = tmp.name
import main
import manage
from cryptography.exceptions import InvalidTag
from fastapi.testclient import TestClient
from PIL import Image


def client():
    return TestClient(main.app, base_url="https://testserver", headers={"X-Home": "1"})


class Home(unittest.TestCase):
    def setUp(self):
        main.dbfile = Path(tmp.name) / (self._testMethodName + ".sqlite")
        main.init()
        self.clock = 1780000000
        main.now = lambda: self.clock
        self.a, self.b = client(), client()
        for uid, c in enumerate([self.a, self.b], 1):
            token = {"token": main.invite(uid)}
            self.assertEqual(c.post("/api/login", json=token).status_code, 200)
            self.assertEqual(client().post("/api/login", json=token).status_code, 403)

    def state(self, c):
        return c.get("/api/state").json()

    def test_question(self):
        a, b = self.a, self.b
        a.post("/api/questions", json={"body": "hello", "blind": True})
        url = "/api/questions/1"
        a.put(url, json={"body": "secret"})
        self.assertNotIn("secret", b.get("/api/state").text)
        a.put(url, json={"body": "new"})
        self.clock += 86400
        b.put(url, json={"body": "two"})
        q = self.state(b)["questions"][0]
        self.assertEqual([x["body"] for x in q["answers"]], ["new", "two"])
        self.assertNotEqual(q["day"], self.state(b)["today"])
        self.assertEqual(a.put(url, json={"body": "three"}).status_code, 409)
        a.post("/api/questions", json={"body": "hello"})
        self.assertEqual(
            a.put("/api/questions/2", json={"body": "no"}).status_code, 403
        )
        self.assertEqual(b.put("/api/questions/2").status_code, 200)
        self.assertEqual(a.put("/api/favorites/q1?active=true").status_code, 200)
        self.assertEqual(self.state(b)["favorites"], [])

    def test_letters(self):
        a, b = self.a, self.b
        for i in range(2):
            a.post("/api/letters", json={"body": "secret", "due": self.clock + 60})
        self.assertEqual(a.delete("/api/letters/2").status_code, 200)
        self.assertEqual(self.state(b)["letters"], [])
        self.assertEqual(b.put("/api/letters/1").status_code, 400)
        self.clock += 60
        self.assertEqual(self.state(b)["letters"][0]["body"], "secret")
        self.assertEqual(a.delete("/api/letters/1").status_code, 409)

    def test_card(self):
        a, b = self.a, self.b
        a.post("/api/cards", json={"body": "hi"})
        self.assertEqual(b.post("/api/cards", json={"body": "hi"}).status_code, 409)
        url = "/api/events/1"
        b.put(url, json={"action": "wait"})
        self.clock += 599
        self.assertEqual(b.put(url, json={"action": "accept"}).status_code, 409)
        self.clock += 1
        self.assertEqual(b.put(url, json={"action": "accept"}).status_code, 200)
        self.assertEqual(self.state(a)["events"][0]["status"], "accept")

    def test_images_backup(self):
        a, b = self.a, self.b
        self.assertEqual(client().get("/api/state").status_code, 401)
        day = "/api/diaries/2024-02-29"
        buf = io.BytesIO()
        Image.new("RGB", (20, 20)).save(buf, "JPEG", exif=b"Exif\0\0location")
        self.assertEqual(
            a.put(day, files={"file": ("a.jpg", buf.getvalue())}).status_code, 200
        )
        self.assertEqual(a.put(day, files={"file": ("bad", b"bad")}).status_code, 400)
        path = "/api/photos/" + self.state(b)["diaries"][0]["photo"]
        self.assertEqual(client().get(path).status_code, 401)
        self.assertNotIn(b"location", b.get(path).content)
        self.assertEqual(b.get(path).status_code, 200)
        self.assertEqual(
            a.put("/api/diaries/2999-01-01", data={"body": "x"}).status_code, 400
        )
        out = Path(tmp.name) / "dump.enc"
        key = os.urandom(32)
        manage.backup(out, key)
        dest = out.with_suffix(".restored")
        with self.assertRaises(InvalidTag):
            manage.restore(out, os.urandom(32), dest)
        manage.restore(out, key, dest)
        with sqlite3.connect(dest) as db:
            self.assertEqual(
                db.execute("select image from diaries").fetchone()[0],
                b.get(path).content,
            )
            self.assertFalse(db.execute("select * from sessions").fetchone())
        manage.export(out.with_suffix(".zip"))
        with zipfile.ZipFile(out.with_suffix(".zip")) as z:
            self.assertIn("diaries.json", z.namelist())
        b.delete(day)
        self.assertTrue(self.state(a)["diaries"])
        a.delete(day)
        self.assertFalse(self.state(a)["diaries"])

    def test_invite_and_session_coexistence(self):
        a = self.a
        self.assertEqual(
            a.post("/api/login", json={"token": "invalid"}).status_code, 403
        )
        token = main.invite(1)
        self.clock += 86401
        self.assertEqual(
            client().post("/api/login", json={"token": token}).status_code, 403
        )
        other = client()
        self.assertEqual(
            other.post("/api/login", json={"token": main.invite(1)}).status_code, 200
        )
        self.assertEqual(a.get("/api/state").status_code, 200)
        self.assertEqual(other.post("/api/logout").status_code, 200)
        self.assertEqual(other.get("/api/state").status_code, 401)

    def test_weather_and_hugs(self):
        a, b = self.a, self.b
        a.put("/api/mood", json={"weather": 1})
        a.put("/api/mood", json={"weather": 6, "body": "月亮"})
        self.assertEqual([m["weather"] for m in self.state(b)["moods"]], [6])
        self.clock += 86400
        a.put("/api/mood", json={"weather": 2})
        self.assertEqual(len(self.state(b)["moods"]), 2)
        a.post("/api/hug")
        self.assertEqual(self.state(a)["events"], [])
        self.assertEqual(self.state(b)["events"][0]["status"], "hug")
        self.assertEqual(
            b.put("/api/events/1", json={"action": "seen"}).status_code, 200
        )
        self.assertEqual(self.state(b)["events"], [])
        self.assertIn("hug_seen", [x["kind"] for x in self.state(a)["alerts"]])
        b.put("/api/events/1", json={"action": "seen"})
        self.assertEqual(
            [x["kind"] for x in self.state(a)["alerts"]].count("hug_seen"), 1
        )

    def test_skip_cannot_reveal(self):
        a, b = self.a, self.b
        a.post("/api/questions", json={"body": "123", "blind": True})
        a.put("/api/questions/1", json={"body": "secret"})
        self.assertEqual(b.put("/api/questions/1").status_code, 200)
        self.assertNotIn("secret", b.get("/api/state").text)
        self.assertEqual(
            b.put("/api/questions/1", json={"body": "test"}).status_code, 409
        )

    def test_random_and_normal(self):
        a, b = self.a, self.b
        first = a.get("/api/random").json()
        a.post("/api/questions", json={"body": first})
        for _ in range(10):
            self.assertNotEqual(b.get("/api/random").json(), first)
        self.assertEqual(
            b.put("/api/questions/1", json={"body": "reply"}).status_code, 200
        )
        self.assertEqual(self.state(a)["questions"][0]["answers"][0]["body"], "reply")

    def test_shared_weather(self):
        from datetime import datetime

        self.clock = int(datetime(2026, 1, 1, 1, tzinfo=main.zone).timestamp())

        def room():
            return self.state(self.b)["room"]

        self.assertEqual(room()["scene"], "night")
        self.a.put("/api/room/weather", json={"mode": "snow"})
        self.clock += 29 * 3600 - 1
        self.assertEqual(room()["scene"], "snow")
        self.clock += 1
        self.assertEqual(room()["mode"], "auto")
        self.assertEqual(room()["scene"], "autumn")
        self.clock += 12 * 3600
        self.assertEqual(room()["scene"], "night")

    def test_blind_strip_only(self):
        path = "/api/drawings/1"
        pic = path + "/picture"
        a, b = self.a, self.b
        a.post("/api/drawings", json={"title": "hello", "blind": True})
        move = {
            "action": "pass",
            "rounds": 0,
            "lines": [
                {"color": "#ff0000", "width": 8, "points": [[10, 10], [20, 299]]}
            ],
        }
        self.assertEqual(b.put(path, json=move).status_code, 403)
        self.assertEqual(a.put(path, json=move).status_code, 200)
        self.assertEqual(a.put(path, json=move).status_code, 409)
        self.assertEqual(client().get(pic).status_code, 401)
        self.assertEqual(a.get(pic).status_code, 403)
        for suffix in ["?step=1", "?thumb=true"]:
            self.assertEqual(b.get(pic + suffix).status_code, 403)
        strip = Image.open(io.BytesIO(b.get(pic).content))
        self.assertEqual(strip.size, (900, 20))
        self.assertEqual(strip.getpixel((20, 19)), (255, 0, 0))
        self.assertNotIn("ff0000", b.get("/api/state").text)
        self.assertEqual(
            a.put(
                "/api/room/frames/1", json={"item": "art:1", "version": 0}
            ).status_code,
            400,
        )
        move["rounds"] = 1
        self.assertEqual(
            b.put(path, json={**move, "action": "finish"}).status_code, 400
        )
        self.assertEqual(b.put(path, json=move).status_code, 200)
        move["rounds"] = 2
        self.assertEqual(a.put(path, json=move).status_code, 200)
        self.assertEqual(Image.open(io.BytesIO(b.get(pic).content)).size, (900, 900))
        self.assertEqual(self.state(b)["room"]["drawings"][0]["status"], "done")

    def test_gallery_and_frames(self):
        a, b = self.a, self.b
        a.post("/api/drawings", json={"title": "hello", "blind": False})
        path = "/api/drawings/1"
        lines = [{"color": "#ff0000", "width": 12, "points": [[12, 5]]}]

        def play(c, n, action, strokes):
            return c.put(
                path, json={"rounds": n, "action": action, "lines": strokes}
            ).status_code

        self.assertEqual(play(a, 0, "pass", lines), 200)
        self.assertEqual(play(b, 1, "finish", lines), 200)
        self.assertEqual(play(a, 2, "continue", []), 200)
        self.assertEqual(play(a, 2, "finish", lines), 200)
        self.assertEqual(play(b, 3, "accept", []), 200)
        self.assertEqual(play(b, 3, "pass", lines), 409)
        self.assertEqual(a.get(path + "/picture?step=1").status_code, 200)
        self.assertEqual(a.put("/api/favorites/a1?active=true").status_code, 200)
        self.assertNotIn("a1", self.state(b)["favorites"])
        url = "/api/room/frames/1"
        self.assertEqual(
            a.put(url, json={"version": 0, "item": "art:1"}).status_code, 200
        )
        self.assertEqual(b.put(url, json={"version": 0, "item": None}).status_code, 409)
        self.assertEqual(self.state(b)["room"]["frames"][0]["item"], "art:1")
        self.assertEqual(b.put(url, json={"version": 1, "item": None}).status_code, 200)
        self.assertEqual(a.get(path + "/picture").status_code, 200)

    def test_diary_frames(self):
        day = str(main.today())
        path = "/api/diaries/" + day
        buf = io.BytesIO()
        Image.new("RGB", (32, 32)).save(buf, "PNG")
        self.a.put(path, files={"file": ("photo.png", buf.getvalue())})
        photo = self.state(self.a)["diaries"][0]["photo"]
        for slot, item in enumerate(["photo:" + photo, "day:" + day], 1):
            self.assertEqual(
                self.b.put(
                    f"/api/room/frames/{slot}", json={"version": 0, "item": item}
                ).status_code,
                200,
            )
        self.a.put(path, data={"remove": "true", "body": "still here"})
        frames = self.state(self.b)["room"]["frames"]
        self.assertIsNone(frames[0]["item"])
        self.assertEqual(frames[1]["item"], "day:" + day)
        self.a.delete(path)
        self.assertIsNone(self.state(self.b)["room"]["frames"][1]["item"])
