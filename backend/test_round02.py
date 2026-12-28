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
