"""Round-01 stage 01: no content loss, history cursors, export/backup.

Synthetic data only, isolated temp databases via the test_home harness.
"""

import hashlib
import json
import sqlite3
import unittest
import zipfile
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

import manage
import migrate
import test_home

main = test_home.main


class Round01(unittest.TestCase):
    setUp = test_home.Home.setUp
    state = test_home.Home.state

    def count(self, table):
        with closing(main.connect()) as db:
            return db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]

    def test_two_capsules_and_retry(self):
        due = self.clock + 86400
        one = {"body": "first", "due": due, "request_id": "capsule-0001"}
        two = {"body": "second", "due": due, "request_id": "capsule-0002"}
        r1 = self.a.post("/api/capsule", json=one)
        r2 = self.a.post("/api/capsule", json=two)  # immediately after
        self.assertEqual((r1.status_code, r2.status_code), (200, 200))
        self.assertFalse(r1.json()["duplicate"])
        retry = self.a.post("/api/capsule", json=one)
        self.assertTrue(retry.json()["duplicate"])
        self.assertEqual(retry.json()["id"], r1.json()["id"])
        self.assertEqual(self.count("capsules"), 2)
        # Same id, different content: explicit error, nothing overwritten.
        clash = self.a.post(
            "/api/capsule",
            json={"body": "changed", "due": due, "request_id": "capsule-0001"},
        )
        self.assertEqual(clash.status_code, 409)
        self.assertEqual(self.count("capsules"), 2)
        bad = self.a.post(
            "/api/capsule", json={"body": "x", "due": due, "request_id": "no!"}
        )
        self.assertEqual(bad.status_code, 400)
        # Push throttling never blocks writes: both capsules saved above,
        # at most one capsule alert for the recipient.
        with closing(main.connect()) as db:
            alerts = db.execute(
                "SELECT count(*) FROM alerts WHERE uid=2 AND kind='capsule'"
            ).fetchone()[0]
        self.assertEqual(alerts, 1)

    def test_rps_and_hug_writes_not_throttled(self):
        # Stage 04 round semantics: same player cannot play twice in one
        # open round; the peer's distinct submission is never throttled.
        r = self.a.post("/api/rps", json={"choice": 0, "request_id": "rps-0000"})
        self.assertEqual(r.status_code, 200)
        again = self.a.post("/api/rps", json={"choice": 1, "request_id": "rps-0001"})
        self.assertTrue(again.json()["duplicate"])
        peer = self.b.post("/api/rps", json={"choice": 1, "request_id": "rps-0002"})
        self.assertEqual(peer.status_code, 200)
        self.assertFalse(peer.json()["duplicate"])
        retry = self.a.post(
            "/api/rps", json={"choice": 0, "request_id": "rps-0000"}
        )
        self.assertTrue(retry.json()["duplicate"])
        self.assertEqual(self.count("rps"), 2)
        for i in range(2):
            r = self.a.post("/api/hug", json={"request_id": f"hug-000{i}"})
            self.assertEqual(r.status_code, 200)
        self.assertEqual(self.count("interactions"), 2)

    def test_history_cursor_beyond_300_and_cross_year(self):
        start = date(2024, 12, 28)
        with closing(main.connect()) as db, db:
            for i in range(370):
                day = (start + timedelta(days=i)).isoformat()
                db.execute(
                    "INSERT INTO diaries(uid,day,body) VALUES(1,?,?)",
                    (day, f"day-{i}"),
                )
        seen, cursor = [], ""
        while True:
            url = "/api/history?kind=diaries&limit=100"
            if cursor:
                url += "&cursor=" + cursor
            data = self.b.get(url).json()
            seen += [d["day"] for d in data["items"]]
            cursor = data["next_cursor"]
            if not cursor:
                break
        self.assertEqual(len(seen), 370)
        self.assertEqual(len(set(seen)), 370)
        self.assertEqual(seen[-1], "2024-12-28")  # earliest reachable
        exact = self.b.get("/api/history?kind=diaries&day=2024-12-28").json()
        self.assertEqual(exact["items"][0]["body"], "day-0")
        yearly = self.b.get(
            "/api/history?kind=diaries&month_day=12-28"
        ).json()["items"]
        self.assertEqual([d["day"] for d in yearly], ["2025-12-28", "2024-12-28"])

    def test_history_visibility(self):
        self.a.post(
            "/api/letters", json={"body": "future", "due": self.clock + 3600}
        )
        self.assertEqual(
            self.b.get("/api/history?kind=letters").json()["items"], []
        )
        self.assertEqual(
            len(self.a.get("/api/history?kind=letters").json()["items"]), 1
        )
        self.a.post("/api/questions", json={"body": "blind?", "blind": True})
        self.a.put("/api/questions/1", json={"body": "secret"})
        items = self.b.get("/api/history?kind=questions").json()["items"]
        self.assertNotIn("secret", json.dumps(items))

    def test_export_and_backup_restore(self):
        due = self.clock + 86400
        self.a.post(
            "/api/capsule",
            json={"body": "cap", "due": due, "request_id": "capsule-1000"},
        )
        self.a.post("/api/rps", json={"choice": 1, "request_id": "rps-1000"})
        self.a.post("/api/wish-list", json={"body": "wish", "request_id": "wish-1000"})
        with closing(main.connect()) as db, db:
            db.execute(
                "INSERT INTO chat_messages(uid,kind,body,created,mime,media) "
                "VALUES(1,'image','',?,'image/jpeg',?)",
                (self.clock, b"fake-jpeg"),
            )
            db.execute(
                "INSERT INTO chat_messages(uid,kind,body,created,mime,media) "
                "VALUES(2,'voice','',?,'audio/mp4',?)",
                (self.clock, b"fake-voice"),
            )
        target = Path(test_home.tmp.name) / "export-round01.zip"
        manage.export(target)
        with zipfile.ZipFile(target) as z:
            names = set(z.namelist())
            manifest = json.loads(z.read("manifest.json"))
            for table in ("capsules", "rps", "wish_list", "chat_messages"):
                self.assertIn(table + ".json", names)
                self.assertGreaterEqual(manifest["tables"][table], 1)
            for excluded in manage.EXCLUDED_TABLES:
                self.assertNotIn(excluded + ".json", names)
            chat = json.loads(z.read("chat_messages.json"))
            files = [c["file"] for c in chat if c.get("file")]
            self.assertEqual(len(files), 2)
            for name in files:
                self.assertEqual(
                    manifest["attachments"][name],
                    hashlib.sha256(z.read(name)).hexdigest(),
                )
        # Encrypted backup -> restore into an isolated file, verify counts.
        key = bytes(range(32))
        enc = Path(test_home.tmp.name) / "backup-round01.enc"
        restored = Path(test_home.tmp.name) / "restored-round01.sqlite"
        manage.backup(enc, key)
        manage.restore(enc, key, restored)
        with closing(sqlite3.connect(restored)) as db:
            self.assertEqual(
                db.execute("PRAGMA integrity_check").fetchone()[0], "ok"
            )
            for table in ("capsules", "rps", "wish_list", "chat_messages"):
                self.assertGreaterEqual(
                    db.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 1
                )
            # Credentials are stripped from backups.
            self.assertEqual(
                db.execute("SELECT count(*) FROM accounts").fetchone()[0], 0
            )

    def test_migration_twice_keeps_records(self):
        old = Path(test_home.tmp.name) / "legacy-round01.sqlite"
        with closing(sqlite3.connect(old)) as db, db:
            db.execute(
                "CREATE TABLE capsules(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                "uid INTEGER,body TEXT,at INTEGER,due INTEGER,opened INTEGER DEFAULT 0)"
            )
            db.execute(
                "INSERT INTO capsules(uid,body,at,due) VALUES(1,'old',1,9999999999)"
            )
        for _ in range(2):
            with closing(sqlite3.connect(old)) as db:
                db.row_factory = sqlite3.Row
                migrate.initialize(db)
        with closing(sqlite3.connect(old)) as db:
            rows = db.execute("SELECT body, client_id FROM capsules").fetchall()
            self.assertEqual(rows, [("old", None)])


if __name__ == "__main__":
    unittest.main()


class Round01Chat(unittest.TestCase):
    setUp = test_home.Home.setUp

    def seed(self, n=203):
        with closing(main.connect()) as db, db:
            for i in range(n):
                db.execute(
                    "INSERT INTO chat_messages(uid,kind,body,created) VALUES(?,?,?,?)",
                    (1 + i % 2, "text", f"m{i}", self.clock + i),
                )

    def test_latest_page_paging_unread_read(self):
        self.seed()
        data = self.b.get("/api/chat?limit=50").json()
        self.assertEqual(len(data["messages"]), 50)
        self.assertEqual(data["messages"][-1]["body"], "m202")  # latest first screen
        self.assertTrue(data["has_more"])
        self.assertEqual(data["unread"], 102)  # all peer messages, not first 200
        seen = [m["id"] for m in data["messages"]]
        before = seen[0]
        while True:
            page = self.b.get(f"/api/chat?before={before}&limit=50").json()
            seen = [m["id"] for m in page["messages"]] + seen
            if not page["has_more"]:
                break
            before = page["messages"][0]["id"]
        self.assertEqual(seen, list(range(1, 204)))  # no dup, no gap
        r = self.b.put("/api/chat/read", json={"last_read": 99999}).json()
        self.assertEqual((r["read"], r["unread"]), (203, 0))
        r = self.b.put("/api/chat/read", json={"last_read": 10}).json()
        self.assertEqual(r["read"], 203)  # monotonic, second device cannot rewind
        self.assertEqual(self.a.get("/api/chat?limit=1").json()["unread"], 101)

    def test_send_idempotent_and_mime(self):
        form = {"kind": "text", "body": "hi", "request_id": "chat-0001"}
        r1 = self.a.post("/api/chat", data=form)
        r2 = self.a.post("/api/chat", data=form)  # retry, same snapshot id
        self.assertEqual(r1.json()["id"], r2.json()["id"])
        self.assertTrue(r2.json()["duplicate"])
        bad = self.a.post(
            "/api/chat", data={"kind": "voice", "request_id": "chat-0002"},
            files={"file": ("v.mp4", b"not-audio", "audio/mp4")},
        )
        self.assertEqual(bad.status_code, 400)
        good = self.a.post(
            "/api/chat", data={"kind": "voice", "request_id": "chat-0003"},
            files={"file": ("v.m4a", b"\x00\x00\x00\x18ftypM4A ", "audio/x-m4a")},
        )
        self.assertEqual(good.status_code, 200, good.text)
        with closing(main.connect()) as db:
            self.assertEqual(
                db.execute("SELECT count(*) FROM chat_messages").fetchone()[0], 2)
            self.assertEqual(
                db.execute("SELECT mime FROM chat_messages WHERE kind='voice'")
                .fetchone()[0], "audio/x-m4a")


class Round01Stage04(unittest.TestCase):
    setUp = test_home.Home.setUp
    state = test_home.Home.state

    def test_rps_peer_choice_masked_until_complete(self):
        self.a.post("/api/rps", json={"choice": 2, "request_id": "rps-2000"})
        raw = self.b.get("/api/state").text
        rows = self.state(self.b)["life"]["rps"]
        self.assertEqual(rows[0]["choice"], None)
        self.assertNotIn('"choice": 2', raw)
        self.assertEqual(self.state(self.a)["life"]["rps"][0]["choice"], 2)
        self.b.post("/api/rps", json={"choice": 0, "request_id": "rps-2001"})
        rows = self.state(self.b)["life"]["rps"]
        self.assertEqual(sorted(r["choice"] for r in rows), [0, 2])

    def test_capsule_due_server_task_without_page_open(self):
        due = self.clock + 60
        self.a.post("/api/capsule", json={
            "body": "later", "due": due, "request_id": "capsule-2000"})
        self.clock += 61
        # dispatch is the server worker path; no /api/state call happens.
        main.push.dispatch(main.connect, main.now, lambda s, p: 201)
        with closing(main.connect()) as db:
            self.assertEqual(
                db.execute("SELECT opened FROM capsules").fetchone()[0], 1)
            self.assertEqual(db.execute(
                "SELECT count(*) FROM alerts WHERE uid=2 AND kind='capsule'"
            ).fetchone()[0], 2)  # buried + due
        # Idempotent: second run opens nothing new.
        main.push.dispatch(main.connect, main.now, lambda s, p: 201)
        with closing(main.connect()) as db:
            self.assertEqual(db.execute(
                "SELECT count(*) FROM alerts WHERE uid=2 AND kind='capsule'"
            ).fetchone()[0], 2)
