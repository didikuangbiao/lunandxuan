import unittest
from contextlib import closing
from datetime import datetime

import test_home
import test_push

main = test_home.main


class Companions(unittest.TestCase):
    setUp = test_push.Push.setUp
    restore = test_push.Push.restore
    subscribe = test_push.Push.subscribe
    receive = test_push.Push.receive
    tick = test_push.Push.tick
    state = test_home.Home.state

    def act(self, client, action, **kwargs):
        res = client.post("/api/ritual", json=dict(action=action, **kwargs))
        self.assertEqual(res.status_code, 200, res.text)

    def visit(self, client, place, **kwargs):
        return client.post(
            "/api/visit", json={"place": place, "tab": "a", **kwargs}
        ).json()

    def test_presence_sky(self):
        self.visit(self.a, "room")
        self.assertTrue(self.visit(self.b, "room")["room"])
        self.visit(self.a, "sky", invite=True, x=0.6, y=0.4)
        res = self.visit(self.b, "sky", x=0.6, y=0.4)
        self.assertTrue(res["invited"])
        self.assertTrue(res["burst"])
        self.assertIsNone(self.visit(self.b, "home")["peer"])
        self.visit(self.a, "away")
        self.assertFalse(self.visit(self.b, "home")["invited"])
        self.assertFalse(self.tick())
        self.clock += 11
        self.assertFalse(self.visit(self.a, "home")["online"])

    def test_night_and_pulses(self):
        self.act(self.b, "sleep")
        self.act(self.a, "盖被子")
        for _ in range(2):
            self.act(self.a, "heart")
        self.assertTrue(self.tick())
        self.assertFalse(self.tick())
        self.assertFalse(self.received)
        self.assertEqual(self.visit(self.b, "home")["pulse"], 2)
        self.act(self.b, "read")
        self.assertFalse(self.visit(self.b, "home")["pulse"])
        with closing(main.connect()) as db, db:
            main.push.notify(db, 2, "login", self.clock)
        self.assertTrue(self.tick())
        self.assertEqual(self.received, [(2, "login")])
        test_push.Push.letter(self)
        self.clock = self.state(self.b)["life"]["nights"][0]["wake"]
        self.assertTrue(self.tick())
        self.assertEqual(len(self.received), 1)
        summary = self.state(self.b)["life"]["nights"][0]
        self.assertEqual((summary["hearts"], summary["letters"]), (2, 1))
        self.assertEqual(summary["actions"][0]["action"], "盖被子")
        self.act(self.a, "heart")
        self.assertTrue(self.tick())
        self.assertEqual(self.received[-1], (2, "heart"))

    def test_reveal(self):
        self.clock = int(datetime(2026, 6, 1, 21, 59, tzinfo=main.zone).timestamp())
        self.act(self.a, "miss")
        self.assertEqual(self.state(self.b)["life"]["wishes"], [])
        self.clock += 60
        self.assertEqual(self.state(self.b)["life"]["wishes"][0]["total"], 1)
        self.act(self.a, "miss")
        self.clock += 7200
        self.act(self.a, "miss")
        self.assertEqual(
            [w["total"] for w in self.state(self.b)["life"]["wishes"]], [2]
        )

    def test_gift_gate_and_voice(self):
        path = "/api/keepsakes"
        file = {"file": ("voice.webm", b"\x1aE\xdf\xa3test", "audio/webm")}
        self.assertEqual(
            self.a.post(
                path,
                data={"kind": "gift", "body": "hidden-gift", "due": self.clock + 30},
                files=file,
            ).status_code,
            200,
        )
        self.assertNotIn("hidden-gift", self.b.get("/api/state").text)
        self.assertEqual(self.b.get(path + "/1").status_code, 404)
        self.assertEqual(self.b.put(path + "/1").status_code, 404)
        self.clock += 30
        self.assertEqual(self.b.get(path + "/1").status_code, 200)
        self.assertEqual(test_home.client().get(path + "/1").status_code, 401)
        self.assertEqual(
            self.a.post(path, data={"kind": "voice"}, files=file).status_code, 200
        )
        self.b.put(path + "/2")
        self.b.put("/api/favorites/v2?active=true")
        self.assertIn("v2", self.state(self.b)["favorites"])
        self.assertEqual(self.b.delete(path + "/2").status_code, 403)
        self.a.delete(path + "/2")
        self.assertNotIn("v2", self.state(self.b)["favorites"])
        self.assertEqual(self.b.get(path + "/2").status_code, 404)

    def test_cottage(self):
        self.act(self.a, "领养")
        self.act(self.b, "换装", value=2)
        self.act(self.a, "plant", value=1)
        self.act(self.b, "water", value=1)
        self.a.put("/api/decor", json={"slot": "table", "style": 2, "x": 0.1})
        life = self.state(self.b)["life"]
        self.assertEqual(life["flowers"][0]["water"], 1)
        self.assertEqual(life["outfit"], 2)
        self.assertEqual(life["decorations"][0]["x"], 0.1)

    def test_memory_flower(self):
        day = self.state(self.a)["today"]
        path = "/api/diaries/" + day
        for person in [self.a, self.b]:
            self.assertEqual(person.put(path, data={"body": "today"}).status_code, 200)
        self.act(self.a, "plant", day=day)
        self.assertEqual(
            self.b.post(
                "/api/ritual", json={"action": "plant", "day": day}
            ).status_code,
            409,
        )
        self.a.delete(path)
        self.assertEqual(len(self.state(self.b)["life"]["flowers"]), 1)
        self.b.delete(path)
        self.assertFalse(self.state(self.a)["life"]["flowers"])
