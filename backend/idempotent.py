"""Client request-id idempotency for content writes.

A retry of the same submission carries the same request_id and must not
create a second record. Distinct submissions carry distinct ids and are
never dropped, however close together they arrive. Push throttling is a
separate concern (see push.enqueue_throttled) and never blocks a write.
"""

import re

from fastapi import HTTPException

_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{7,63}$")


def request_id(value):
    """Validate an optional client request id; None means no dedupe."""
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not _PATTERN.fullmatch(value):
        raise HTTPException(400, "请求标识无效，请重试")
    return value


def existing(db, table, uid, client_id):
    if client_id is None:
        return None
    return db.execute(
        f"SELECT * FROM {table} WHERE uid=? AND client_id=?", (uid, client_id)
    ).fetchone()
