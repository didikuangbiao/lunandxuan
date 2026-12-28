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
        for i in range(2):
            r = self.a.post(
                "/api/rps", json={"choice": i, "request_id": f"rps-000{i}"}
            )
            self.assertEqual(r.status_code, 200)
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
