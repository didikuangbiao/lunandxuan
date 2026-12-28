"""Private Web Push outbox. No network or permissions without explicit opt-in."""

import asyncio
import base64
import json
import logging
import os
import re
from contextlib import closing
from pathlib import Path

from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from pydantic import BaseModel, Field

log = logging.getLogger(__name__)
# Only known Web Push services. Do not forward requests to client-chosen hosts.
ENDPOINT = re.compile(
    r"https://(?:web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|"
    r"(?:[a-z0-9-]+\.)*notify\.windows\.com)/[a-zA-Z0-9._~:/?&=%+-]+"
)


class BrowserKeys(BaseModel):
    p256dh: str = Field(pattern=r"^[\w-]{87}=?$", max_length=88)
    auth: str = Field(pattern=r"^[\w-]{22}(==)?$", max_length=24)


class Subscription(BaseModel):
    endpoint: str = Field(max_length=2048)
    keys: BrowserKeys


class Transport:
    def __init__(self, path, subject):
        from py_vapid import Vapid

        # Read only. Vapid.from_file can create a missing key.
        self.signer = Vapid.from_pem(Path(path).read_bytes())
        raw = self.signer.public_key.public_bytes(
            Encoding.X962, PublicFormat.UncompressedPoint
        )
        if len(raw) != 65 or not subject.startswith(("https://", "mailto:")):
            raise ValueError("Invalid Web Push configuration")
        self.public = base64.urlsafe_b64encode(raw).decode().rstrip("=")
        self.subject = subject

    def __call__(self, subscription, payload):
        import requests
        from pywebpush import WebPushException, webpush

        if not ENDPOINT.fullmatch(subscription["endpoint"]):
            return 410
        with requests.Session() as session:
            session.max_redirects = 0
            session.trust_env = False
            try:
                return webpush(
                    subscription_info=subscription,
                    data=json.dumps(payload),
                    vapid_private_key=self.signer,
                    vapid_claims={"sub": self.subject},
                    requests_session=session,
                    ttl=3600,
                    timeout=8,
                    headers={"Urgency": "high"},
                ).status_code
            except WebPushException as exc:
                return exc.response.status_code if exc.response is not None else 503


def configured():
    if os.getenv("WEB_PUSH_ENABLED") != "1":
        return None
    try:
        return Transport(os.environ["VAPID_PRIVATE_FILE"], os.environ["VAPID_SUBJECT"])
    except Exception:  # noqa: BLE001 - isolate vendor errors without logging credentials
        log.warning("Web Push unavailable; check server settings")
        return None


def subscribe(db, uid, data, stamp, device):
    old = db.execute(
        "SELECT endpoint FROM push_subscriptions WHERE device=?", (device,)
    ).fetchone()
    if old and old[0] == data.endpoint:
        db.execute(
            "UPDATE push_subscriptions SET subscription=? WHERE device=?",
            (data.model_dump_json(), device),
        )
        return
    db.execute(
        "DELETE FROM push_subscriptions WHERE device=? OR endpoint=?",
        (device, data.endpoint),
    )
    db.execute(
        "INSERT INTO push_subscriptions VALUES(?,?,?,?)",
        (device, uid, data.endpoint, data.model_dump_json()),
    )
    db.execute(
        """INSERT INTO push_jobs(device,uid,kind,letter_id,due,ready)
        SELECT ?,?, 'letter', id,due,due FROM letters WHERE uid!=? AND due>? AND seen=0""",
        (device, uid, uid, stamp),
    )


def enqueue_throttled(db, sender, kind, stamp, item=None, window=3):
    """Enqueue a push unless the recipient got the same kind within `window`.

    Throttling applies to the notification only, never to the content write.
    State lives in the alerts table (server clock), so it is isolated per
    database and survives restarts. Returns True when enqueued.
    """
    if db.execute(
        "SELECT 1 FROM alerts WHERE uid=? AND kind=? AND at>?",
        (3 - sender, kind, stamp - window),
    ).fetchone():
        return False
    enqueue(db, sender, kind, stamp, item)
    return True


def notify(db, uid, kind, stamp, item=None, exclude=0):
    alert = db.execute(
        "INSERT INTO alerts(uid,kind,at,item) VALUES(?,?,?,?)", (uid, kind, stamp, item)
    ).lastrowid
    db.execute(
        """INSERT INTO push_jobs(device,uid,kind,due,ready,alert)
        SELECT device,uid,?,?,?,? FROM push_subscriptions WHERE uid=? AND device!=?""",
        (kind, stamp, stamp, alert, uid, exclude),
    )


def enqueue(db, sender, kind, stamp, item=None):
    notify(db, 3 - sender, kind, stamp, item)


def expire_capsules(db, stamp):
    """Server-side capsule-due notification; never depends on a page open."""
    opened = 0
    for cap in db.execute(
        "SELECT id,uid FROM capsules WHERE due<=? AND opened=0", (stamp,)
    ).fetchall():
        if db.execute(
            "UPDATE capsules SET opened=1 WHERE id=? AND opened=0", (cap["id"],)
        ).rowcount:
            notify(db, 3 - cap["uid"], "capsule", stamp, "c" + str(cap["id"]))
            opened += 1
    return opened


def dispatch(connect, clock, send):
    """Claim one job with a lease. Never hold the write lock during HTTP."""
    stamp = clock()
    with closing(connect()) as db, db:
        expire_capsules(db, stamp)
        if not db.execute(
            "SELECT 1 FROM push_jobs WHERE ready<=? LIMIT 1", (stamp,)
        ).fetchone():
            return False
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            """DELETE FROM push_subscriptions WHERE device NOT IN
            (SELECT id FROM sessions WHERE expires>?)""",
            (stamp,),
        )
        db.execute("DELETE FROM push_jobs WHERE due<?", (stamp - 86400,))
        job = db.execute(
            """UPDATE push_jobs SET ready=?,attempts=attempts+1 WHERE id=(
            SELECT id FROM push_jobs WHERE ready<=? AND due<=? ORDER BY ready,id LIMIT 1)
            RETURNING *""",
            (stamp + 90, stamp, stamp),
        ).fetchone()
        if not job:
            return False
        if (
            job["kind"] not in ("login", "assist")
            and db.execute(
                "SELECT 1 FROM nights WHERE uid=? AND ((start<=? AND wake>?) OR (start<=? AND wake>?))",
                (job["uid"], stamp, stamp, job["due"], job["due"]),
            ).fetchone()
        ):
            db.execute("DELETE FROM push_jobs WHERE id=?", (job["id"],))
            return True
        sub = db.execute(
            "SELECT subscription FROM push_subscriptions WHERE device=?",
            (job["device"],),
        ).fetchone()
        if not sub:
            db.execute("DELETE FROM push_jobs WHERE id=?", (job["id"],))
            return True
    try:
        status = send(json.loads(sub[0]), {"kind": job["kind"], "id": job["id"]})
    except Exception:  # noqa: BLE001 - isolate vendor errors without logging credentials
        # Provider exceptions may contain private endpoints. Do not log them.
        status = 503
    with closing(connect()) as db, db:
        if status in (404, 410):
            db.execute(
                "DELETE FROM push_subscriptions WHERE device=? AND subscription=?",
                (job["device"], sub[0]),
            )
        elif (status in (408, 429) or status >= 500) and job["attempts"] < 6:
            delay = (5, 30, 120, 600, 1800)[job["attempts"] - 1]
            db.execute(
                "UPDATE push_jobs SET ready=? WHERE id=?", (clock() + delay, job["id"])
            )
        else:
            db.execute("DELETE FROM push_jobs WHERE id=?", (job["id"],))
            if not 200 <= status < 300:
                log.warning("Push not accepted (status %s)", status)
    return True


async def worker(connect, clock, send):
    while True:
        try:
            if await asyncio.to_thread(dispatch, connect, clock, send):
                continue
        except Exception:  # noqa: BLE001 - isolate vendor errors without logging credentials
            log.warning("Push queue unavailable, retrying")
        await asyncio.sleep(1)


async def capsule_worker(connect, clock):
    """Runs even when Web Push transport is unconfigured."""
    while True:
        try:
            with closing(connect()) as db, db:
                expire_capsules(db, clock())
        except Exception:  # noqa: BLE001
            log.warning("Capsule expiry unavailable, retrying")
        await asyncio.sleep(30)
