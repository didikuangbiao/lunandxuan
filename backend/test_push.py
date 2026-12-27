"""Use fake subscriptions and an in-memory receiver. No browser keys or network."""

import asyncio
import json
import unittest
from contextlib import closing
from unittest.mock import Mock, patch

import test_home

main = test_home.main
push = main.push


class Push(unittest.TestCase):
    def setUp(self):
        old = main.dbfile, main.now
        self.addCleanup(self.restore, old)
        test_home.Home.setUp(self)
        self.received = []
        self.guard = patch(
            "pywebpush.webpush", side_effect=AssertionError("live transport forbidden")
        ).start()
        self.addCleanup(patch.stopall)
        self.addCleanup(self.guard.assert_not_called)
        self.subscribe(2)

    def restore(self, old):
        main.dbfile, main.now = old

    def subscribe(self, uid):
        fake = Mock(endpoint=f"offline:{uid}")
        fake.model_dump_json.return_value = json.dumps({"test": uid})
        with closing(main.connect()) as db, db:
            push.subscribe(
                db,
                uid,
                fake,
                self.clock,
                db.execute("SELECT id FROM sessions WHERE uid=?", (uid,)).fetchone()[0],
            )

    def receive(self, subscription, payload):
        self.assertEqual(set(payload), {"kind", "id"})
        self.received.append((subscription["test"], payload["kind"]))
        return 201

    def tick(self, send=None):
        return push.dispatch(main.connect, main.now, send or self.receive)

    def letter(self):
        r = self.a.post(
            "/api/letters", json={"body": "private", "due": self.clock + 50}
        )
        self.assertEqual(r.status_code, 200)

    def test_due_recall_and_seen(self):
        self.letter()
        self.letter()
        self.letter()
        self.assertEqual(self.a.delete("/api/letters/2").status_code, 200)
        self.clock += 49
        self.assertFalse(self.tick())
        self.assertFalse(self.b.get("/api/state").json()["letters"])
        self.clock += 1
        self.b.put("/api/letters/3")
        self.assertTrue(self.tick())
        self.assertFalse(self.tick())
        self.assertEqual(self.received, [(2, "letter")])
        self.assertEqual(len(self.b.get("/api/state").json()["letters"]), 2)

    def test_later_subscription(self):
        self.b.delete("/api/push")
        self.letter()
        self.subscribe(2)
        self.subscribe(2)
        self.clock += 51
        self.assertTrue(self.tick())
        self.assertFalse(self.tick())

    def test_targeting_and_blind_answers(self):
        self.subscribe(1)
        self.a.post("/api/questions", json={"body": "private", "blind": True})
        self.assertTrue(self.tick())
        self.b.put("/api/questions/1", json={"body": "secret"})
        self.assertFalse(self.tick())
        self.a.put("/api/questions/1", json={"body": "answer"})
        self.assertTrue(self.tick())
        self.b.post("/api/questions", json={"body": "new"})
        self.assertTrue(self.tick())
        self.a.put("/api/questions/2", json={"body": "answer"})
        self.a.put("/api/questions/2", json={"body": "again"})
        self.tick()
        self.tick()
        self.assertFalse(self.tick())
        self.assertEqual(
            self.received,
            [(2, "question"), (2, "answer"), (1, "question"), (2, "answer")],
        )

    def test_drawing_turns(self):
        self.subscribe(1)
        self.a.post("/api/drawings", json={"title": "private", "blind": False})
        lines = [{"color": "#ff0000", "width": 12, "points": [[12, 5]]}]
        for client, n, action in [
            (self.a, 0, "pass"),
            (self.b, 1, "finish"),
            (self.a, 2, "continue"),
            (self.a, 2, "finish"),
            (self.b, 3, "accept"),
        ]:
            response = client.put(
                "/api/drawings/1",
                json={
                    "rounds": n,
                    "action": action,
                    "lines": lines if action in ("pass", "finish") else [],
                },
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(self.tick(), action != "continue")
        self.assertEqual(
            self.received, [(2, "drawing"), (1, "drawing"), (2, "drawing"), (1, "art")]
        )

    def test_status_matches_browser_without_exposing_endpoint(self):
        status = self.b.get("/api/push").json()
        self.assertEqual(status["endpointHash"], main.digest("offline:2"))
        self.assertNotIn("offline:", json.dumps(status))
        self.assertIsNone(self.a.get("/api/push").json()["endpointHash"])

    def test_updates(self):
        self.subscribe(1)
        self.a.put(f"/api/diaries/{main.today()}", data={"body": "hi"})
        self.a.put("/api/mood", json={"weather": 2})
        self.a.post("/api/hug")
        self.a.post("/api/cards", json={"body": "hello"})
        self.a.post("/api/cards", json={"body": "repeat"})
        for _ in range(4):
            self.assertTrue(self.tick())
        self.b.put("/api/events/2", json={"action": "accept"})
        self.assertTrue(self.tick())
        self.assertFalse(self.tick())
        self.assertEqual(
            self.received,
            [(2, "diary"), (2, "mood"), (2, "hug"), (2, "card"), (1, "reply")],
        )

    def test_retry_and_expired_subscription(self):
        self.a.post("/api/hug")
        self.tick(Mock(side_effect=TimeoutError()))
        self.assertFalse(self.tick())
        self.clock += 5
        self.assertTrue(self.tick())
        self.a.post("/api/hug")
        self.tick(lambda *_: 410)
        self.assertFalse(self.b.get("/api/push").json()["subscribed"])
        self.assertTrue(self.b.get("/api/state").json()["events"])

    def test_switch_identity_in_same_browser(self):
        self.a.post("/api/hug")
        self.b.post("/api/login", json={"token": main.invite(1)})
        self.assertEqual(self.b.get("/api/state").json()["me"], 1)
        self.assertFalse(self.tick())

    def test_session_and_disable(self):
        for mode in ("delete", "replace", "logout"):
            self.subscribe(2)
            self.a.post("/api/hug")
            if mode == "delete":
                self.a.delete("/api/push")
                self.assertTrue(self.b.get("/api/push").json()["subscribed"])
                self.b.delete("/api/push")
            elif mode == "replace":
                self.b.post("/api/login", json={"token": main.invite(2)})
            else:
                self.b.post("/api/logout")
            self.assertFalse(self.tick())

    def test_disabled_and_permissions(self):
        self.assertEqual(test_home.client().get("/api/push").status_code, 401)
        self.assertEqual(test_home.client().delete("/api/push").status_code, 401)
        self.assertIsNone(self.a.get("/api/push").json()["publicKey"])
        self.assertFalse(self.a.get("/api/push").json()["subscribed"])
        self.assertNotIn("offline:", self.b.get("/api/state").text)
        for url in (
            "http://localhost",
            "https://fcm.googleapis.com.evil.invalid/abc",
            "https://web.push.apple.com@localhost/abc",
        ):
            self.assertFalse(push.ENDPOINT.fullmatch(url))
        with patch.dict("os.environ", {}, clear=True):
            self.assertIsNone(push.configured())

    def test_lease_and_worker(self):
        self.a.post("/api/hug")

        def send(*args):
            self.assertFalse(self.tick())
            return self.receive(*args)

        async def run():
            task = asyncio.create_task(push.worker(main.connect, main.now, send))
            try:
                for _ in range(100):
                    await asyncio.sleep(0.01)
                    if self.received:
                        break
                self.assertEqual(self.received, [(2, "hug")])
            finally:
                task.cancel()
                with self.assertRaises(asyncio.CancelledError):
                    await task

        asyncio.run(run())
