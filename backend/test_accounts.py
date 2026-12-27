"""Synthetic identities only. No real notification transport."""

import json
import secrets
import sqlite3
import time
import unittest
from contextlib import closing
from unittest.mock import Mock

import accounts
import manage
import migrate
import push
import test_home

main = test_home.main


class Accounts(unittest.TestCase):
    setUp = test_home.Home.setUp

    def bind(self, c, n):
        number = "13" + str(n).zfill(9)
        pw = secrets.token_urlsafe(14)
        r = c.post("/api/account/bind", json={"phone": number, "new": pw})
        self.assertEqual(r.status_code, 200)
        return {"phone": number, "password": pw}, r.json()["recovery"]

    def sub(self, c):
        with closing(main.connect()) as db, db:
            d = db.execute(
                "SELECT uid,id FROM sessions WHERE hash=?",
                (main.digest(c.cookies["home"]),),
            ).fetchone()
            fake = Mock(endpoint=f"offline:{d[1]}")
            fake.model_dump_json.return_value = json.dumps({"device": d[1]})
            push.subscribe(db, d[0], fake, self.clock, d[1])

    def test_devices(self):
        login, _ = self.bind(self.a, 1)
        c = test_home.client()
        self.assertEqual(c.post("/api/account/login", json=login).status_code, 200)
        self.assertEqual(self.a.get("/api/state").status_code, 200)
        self.assertNotIn(login["phone"], self.b.get("/api/state").text)
        devices = self.a.get("/api/account").json()["devices"]
        self.assertEqual(len(devices), 2)
        self.sub(c)
        self.sub(self.a)
        self.b.post("/api/letters", json={"body": "test", "due": self.clock + 10})
        self.clock += 10
        send = Mock(return_value=201)
        self.assertTrue(push.dispatch(main.connect, main.now, send))
        self.a.put("/api/letters/1")
        self.assertFalse(push.dispatch(main.connect, main.now, send))
        self.b.post("/api/hug")
        aid = c.get("/api/state").json()["alerts"][0]["id"]
        c.post("/api/account/read", json={"id": str(aid)})
        self.assertFalse(push.dispatch(main.connect, main.now, send))
        self.b.post("/api/hug")
        for _ in range(2):
            self.assertTrue(push.dispatch(main.connect, main.now, send))
        self.assertEqual(len({x.args[0]["device"] for x in send.call_args_list}), 2)
        other = next(d for d in devices if not d["current"])
        self.a.post("/api/account/revoke", json={**login, "id": str(other["id"])})
        self.assertEqual(c.get("/api/state").status_code, 401)
        self.assertTrue(self.a.get("/api/push").json()["subscribed"])
        self.assertEqual(self.b.get("/api/state").status_code, 200)

    def test_assist(self):
        a, code = self.bind(self.a, 1)
        b, _ = self.bind(self.b, 2)
        c = test_home.client()
        t = c.post("/api/account/assist", json={"phone": a["phone"]}).json()
        body = {"id": t["id"], "code": t["pin"], "password": b["password"]}
        self.assertNotEqual(
            self.a.post("/api/account/decision", json=body).status_code, 200
        )
        self.assertEqual(
            self.b.post("/api/account/decision", json=body).status_code, 200
        )
        reset = {
            **t,
            "label": "assist",
            "phone": a["phone"],
            "new": secrets.token_urlsafe(15),
        }
        self.assertNotEqual(
            c.post("/api/account/recover", json={**reset, "code": "other"}).status_code,
            200,
        )
        self.assertEqual(c.post("/api/account/recover", json=reset).status_code, 200)
        self.assertNotEqual(c.post("/api/account/recover", json=reset).status_code, 200)
        self.assertNotEqual(
            self.a.post(
                "/api/account/recover", json={**reset, "label": "code", "code": code}
            ).status_code,
            200,
        )
        self.assertEqual(self.a.get("/api/state").status_code, 401)
        self.assertEqual(self.b.get("/api/state").status_code, 200)
        self.assertEqual(c.get("/api/state").json()["me"], 1)

    def test_recovery(self):
        login, code = self.bind(self.a, 1)
        self.sub(self.a)
        with closing(main.connect()) as db, db:
            db.execute("INSERT INTO credentials VALUES('fake',1,'test',x'00',0)")
        c = test_home.client()
        for kind in ("code", "admin"):
            if kind == "admin":
                with closing(main.connect()) as db, db:
                    code = accounts.admin_token(db, 1, self.clock)
            reset = {
                "label": kind,
                "code": code,
                "new": secrets.token_urlsafe(),
                "phone": login["phone"],
            }
            self.assertEqual(
                c.post("/api/account/recover", json=reset).status_code, 200
            )
            self.assertNotEqual(
                c.post("/api/account/recover", json=reset).status_code, 200
            )
            self.assertFalse(c.get("/api/account").json()["keys"])
            self.assertFalse(c.get("/api/push").json()["subscribed"])
        self.assertEqual(self.a.post("/api/account/login", json=login).status_code, 403)

    def test_qr(self):
        self.bind(self.a, 1)
        c = test_home.client()
        for mode in ("cancel", "expired", "ok"):
            t = c.post("/api/account/qr").json()
            self.assertTrue(c.post("/api/account/exchange", json=t).json()["waiting"])
            if mode == "cancel":
                c.post("/api/account/cancel", json=t)
            if mode == "expired":
                self.clock += 181
            r = self.a.post("/api/account/approve-qr", json={"id": t["id"]})
            self.assertEqual(r.status_code == 200, mode == "ok")
            if mode == "ok":
                self.assertNotEqual(
                    test_home.client()
                    .post("/api/account/exchange", json={**t, "code": ""})
                    .status_code,
                    200,
                )
                self.assertFalse(
                    c.post("/api/account/exchange", json=t).json()["waiting"]
                )
                self.assertNotEqual(
                    c.post("/api/account/exchange", json=t).status_code, 200
                )
                self.assertEqual(c.get("/api/state").json()["me"], 1)

    def test_failed_assist_preserves_access(self):
        login, _ = self.bind(self.a, 1)
        b, _ = self.bind(self.b, 2)
        c = test_home.client()
        for action in ("reject", "expire"):
            t = c.post("/api/account/assist", json={"phone": login["phone"]}).json()
            data = {"id": t["id"], "code": t["pin"], "password": b["password"]}
            if action == "reject":
                self.b.post("/api/account/decision", json={**data, "label": "reject"})
            else:
                self.clock += 601
            self.assertNotEqual(
                self.b.post("/api/account/decision", json=data).status_code, 200
            )
            self.assertEqual(self.a.get("/api/state").status_code, 200)
            self.assertEqual(c.get("/api/state").status_code, 401)

    def test_content_backup_is_clean(self):
        self.bind(self.a, 1)
        self.sub(self.a)
        key = secrets.token_bytes(32)
        target = main.dbfile.with_suffix(".enc")
        restored = target.with_suffix(".restored")
        manage.backup(target, key)
        manage.restore(target, key, restored)
        with closing(sqlite3.connect(restored)) as db:
            for table in (
                "accounts",
                "credentials",
                "sessions",
                "requests",
                "push_jobs",
                "push_subscriptions",
                "alerts",
                "limits",
                "invites",
            ):
                self.assertFalse(db.execute("SELECT 1 FROM " + table).fetchone(), table)
            self.assertEqual(db.execute("SELECT count(*) FROM users").fetchone()[0], 2)

    def test_answer_and_accept_cancel_pending(self):
        self.sub(self.b)
        self.a.post("/api/questions", json={"body": "demo"})
        self.a.post("/api/cards", json={"body": "demo"})
        self.b.put("/api/questions/1", json={"body": "ok"})
        self.b.put("/api/events/1", json={"action": "accept"})
        self.assertFalse(push.dispatch(main.connect, main.now, Mock()))

    def test_throttle(self):
        c = test_home.client()
        for _ in range(13):
            r = c.post("/api/account/login", json={"phone": "invalid"})
        self.assertEqual(r.status_code, 429)

    def test_migrate_twice(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript("""
              CREATE TABLE sessions(hash TEXT PRIMARY KEY,uid INTEGER UNIQUE,expires INTEGER);
              CREATE TABLE push_subscriptions(uid INTEGER PRIMARY KEY,endpoint TEXT UNIQUE,subscription TEXT);
              CREATE TABLE push_jobs(id INTEGER PRIMARY KEY,uid INTEGER,kind TEXT,letter_id INTEGER UNIQUE,due INTEGER,ready INTEGER,attempts INTEGER);
              INSERT INTO push_subscriptions VALUES(1,'offline','{}');
              INSERT INTO push_jobs VALUES(3,1,'hug',NULL,1,1,0);
            """)
            db.execute(
                "INSERT INTO sessions VALUES('fake',1,?)", (int(time.time()) + 600,)
            )
            db.commit()
            migrate.initialize(db)
            migrate.initialize(db)
            self.assertEqual(
                db.execute("SELECT hash,id FROM sessions").fetchall(), [("fake", 1)]
            )
            self.assertEqual(
                db.execute("SELECT device,id FROM push_jobs").fetchall(), [(1, 3)]
            )
