"""Round-02: chat concurrent send must not skip peer message."""
import unittest
import test_home

class Round02(unittest.TestCase):
    setUp = test_home.Home.setUp

    def send(self, client, body, rid):
        r = client.post("/api/chat", data={"kind": "text", "body": body, "request_id": rid})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def test_concurrent_send_no_skip_no_false_read(self):
        last = None
        for i in range(55):
            last = self.send(self.b, f"m{i}", f"seed-{i:04d}-x")
        self.assertEqual(last["id"], 55)
        page = self.a.get("/api/chat?limit=50").json()
        cursor = page["messages"][-1]["id"]
        self.assertEqual(cursor, 55)
        self.a.put("/api/chat/read", json={"last_read": cursor})
        peer = self.send(self.b, "peer56", "peer-0056-x")
        own = self.send(self.a, "own57", "own-0057-xx")
        self.assertEqual((peer["id"], own["id"]), (56, 57))
        # Client polls from its sync cursor (55), not visible max (57).
        inc = self.a.get(f"/api/chat?after={cursor}&limit=50").json()
        self.assertEqual([m["id"] for m in inc["messages"]], [56, 57])
        self.assertEqual(inc["unread"], 1)  # 56 not falsely read
        self.a.put("/api/chat/read", json={"last_read": 57})
        self.assertEqual(self.a.get("/api/chat?after=57").json()["unread"], 0)

    def test_history_paging_203(self):
        for i in range(203):
            self.send(self.b, f"m{i}", f"page-{i:04d}-x")
        page = self.a.get("/api/chat?limit=50").json()
        ids = [m["id"] for m in page["messages"]]
        # Incremental poll in between must not affect history state server-side.
        self.a.get(f"/api/chat?after={ids[-1]}&limit=50")
        while page["has_more"]:
            page = self.a.get(f"/api/chat?before={ids[0]}&limit=50").json()
            ids = [m["id"] for m in page["messages"]] + ids
        self.assertEqual(ids, list(range(1, 204)))

if __name__ == "__main__":
    unittest.main()

class RequestIdRetry(unittest.TestCase):
    setUp = test_home.Home.setUp
    def test_lost_response_retry_same_id_no_duplicate(self):
        # Server saved, client never saw response, retries identical submit.
        for path, body in [
            ("/api/letters", {"body": "hi", "due": self.clock + 86400, "request_id": "letter-retry-1"}),
            ("/api/questions", {"body": "q?", "request_id": "question-retry1"}),
            ("/api/wish-list", {"body": "wish", "request_id": "wish-retry-001"}),
            ("/api/hug", {"request_id": "hug-retry-0001"}),
            ("/api/interact", {"kind": "pat", "request_id": "pat-retry-0001"}),
        ]:
            r1 = self.a.post(path, json=body); r2 = self.a.post(path, json=body)
            self.assertEqual((r1.status_code, r2.status_code), (200, 200), path)
        from contextlib import closing
        with closing(test_home.main.connect()) as db:
            for table in ("letters", "questions", "wish_list"):
                self.assertEqual(db.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 1, table)
            self.assertEqual(db.execute("SELECT count(*) FROM interactions").fetchone()[0], 2)


class ChatDaySearch(unittest.TestCase):
    setUp = test_home.Home.setUp

    def send_at(self, ts, body):
        self.clock = ts
        r = self.a.post("/api/chat", data={"kind": "text", "body": body,
                                           "request_id": f"day-{ts}-{body[:6]}"})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def test_chat_by_day_and_days_index(self):
        from datetime import datetime, timedelta
        zone = test_home.main.zone
        d1 = datetime.fromtimestamp(self.clock, zone).date()
        d2 = d1 + timedelta(days=1)
        d3 = d1 + timedelta(days=2)
        day_name = lambda d: d.strftime("%Y-%m-%d")
        s1 = int(datetime(d1.year, d1.month, d1.day, tzinfo=zone).timestamp())
        s3 = int(datetime(d3.year, d3.month, d3.day, tzinfo=zone).timestamp())
        # Day 1: 4 messages, one at 23:59:59 boundary (same-second group included).
        m1 = [self.send_at(s1 + i * 10, f"d1-{i}") for i in range(3)]
        edge = self.send_at(s1 + 86399, "d1-edge")
        # Day 2 intentionally has no messages; Day 3 has 60 (spans paging).
        m3 = [self.send_at(s3 + i, f"d3-{i:02d}") for i in range(60)]
        # One message on Day 4 must never leak into Day 3 paging.
        leak = self.send_at(s3 + 86400 + 5, "d4-leak")

        days = self.a.get("/api/chat/days").json()["days"]
        self.assertEqual([(x["day"], x["count"]) for x in days],
                         [(day_name(d3 + timedelta(days=1)), 1),
                          (day_name(d3), 60), (day_name(d1), 4)])

        page1 = self.a.get(f"/api/chat?day={day_name(d1)}&limit=50").json()
        self.assertEqual([m["id"] for m in page1["messages"]],
                         [m["id"] for m in m1] + [edge["id"]])
        self.assertFalse(page1["has_more"])  # nothing earlier than day 1
        self.assertFalse(page1["day_more"])

        # Empty day still knows whether earlier history exists for upward scroll.
        p2 = self.a.get(f"/api/chat?day={day_name(d2)}&limit=50").json()
        self.assertEqual(p2["messages"], [])
        self.assertTrue(p2["has_more"])

        # Day 3 paginates within the day and never pulls Day 4's message.
        p3 = self.a.get(f"/api/chat?day={day_name(d3)}&limit=50").json()
        self.assertEqual(len(p3["messages"]), 50)
        self.assertTrue(p3["day_more"])
        self.assertTrue(p3["has_more"])
        rest = self.a.get(f"/api/chat?day={day_name(d3)}&after={p3['messages'][-1]['id']}&limit=50").json()
        self.assertEqual([m["body"] for m in rest["messages"]],
                         [f"d3-{i:02d}" for i in range(50, 60)])
        self.assertFalse(rest["day_more"])
        self.assertNotIn(leak["id"], [m["id"] for m in rest["messages"]])

        # Upward paging from Day 3 still reaches Day 1 via ordinary before=.
        older = self.a.get(f"/api/chat?before={p3['messages'][0]['id']}&limit=50").json()
        self.assertEqual(older["messages"][-1]["body"], "d1-edge")

        for bad in ("abc", "2026-02-30", "2026-1-5"):
            self.assertEqual(self.a.get(f"/api/chat?day={bad}").status_code, 400, bad)
        latest = self.a.get("/api/chat?limit=10").json()
        self.assertFalse(latest["day_more"])
        self.assertEqual(latest["messages"][-1]["body"], "d4-leak")


class ChatImageSearch(unittest.TestCase):
    setUp = test_home.Home.setUp

    def test_images_only_desc_and_paging(self):
        import io
        from PIL import Image
        ids = []
        for i in range(5):
            buf = io.BytesIO()
            Image.new("RGB", (20 + i, 20), (200, 100 + i, 80)).save(buf, format="JPEG")
            r = self.a.post("/api/chat", data={"kind": "image", "request_id": f"image-{i:04d}-test"},
                            files={"file": ("p.jpg", buf.getvalue(), "image/jpeg")})
            self.assertEqual(r.status_code, 200, r.text)
            ids.append(r.json()["id"])
            if i == 0:
                self.b.post("/api/chat", data={"kind": "text", "body": "纯文字", "request_id": "text-0001-test"})
        page = self.a.get("/api/chat/images?limit=3").json()
        self.assertEqual([m["id"] for m in page["messages"]], ids[-3:][::-1])
        self.assertTrue(page["has_more"])
        last = page["messages"][-1]
        rest = self.a.get(f"/api/chat/images?limit=3&before={last['created']}&before_id={last['id']}").json()
        self.assertEqual([m["id"] for m in rest["messages"]], ids[:-3][::-1])
        self.assertFalse(rest["has_more"])
        self.assertTrue(all(m["kind"] == "image" for m in page["messages"] + rest["messages"]))

        # Highest id with oldest timestamp must sort by date, not insertion id.
        self.clock -= 3600
        buf = io.BytesIO()
        Image.new("RGB", (30, 30), (10, 20, 30)).save(buf, format="JPEG")
        r = self.a.post("/api/chat", data={"kind": "image", "request_id": "image-oldts-test"},
                        files={"file": ("o.jpg", buf.getvalue(), "image/jpeg")})
        oldest_id = r.json()["id"]
        allp = self.a.get("/api/chat/images?limit=50").json()["messages"]
        self.assertEqual(allp[-1]["id"], oldest_id)
        self.assertEqual(allp[0]["created"], max(x["created"] for x in allp))

    def test_images_over_90_same_second_paging(self):
        import io
        from PIL import Image
        self.clock = 1781000000  # fixed second: forces (created, id) tie-breaking
        ids = []
        for i in range(205):
            if i % 17 == 0:  # interleave non-image messages that must not appear
                self.a.post("/api/chat", data={"kind": "text", "body": f"t{i}",
                                               "request_id": f"mixed-t-{i:04d}-x"})
            buf = io.BytesIO()
            Image.new("RGB", (6, 6), (i % 255, 80, 120)).save(buf, format="JPEG")
            r = self.a.post("/api/chat", data={"kind": "image", "request_id": f"img90-{i:04d}-abcd"},
                            files={"file": ("p.jpg", buf.getvalue(), "image/jpeg")})
            self.assertEqual(r.status_code, 200, r.text)
            ids.append(r.json()["id"])
        expected = sorted(ids, reverse=True)
        got = []
        cursor = None
        while True:
            url = "/api/chat/images?limit=90"
            if cursor:
                url += f"&before={cursor['created']}&before_id={cursor['id']}"
            body = self.a.get(url).json()
            page = body["messages"]
            self.assertTrue(all(m["kind"] == "image" for m in page))
            self.assertTrue(all(x["created"] == 1781000000 for x in page))
            got.extend(m["id"] for m in page)
            if not body["has_more"]:
                self.assertEqual(len(page) <= 90, True)
                break
            self.assertEqual(len(page), 90)
            cursor = page[-1]
        self.assertEqual(got, expected)
        self.assertEqual(len(set(got)), 205)
