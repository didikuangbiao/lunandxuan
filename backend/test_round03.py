"""Round-03 item 1: voice/gift must never report false success.

Two same-name, same-length, different-content WAVs are distinct
submissions. A lost-response retry of the identical snapshot reuses
its request_id and must store once / notify once. The same id with
different content is a 409 (draft kept client-side), never a silent
duplicate, and must not notify.
"""
import unittest
from contextlib import closing

import test_home

main = test_home.main


def wav(fill):
    # Same name/length, different bytes; only the RIFF signature is checked.
    return b"RIFF" + (100).to_bytes(4, "little") + b"WAVEfmt " + bytes([fill]) * 92


class KeepsakeFalseSuccess(unittest.TestCase):
    setUp = test_home.Home.setUp

    def post_voice(self, client, data, rid, kind="voice", **fields):
        return client.post(
            "/api/keepsakes",
            data={"kind": kind, "request_id": rid, **fields},
            files={"file": ("voice.wav", data, "audio/wav")},
        )

    def counts(self):
        with closing(main.connect()) as db:
            rows = db.execute("SELECT count(*) FROM keepsakes").fetchone()[0]
            voice_alerts = db.execute(
                "SELECT count(*) FROM alerts WHERE kind='voice'"
            ).fetchone()[0]
        return rows, voice_alerts

    def test_rerecord_same_name_same_length_both_retrievable(self):
        first, second = wav(1), wav(2)
        self.assertEqual(len(first), len(second))
        # First POST lands; its response is "lost". User re-records and
        # submits the new clip: a new snapshot id, so both must be kept.
        r1 = self.post_voice(self.a, first, "voice-snap-0001")
        self.assertEqual(r1.status_code, 200, r1.text)
        r2 = self.post_voice(self.a, second, "voice-snap-0002")
        self.assertEqual(r2.status_code, 200, r2.text)
        id1, id2 = r1.json()["id"], r2.json()["id"]
        self.assertNotEqual(id1, id2)
        # Each attachment is retrievable byte-for-byte, by recipient too.
        self.assertEqual(self.b.get(f"/api/keepsakes/{id1}").content, first)
        self.assertEqual(self.b.get(f"/api/keepsakes/{id2}").content, second)
        self.assertEqual(self.counts(), (2, 2))
        # Exact retries (same snapshot id + content) store/notify once.
        for data, rid, kid in ((first, "voice-snap-0001", id1),
                               (second, "voice-snap-0002", id2)):
            retry = self.post_voice(self.a, data, rid)
            self.assertEqual(retry.status_code, 200, retry.text)
            self.assertEqual(retry.json(), {"id": kid, "duplicate": True})
        self.assertEqual(self.counts(), (2, 2))

    def test_same_id_different_content_409_no_notify_draft_recoverable(self):
        first, second = wav(3), wav(4)
        r1 = self.post_voice(self.a, first, "voice-snap-0010")
        self.assertEqual(r1.status_code, 200, r1.text)
        # Same id, different attachment: conflict, nothing stored/notified.
        clash = self.post_voice(self.a, second, "voice-snap-0010")
        self.assertEqual(clash.status_code, 409, clash.text)
        self.assertEqual(self.counts(), (1, 1))
        # Draft was kept; resubmitting it under a fresh id succeeds and
        # both attachments remain retrievable.
        r2 = self.post_voice(self.a, second, "voice-snap-0011")
        self.assertEqual(r2.status_code, 200, r2.text)
        self.assertEqual(
            self.b.get(f"/api/keepsakes/{r1.json()['id']}").content, first)
        self.assertEqual(
            self.b.get(f"/api/keepsakes/{r2.json()['id']}").content, second)
        self.assertEqual(self.counts(), (2, 2))

    def test_same_id_changed_fields_409(self):
        data = wav(5)
        r1 = self.post_voice(self.a, data, "gift-snap-0001", kind="gift",
                             body="给你的", spot="沙发")
        self.assertEqual(r1.status_code, 200, r1.text)
        for fields in ({"body": "改过的", "spot": "沙发"},
                       {"body": "给你的", "spot": "窗台"},
                       {"body": "给你的", "spot": "沙发",
                        "due": self.clock + 3600}):
            clash = self.post_voice(self.a, data, "gift-snap-0001",
                                    kind="gift", **fields)
            self.assertEqual(clash.status_code, 409, (fields, clash.text))
        # Identical gift retry is a duplicate, not a second gift.
        retry = self.post_voice(self.a, data, "gift-snap-0001", kind="gift",
                                body="给你的", spot="沙发")
        self.assertEqual(retry.json(),
                         {"id": r1.json()["id"], "duplicate": True})
        rows, voice_alerts = self.counts()
        self.assertEqual((rows, voice_alerts), (1, 0))

    def test_rps_lost_response_retry_after_peer_played_no_new_round(self):
        mine = self.a.post("/api/rps", json={"choice": 0,
                                             "request_id": "rps-snap-0001"})
        self.assertEqual(mine.status_code, 200, mine.text)
        peer = self.b.post("/api/rps", json={"choice": 1,
                                             "request_id": "rps-snap-0002"})
        self.assertEqual(peer.status_code, 200, peer.text)
        self.assertEqual(mine.json()["round"], peer.json()["round"])
        # My response was lost; peer has since played. Retrying the same
        # snapshot must return the recorded round, not open a new one.
        retry = self.a.post("/api/rps", json={"choice": 0,
                                              "request_id": "rps-snap-0001"})
        self.assertEqual(retry.status_code, 200, retry.text)
        self.assertEqual(retry.json()["round"], mine.json()["round"])
        self.assertTrue(retry.json()["duplicate"])
        with closing(main.connect()) as db:
            self.assertEqual(
                db.execute("SELECT count(*) FROM rps").fetchone()[0], 2)
            self.assertEqual(
                db.execute("SELECT count(DISTINCT round) FROM rps")
                .fetchone()[0], 1)
            alerts = db.execute(
                "SELECT count(*) FROM alerts WHERE kind='rps'").fetchone()[0]
        self.assertEqual(alerts, 2)  # one per genuine play, retry adds none
        # Same id, different choice: conflict, still no new round.
        clash = self.a.post("/api/rps", json={"choice": 2,
                                              "request_id": "rps-snap-0001"})
        self.assertEqual(clash.status_code, 409, clash.text)
        with closing(main.connect()) as db:
            self.assertEqual(
                db.execute("SELECT count(*) FROM rps").fetchone()[0], 2)



class SnapshotCacheMeta(unittest.TestCase):
    """Round-03 item 2 (server side): snapshot completeness, paging
    boundary and deletion info must be explicit so the client cache
    can tell 'deleted' apart from 'older than the snapshot window'.
    """

    setUp = test_home.Home.setUp

    def state(self, client):
        return client.get("/api/state").json()

    def test_deletions_recorded_and_recreate_clears(self):
        a, b = self.a, self.b
        day = self.state(a)["today"]
        a.put(f"/api/diaries/{day}", data={"body": "唯一一篇"})
        state = self.state(a)
        self.assertTrue(state["pages"]["diaries"]["complete"])
        self.assertEqual(state["deletions"], [])
        a.delete(f"/api/diaries/{day}")
        state = self.state(b)  # other device sees the deletion info
        self.assertEqual(state["diaries"], [])
        self.assertTrue(state["pages"]["diaries"]["complete"])
        self.assertIn({"kind": "diaries", "key": f"{day}|1"},
                      state["deletions"])
        # Recreating the same day clears its deletion record.
        a.put(f"/api/diaries/{day}", data={"body": "重新写"})
        state = self.state(b)
        self.assertEqual(len(state["diaries"]), 1)
        self.assertNotIn({"kind": "diaries", "key": f"{day}|1"},
                         state["deletions"])

    def test_letter_recall_and_voice_delete_recorded(self):
        a, b = self.a, self.b
        letter = a.post("/api/letters", json={
            "body": "慢递", "due": self.clock + 86400}).json()
        voice = a.post(
            "/api/keepsakes", data={"kind": "voice"},
            files={"file": ("voice.wav", wav(9), "audio/wav")}).json()
        self.assertEqual(a.delete(f"/api/letters/{letter['id']}").status_code, 200)
        self.assertEqual(a.delete(f"/api/keepsakes/{voice['id']}").status_code, 200)
        deletions = self.state(b)["deletions"]
        self.assertIn({"kind": "letters", "key": str(letter["id"])}, deletions)
        self.assertIn({"kind": "keepsakes", "key": str(voice["id"])}, deletions)
        self.assertEqual(self.state(b)["letters"], [])
        self.assertEqual(self.state(b)["life"]["keepsakes"], [])

    def test_over_300_snapshot_boundary_and_history_cursor(self):
        from datetime import date, timedelta
        start = date(2026, 12, 28)
        with closing(main.connect()) as db, db:
            for i in range(305):
                db.execute(
                    "INSERT INTO diaries VALUES(1,?,?,NULL,NULL)",
                    ((start - timedelta(days=i)).isoformat(), f"d{i}"))
            for i in range(301):
                db.execute(
                    "INSERT INTO keepsakes(uid,kind,spot,body,at,due,mime,media)"
                    " VALUES(1,'voice','沙发','',?,?,'audio/wav',?)",
                    (self.clock, self.clock, wav(1)))
        state = self.state(self.a)
        self.assertEqual(len(state["diaries"]), 300)
        page = state["pages"]["diaries"]
        self.assertFalse(page["complete"])
        boundary_day = (start - timedelta(days=299)).isoformat()
        self.assertEqual(page["cursor"], f"{boundary_day}|1")
        self.assertEqual(page["floor"], f"{boundary_day}|98")
        # The boundary cursor pages exactly the remaining records.
        older = self.a.get(
            f"/api/history?kind=diaries&limit=100&cursor={page['cursor']}"
        ).json()
        self.assertEqual(len(older["items"]), 5)
        self.assertIsNone(older["next_cursor"])
        keepsakes_page = state["life"]["keepsakes_page"]
        self.assertEqual(len(state["life"]["keepsakes"]), 300)
        self.assertFalse(keepsakes_page["complete"])
        self.assertEqual(keepsakes_page["cursor"], "2")
        # Deleting the earliest diary (outside the window) is reported.
        earliest = (start - timedelta(days=304)).isoformat()
        self.a.delete(f"/api/diaries/{earliest}")
        state = self.state(self.b)
        self.assertIn({"kind": "diaries", "key": f"{earliest}|1"},
                      state["deletions"])
        self.assertFalse(state["pages"]["diaries"]["complete"])


if __name__ == "__main__":
    unittest.main()
