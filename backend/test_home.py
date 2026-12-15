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

    def test_invite_and_session_replacement(self):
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
        self.assertEqual(a.get("/api/state").status_code, 401)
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
