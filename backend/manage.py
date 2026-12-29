"""Private space administration. Run inside the API container."""

import argparse
import hashlib
import json
import os
import sqlite3
import tempfile
import time
import zipfile
from contextlib import closing
from pathlib import Path

import accounts
import main
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes


def backup(target, key):
    target = Path(target)
    with tempfile.TemporaryDirectory(dir=main.dbfile.parent) as tmp:
        copy = Path(tmp) / "home.sqlite"
        with closing(main.connect()) as src, closing(sqlite3.connect(copy)) as dst:
            src.backup(dst)
            dst.execute("PRAGMA secure_delete=ON")
            for table in ("accounts", "credentials", "requests", "limits", "alerts"):
                dst.execute("DELETE FROM " + table)
            dst.execute("DELETE FROM sessions")
            dst.execute("DELETE FROM invites")
            dst.execute("DELETE FROM push_subscriptions")
            dst.execute("DELETE FROM push_jobs")
            dst.commit()
            dst.execute("VACUUM")
        nonce = os.urandom(12)
        enc = Cipher(algorithms.AES(key), modes.GCM(nonce)).encryptor()
        partial = target.with_suffix(".partial")
        with copy.open("rb") as source, partial.open("wb") as out:
            out.write(nonce)
            while block := source.read(1024**2):
                out.write(enc.update(block))
            out.write(enc.finalize() + enc.tag)
        partial.replace(target)


def restore(source, key, target):
    target = Path(target)
    if target.exists():
        raise FileExistsError(target)
    with open(source, "rb") as src:
        fd, tmp_name = tempfile.mkstemp(dir=target.parent)
        try:
            with os.fdopen(fd, "wb") as tmp:
                nonce = src.read(12)
                size = src.seek(-16, 2) - 12
                dec = Cipher(algorithms.AES(key), modes.GCM(nonce, src.read(16))).decryptor()
                src.seek(12)
                while size > 0:
                    buf = src.read(min(size, 1024**2))
                    if not buf:
                        raise ValueError("文件不完整")
                    tmp.write(dec.update(buf))
                    size -= len(buf)
                tmp.write(dec.finalize())
            with closing(sqlite3.connect(tmp_name)) as db:
                if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise ValueError("校验失败")
            os.link(tmp_name, target)
        finally:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)


# Business records only. Login credentials and delivery state are never
# exported: accounts, credentials, sessions, invites, requests, limits,
# alerts, push_subscriptions, push_jobs.
EXPORT_TABLES = [
    "users", "couples", "moods", "questions", "answers", "letters",
    "interactions", "favorites", "room", "frames", "drawings", "strokes",
    "bedtime", "nights", "comforts", "pulses", "wishes", "cottage",
    "decorations", "care", "flowers", "capsules", "rps", "wish_list",
]
EXCLUDED_TABLES = [
    "accounts", "credentials", "sessions", "invites", "requests",
    "limits", "alerts", "push_subscriptions", "push_jobs",
]


def export(target):
    """Admin-only white-box export (CLI inside the container, not an API).

    Includes not-yet-due capsules/letters/keepsakes in full; never expose
    this file through a user-facing route.
    """
    manifest = {"tables": {}, "attachments": {}, "excluded": EXCLUDED_TABLES}
    with closing(main.connect()) as db, zipfile.ZipFile(target, "x") as out:
        db.execute("BEGIN")

        def dump(name, records):
            manifest["tables"][name] = len(records)
            out.writestr(name + ".json", json.dumps(records, ensure_ascii=False))

        def attachment(name, blob):
            manifest["attachments"][name] = hashlib.sha256(blob).hexdigest()
            out.writestr(name, blob)

        for table in EXPORT_TABLES:
            dump(table, [dict(r) for r in db.execute("SELECT * FROM " + table)])
        for table in ("keepsakes", "chat_messages"):
            records = []
            for row in db.execute("SELECT * FROM " + table):
                record = dict(row)
                media = record.pop("media")
                if media:
                    ext = (record.get("mime") or "bin").split("/")[-1]
                    record["file"] = f"{table}/{row['id']}.{ext}"
                    attachment(record["file"], media)
                records.append(record)
            dump(table, records)
        entries = []
        for row in db.execute("SELECT * FROM diaries"):
            record = dict(row)
            image = record.pop("image")
            if image:
                attachment(record["photo"] + ".jpg", image)
            entries.append(record)
        dump("diaries", entries)
        out.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "command",
        choices=["recover", "invite", "backup", "restore", "export", "schedule"],
    )
    parser.add_argument("args", nargs="*")
    command, args = vars(parser.parse_args()).values()
    if command == "recover":
        with closing(main.connect()) as db, db:
            print(accounts.admin_token(db, int(args[0]), main.now()))
    elif command == "invite":
        uid = int(args[0])
        if uid not in (1, 2):
            parser.error("角色只能为 1 或 2")
        print(os.environ["ORIGIN"].rstrip("/") + "/#invite=" + main.invite(uid))
    elif command == "export":
        export(*args)
    else:
        key = bytes.fromhex(Path(os.environ["BACKUP_KEY_FILE"]).read_text().strip())
        if command == "restore":
            restore(args[0], key, args[1])
        elif command == "backup":
            backup(args[0], key)
        else:
            folder = Path("/backups")
            while True:
                backup(folder / time.strftime("home-%Y%m%d-%H%M%S.enc"), key)
                for old in sorted(folder.glob("home-*.enc"))[:-7]:
                    old.unlink()
                time.sleep(86400)
