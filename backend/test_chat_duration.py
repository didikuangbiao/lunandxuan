"""Stage 2 (chat themes): voice duration_ms end to end on the server.

New voice messages carry an optional integer duration (1..60000 ms).
Old clients may omit it (stored NULL, history backfill is client-side),
non-voice messages never store it, and an idempotent retry must return
the originally stored value without overwriting or re-pushing.
"""

import sqlite3
import unittest
from contextlib import closing
from pathlib import Path

import migrate
import test_home
import test_push

main = test_home.main
VOICE = {"file": ("v.m4a", b"\x00\x00\x00\x18ftypM4A ", "audio/x-m4a")}


class ChatDuration(unittest.TestCase):
    setUp = test_push.Push.setUp
    restore = test_push.Push.restore
    subscribe = test_push.Push.subscribe

    def send_voice(self, client, rid, duration=None):
        data = {"kind": "voice", "request_id": rid}
        if duration is not None:
            data["duration_ms"] = str(duration)
        return client.post("/api/chat", data=data, files=VOICE)

    def messages(self, client, query=""):
        return client.get("/api/chat" + query).json()["messages"]

    def push_jobs(self):
        with closing(main.connect()) as db:
            return db.execute("SELECT count(*) FROM push_jobs").fetchone()[0]

    def test_voice_duration_round_trip_all_pages(self):
        r = self.send_voice(self.a, "dur-0001", 3000)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["duration_ms"], 3000)
        mid = r.json()["id"]
        # A later text message so before/after paging both have a page.
        self.a.post("/api/chat", data={"kind": "text", "body": "后",
                                       "request_id": "dur-0002"})
        for query in ("", f"?after={mid - 1}", f"?before={mid + 1}"):
            rows = [m for m in self.messages(self.b, query) if m["id"] == mid]
            self.assertEqual(len(rows), 1, query)
            self.assertEqual(rows[0]["duration_ms"], 3000, query)

    def test_duplicate_retry_keeps_original_and_pushes_once(self):
        first = self.send_voice(self.a, "dur-0010", 3000)
        self.assertEqual(first.status_code, 200, first.text)
        jobs = self.push_jobs()
        self.assertGreater(jobs, 0)
        # Retry (same request_id) even claims a different duration.
        retry = self.send_voice(self.a, "dur-0010", 9999)
        self.assertEqual(retry.status_code, 200, retry.text)
        self.assertTrue(retry.json()["duplicate"])
        self.assertEqual(retry.json()["id"], first.json()["id"])
        self.assertEqual(retry.json()["duration_ms"], 3000)
        rows = self.messages(self.b)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["duration_ms"], 3000)
        self.assertEqual(self.push_jobs(), jobs, "duplicate must not re-push")

    def test_duration_bounds_and_format(self):
        for i, ok in enumerate((1, 60000)):
            r = self.send_voice(self.a, f"dur-002{i}", ok)
            self.assertEqual(r.status_code, 200, (ok, r.text))
            self.assertEqual(r.json()["duration_ms"], ok)
        for i, bad in enumerate((0, 60001, -5, "abc", "12.5", " 3000x")):
            r = self.send_voice(self.a, f"dur-003{i}", bad)
            self.assertEqual(r.status_code, 400, (bad, r.text))
        self.assertEqual(len(self.messages(self.b)), 2, "rejected sends insert nothing")

    def test_old_client_omits_duration(self):
        r = self.send_voice(self.a, "dur-0040")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIsNone(r.json()["duration_ms"])
        self.assertIsNone(self.messages(self.b)[0]["duration_ms"])

    def test_non_voice_never_stores_duration(self):
        r = self.a.post("/api/chat", data={"kind": "text", "body": "hi",
                                           "request_id": "dur-0050",
                                           "duration_ms": "3000"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIsNone(r.json()["duration_ms"])
        r = self.a.post("/api/chat", data={"kind": "sticker", "body": "bear-happy",
                                           "request_id": "dur-0051",
                                           "duration_ms": "3000"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIsNone(r.json()["duration_ms"])
        self.assertEqual([m["duration_ms"] for m in self.messages(self.b)],
                         [None, None])

    def test_write_still_requires_x_home(self):
        bare = test_home.TestClient(main.app, base_url="https://testserver")
        bare.cookies.update(self.a.cookies)
        r = bare.post("/api/chat", data={"kind": "voice", "request_id": "dur-0060",
                                         "duration_ms": "3000"}, files=VOICE)
        self.assertIn(r.status_code, (400, 403))
        self.assertEqual(self.messages(self.b), [])


class ChatDurationMigration(unittest.TestCase):
    def test_old_db_migrates_idempotently_and_keeps_rows(self):
        path = Path(test_home.tmp.name) / "old-chat.sqlite"
        if path.exists():
            path.unlink()
        with closing(sqlite3.connect(path)) as db:
            db.execute(
                "CREATE TABLE chat_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,"
                "uid INTEGER,kind TEXT,body TEXT,created INTEGER,mime TEXT,"
                "media BLOB,client_id TEXT)")
            db.execute(
                "INSERT INTO chat_messages(uid,kind,body,created,mime,media)"
                " VALUES(2,'voice','',1,'audio/mp4',?)", (b"legacy-audio",))
            db.commit()
        for _ in range(2):  # repeat migration must be a no-op
            with closing(sqlite3.connect(path)) as db:
                migrate.initialize(db)
        with closing(sqlite3.connect(path)) as db:
            cols = {r[1]: r[2] for r in db.execute("PRAGMA table_info(chat_messages)")}
            self.assertIn("duration_ms", cols)
            row = db.execute(
                "SELECT media, duration_ms FROM chat_messages").fetchone()
            self.assertEqual(row, (b"legacy-audio", None), "history bytes untouched")
            db.execute(
                "INSERT INTO chat_messages(uid,kind,body,created,duration_ms)"
                " VALUES(1,'voice','',2,12000)")
            db.commit()
            self.assertEqual(
                db.execute("SELECT duration_ms FROM chat_messages WHERE uid=1")
                .fetchone()[0], 12000)

    def test_fresh_schema_has_nullable_column(self):
        path = Path(test_home.tmp.name) / "fresh-chat.sqlite"
        if path.exists():
            path.unlink()
        with closing(sqlite3.connect(path)) as db:
            migrate.initialize(db)
            cols = {r[1]: r for r in db.execute("PRAGMA table_info(chat_messages)")}
            self.assertIn("duration_ms", cols)
            self.assertEqual(cols["duration_ms"][3], 0, "column must be nullable")


if __name__ == "__main__":
    unittest.main()
