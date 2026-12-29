"""Atomic upgrade from the original one-session-per-role schema."""

from pathlib import Path


def initialize(db):
    schema = Path(__file__).with_name("schema.sql").read_text()
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("BEGIN IMMEDIATE")
    legacy = False
    if db.execute("PRAGMA user_version").fetchone()[0] == 0:
        legacy = bool(db.execute("PRAGMA table_info(sessions)").fetchall())
    if legacy:
        for name in ("forget_push", "recall_push", "seen_push", "schedule_push"):
            db.execute(f"DROP TRIGGER IF EXISTS {name}")
        db.execute("DROP INDEX IF EXISTS push_ready")
        db.execute("ALTER TABLE sessions RENAME TO previous_sessions")
        has_push = bool(db.execute("PRAGMA table_info(push_subscriptions)").fetchall())
        if has_push:
            for table in ("push_subscriptions", "push_jobs"):
                db.execute(f"ALTER TABLE {table} RENAME TO previous_{table}")
    # Add idempotency columns to pre-existing tables before schema.sql
    # creates their unique indexes (fresh tables get them from schema.sql).
    for table in ("capsules", "rps", "interactions", "letters", "questions",
                  "keepsakes", "wish_list", "chat_messages"):
        cols = [r[1] for r in db.execute(f"PRAGMA table_info({table})")]
        if cols and "client_id" not in cols:
            db.execute(f"ALTER TABLE {table} ADD COLUMN client_id TEXT")
    # executescript implicitly commits an existing transaction.
    import sqlite3

    statement = ""
    for line in schema.splitlines(True):
        statement += line
        if sqlite3.complete_statement(statement):
            db.execute(statement)
            statement = ""
    if statement.strip():
        raise RuntimeError("incomplete schema")
    rcols = [r[1] for r in db.execute("PRAGMA table_info(rps)")]
    if rcols and "round" not in rcols:
        db.execute("ALTER TABLE rps ADD COLUMN round INTEGER")
    if rcols:
        # Backfill legacy rows into sequential two-player rounds.
        rnd, seen = 0, set()
        for rid_, uid in db.execute(
            "SELECT id,uid FROM rps WHERE round IS NULL ORDER BY id"
        ).fetchall():
            if not seen or len(seen) >= 2 or uid in seen:
                rnd = db.execute(
                    "SELECT coalesce(max(round),0) FROM rps").fetchone()[0] + 1
                seen = set()
            db.execute("UPDATE rps SET round=? WHERE id=?", (rnd, rid_))
            seen.add(uid)
    ccols = [r[1] for r in db.execute("PRAGMA table_info(chat_messages)")]
    if ccols and "duration_ms" not in ccols:
        # Nullable: legacy voice rows keep NULL and the client backfills
        # the displayed seconds locally; stored audio is never touched.
        db.execute("ALTER TABLE chat_messages ADD COLUMN duration_ms INTEGER")
    cols = [r[1] for r in db.execute("PRAGMA table_info(keepsakes)")]
    if cols and "transcript" not in cols:
        db.execute("ALTER TABLE keepsakes ADD COLUMN transcript TEXT")
    ucols = [r[1] for r in db.execute("PRAGMA table_info(users)")]
    if ucols and "city" not in ucols:
        db.execute("ALTER TABLE users ADD COLUMN city TEXT")
    if ucols and "outfit" not in ucols:
        db.execute("ALTER TABLE users ADD COLUMN outfit TEXT")
    if ucols and "last_seen" not in ucols:
        db.execute("ALTER TABLE users ADD COLUMN last_seen INTEGER")
    if ucols and "chat_theme" not in ucols:
        db.execute("ALTER TABLE users ADD COLUMN chat_theme TEXT")
    if ucols and "chat_theme_rev" not in ucols:
        db.execute("ALTER TABLE users ADD COLUMN chat_theme_rev INTEGER DEFAULT 0")
    if legacy:
        db.execute("""INSERT INTO sessions(hash,uid,expires,label)
            SELECT hash,uid,expires,'原登录设备' FROM previous_sessions""")
        if has_push:
            db.execute("""INSERT INTO push_subscriptions(device,uid,endpoint,subscription)
                SELECT s.id,p.uid,p.endpoint,p.subscription FROM previous_push_subscriptions p
                JOIN sessions s USING(uid) WHERE s.expires>unixepoch()""")
            db.execute("""INSERT INTO push_jobs(id,device,uid,kind,letter_id,due,ready,attempts)
                SELECT j.id,p.device,j.uid,j.kind,j.letter_id,j.due,j.ready,j.attempts
                FROM previous_push_jobs j JOIN push_subscriptions p USING(uid)""")
            db.execute("DROP TABLE previous_push_jobs")
            db.execute("DROP TABLE previous_push_subscriptions")
        db.execute("DROP TABLE previous_sessions")
    db.execute("PRAGMA user_version=2")
    db.commit()
