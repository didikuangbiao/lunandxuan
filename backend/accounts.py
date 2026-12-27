"""Private account credentials and device-bound approvals."""

import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
from contextlib import closing
from urllib.parse import urlsplit

import push
import qrcode
import webauthn as wa
from fastapi import Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from webauthn.helpers import bytes_to_base64url
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)


def require(ok, msg="请求已失效，请重新操作", status=400):
    if not ok:
        raise HTTPException(status, msg)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def phone(value):
    value = value.strip().removeprefix("+86")
    require(re.fullmatch(r"1[3-9][0-9]{9}", value), "请输入 11 位中国大陆手机号")
    return value


def password(value, salt):
    return hashlib.scrypt(
        value.encode(), salt=salt, n=2**17, r=8, p=1, maxmem=192 * 1024 * 1024
    ).hex()


def encode(value):
    require(10 <= len(value) <= 128 and value.strip(), "密码需为 10 至 128 个字符")
    salt = secrets.token_bytes(16)
    return salt.hex() + ":" + password(value, salt)


def verify(row, value):
    salt, expected = row["password"].split(":") if row else ("00" * 16, "")
    require(
        hmac.compare_digest(password(value, bytes.fromhex(salt)), expected),
        "账号或密码不正确",
        403,
    )


def device_name(request):
    ua = request.headers.get("user-agent", "")
    system = next(
        (
            v
            for v in ["iPhone", "iPad", "Android", "Windows", "Mac", "Linux"]
            if v in ua
        ),
        "其他设备",
    )
    browser = next(
        (v for v in ["Edg", "Firefox", "Chrome", "Safari"] if v in ua), "浏览器"
    )
    return system + " · " + browser


def issue(db, uid, request, response, stamp):
    db.execute(
        "DELETE FROM sessions WHERE hash=? OR expires<=?",
        (digest(request.cookies.get("home", "")), stamp),
    )
    token = secrets.token_urlsafe(32)
    age = 180 * 86400
    id = db.execute(
        "INSERT INTO sessions(hash,uid,expires,label,active) VALUES(?,?,?,?,?)",
        (digest(token), uid, stamp + age, device_name(request), stamp),
    ).lastrowid
    if db.execute("SELECT 1 FROM sessions WHERE uid=? AND id!=?", (uid, id)).fetchone():
        push.notify(db, uid, "login", stamp, exclude=id)
    response.set_cookie(
        "home",
        token,
        max_age=age,
        httponly=True,
        secure=os.getenv("LOCAL_HTTP") != "1",
        samesite="lax",
    )


def admin_token(db, uid, stamp):
    require(
        db.execute("SELECT 1 FROM accounts WHERE uid=?", (uid,)).fetchone(),
        "未绑定，请使用邀请",
    )
    token = secrets.token_urlsafe()
    db.execute("DELETE FROM requests WHERE uid=? AND kind='admin'", (uid,))
    db.execute(
        "INSERT INTO requests(id,kind,uid,expires) VALUES(?,'admin',?,?)",
        (digest(token), uid, stamp + 900),
    )
    return token


class Form(BaseModel):
    phone: str = Field("", max_length=24)
    password: str = Field("", max_length=128)
    new: str = Field("", max_length=128)
    code: str = Field("", max_length=128)
    id: str = Field("", max_length=2048)
    label: str = Field("", max_length=32)
    credential: dict | None = None


def throttle(db, key, stamp, cap=12):
    db.execute("DELETE FROM limits WHERE until<=?", (stamp,))
    count = db.execute(
        """INSERT INTO limits(key,until) VALUES(?,?)
        ON CONFLICT(key) DO UPDATE SET n=n+1 RETURNING n""",
        (digest(key), stamp + 300),
    ).fetchone()[0]
    db.commit()
    require(count <= cap, "操作过于频繁，请稍后再试", 429)


def register(app, auth, connect, now):
    def guest(request: Request):
        with closing(connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            yield db

    public_db = Depends(guest)

    def account(db, uid):
        return db.execute("SELECT * FROM accounts WHERE uid=?", (uid,)).fetchone()

    @app.post("/api/account/login")
    def login(f: Form, request: Request, response: Response, db=public_db):
        key = digest(phone(f.phone))
        row = db.execute("SELECT * FROM accounts WHERE phone=?", (key,)).fetchone()
        verify(row, f.password)
        issue(db, row["uid"], request, response, now())

    @app.get("/api/account")
    def info(request: Request, user=auth):
        db, u = user
        row = account(db, u)

        def rows(sql, *args):
            return [dict(x) for x in db.execute(sql, args)]

        return {
            "tail": row["tail"] if row else None,
            "devices": rows(
                "SELECT id,label,active,id=? AS current FROM sessions WHERE uid=? AND expires>? ORDER BY active DESC",
                request.state.device,
                u,
                now(),
            ),
            "keys": rows("SELECT id,label FROM credentials WHERE uid=?", u),
            "pending": rows(
                "SELECT id,label,expires FROM requests WHERE kind='assist' AND uid=? AND expires>? AND approved=0",
                3 - u,
                now(),
            ),
        }

    @app.post("/api/account/bind")
    def bind(f: Form, request: Request, user=auth):
        db, u = user
        num = phone(f.phone)
        require(
            not account(db, u)
            and not db.execute(
                "SELECT 1 FROM accounts WHERE phone=?", (digest(num),)
            ).fetchone(),
            "绑定未完成，请检查账号",
            409,
        )
        code = secrets.token_urlsafe(24)
        db.execute(
            "INSERT INTO accounts VALUES(?,?,?,?,?)",
            (u, digest(num), num[-4:], encode(f.new), digest(code)),
        )
        db.execute("DELETE FROM invites WHERE uid=?", (u,))
        return {"recovery": code}

    @app.post("/api/account/change")
    def change(f: Form, request: Request, user=auth):
        db, u = user
        verify(account(db, u), f.password)
        db.execute("UPDATE accounts SET password=? WHERE uid=?", (encode(f.new), u))
        db.execute(
            "DELETE FROM requests WHERE uid=? OR device IN (SELECT id FROM sessions WHERE uid=?)",
            (u, u),
        )

    @app.post("/api/account/rotate")
    def rotate(f: Form, user=auth):
        db, u = user
        verify(account(db, u), f.password)
        code = secrets.token_urlsafe(24)
        db.execute("UPDATE accounts SET recovery=? WHERE uid=?", (digest(code), u))
        return {"recovery": code}

    @app.post("/api/account/revoke")
    def revoke(f: Form, request: Request, user=auth):
        db, u = user
        verify(account(db, u), f.password)
        db.execute(
            "DELETE FROM sessions WHERE uid=? AND id!=? AND (?='others' OR id=?)",
            (u, request.state.device, f.id, f.id),
        )

    @app.post("/api/account/read")
    def seen(f: Form, user=auth):
        db, u = user
        db.execute("DELETE FROM alerts WHERE uid=? AND id=?", (u, f.id))

    def start(db, kind, request, uid=None, proof=None, device=None, seconds=180):
        secret = secrets.token_urlsafe(32)
        key = secrets.token_urlsafe(24)
        db.execute("DELETE FROM requests WHERE expires<=?", (now(),))
        db.execute(
            """INSERT INTO requests(id,kind,uid,owner,proof,label,expires,device)
           VALUES(?,?,?,?,?,?,?,?)""",
            (
                key,
                kind,
                uid,
                digest(secret),
                proof,
                device_name(request),
                now() + seconds,
                device,
            ),
        )
        return {"id": key, "code": secret}

    def pending(db, f, kind):
        row = db.execute(
            "SELECT * FROM requests WHERE id=? AND expires>? AND kind=?",
            (f.id, now(), kind),
        ).fetchone()
        require(row and hmac.compare_digest(row["owner"], digest(f.code)))
        return row

    @app.post("/api/account/qr")
    def qr(request: Request, db=public_db):
        ticket = start(db, "qr", request)
        png = io.BytesIO()
        qrcode.make("day-login:" + ticket["id"]).save(png, format="PNG")
        return dict(**ticket, image=base64.b64encode(png.getvalue()).decode())

    @app.post("/api/account/scan")
    def scan(f: Form, user=auth):
        db, _u = user
        row = db.execute(
            "SELECT label FROM requests WHERE id=? AND kind='qr' AND approved=0 AND expires>?",
            (f.id, now()),
        ).fetchone()
        require(row)
        return {"label": row[0]}

    @app.post("/api/account/approve-qr")
    def approve(f: Form, request: Request, user=auth):
        db, u = user
        require(account(db, u), "请先绑定手机号")
        require(
            db.execute(
                """UPDATE requests SET approved=1,uid=?,device=? WHERE id=?
          AND kind='qr' AND approved=0 AND expires>?""",
                (u, request.state.device, f.id, now()),
            ).rowcount
        )

    @app.post("/api/account/exchange")
    def exchange(f: Form, request: Request, response: Response, db=public_db):
        row = pending(db, f, "qr")
        if row["approved"]:
            require(
                db.execute(
                    "SELECT 1 FROM sessions WHERE id=? AND uid=? AND expires>?",
                    (row["device"], row["uid"], now()),
                ).fetchone()
            )
        if not row["approved"]:
            return {"waiting": True}
        db.execute("DELETE FROM requests WHERE id=?", (f.id,))
        issue(db, row["uid"], request, response, now())
        return {"waiting": False}

    @app.post("/api/account/cancel")
    def cancel(f: Form, db=public_db):
        db.execute(
            "DELETE FROM requests WHERE id=? AND owner=?", (f.id, digest(f.code))
        )

    @app.post("/api/account/assist")
    def assist(f: Form, request: Request, db=public_db):
        row = db.execute(
            "SELECT uid FROM accounts WHERE phone=?", (digest(phone(f.phone)),)
        ).fetchone()
        code = f"{secrets.randbelow(1000000):06d}"
        uid = row[0] if row else None
        ticket = start(db, "assist", request, uid, digest(code), seconds=600)
        if uid:
            push.notify(db, 3 - uid, "assist", now(), ticket["id"])
        return dict(**ticket, pin=code)

    @app.post("/api/account/decision")
    def decision(f: Form, request: Request, user=auth):
        db, u = user
        if f.label == "reject":
            db.execute(
                "DELETE FROM requests WHERE id=? AND kind='assist' AND uid=? AND approved=0",
                (f.id, 3 - u),
            )
            return
        verify(account(db, u), f.password)
        require(
            db.execute(
                """UPDATE requests SET approved=1,device=? WHERE id=? AND uid=? AND kind='assist'
            AND approved=0 AND proof=? AND expires>?""",
                (request.state.device, f.id, 3 - u, digest(f.code), now()),
            ).rowcount,
            "核对码不匹配或申请已失效",
        )

    @app.post("/api/account/recover")
    def recover(f: Form, request: Request, response: Response, db=public_db):
        row = db.execute(
            "SELECT * FROM accounts WHERE phone=?", (digest(phone(f.phone)),)
        ).fetchone()
        if f.label == "assist":
            ticket = pending(db, f, "assist")
            if ticket["approved"]:
                require(
                    db.execute(
                        "SELECT 1 FROM sessions WHERE id=? AND expires>?",
                        (ticket["device"], now()),
                    ).fetchone()
                )
            require(
                ticket["approved"] and row and ticket["uid"] == row["uid"],
                "请等待对方确认",
            )
        elif f.label == "admin":
            require(
                row
                and db.execute(
                    "SELECT 1 FROM requests WHERE kind='admin' AND id=? AND uid=? AND expires>?",
                    (digest(f.code), row["uid"], now()),
                ).fetchone()
            )
        else:
            require(
                row and hmac.compare_digest(row["recovery"], digest(f.code)),
                "账号或恢复码无效",
            )
        u = row["uid"]
        code = secrets.token_urlsafe(24)
        db.execute(
            "UPDATE accounts SET password=?,recovery=? WHERE uid=?",
            (encode(f.new), digest(code), u),
        )
        db.execute(
            "DELETE FROM requests WHERE uid=? OR device IN (SELECT id FROM sessions WHERE uid=?)",
            (u, u),
        )
        for table in ("sessions", "credentials", "invites"):
            db.execute("DELETE FROM " + table + " WHERE uid=?", (u,))
        issue(db, u, request, response, now())
        return {"recovery": code}

    def origin(request):
        site = os.getenv("ORIGIN", "").rstrip("/")
        if os.getenv("LOCAL_HTTP") == "1" and request.url.hostname in (
            "localhost",
            "127.0.0.1",
        ):
            site = str(request.base_url).rstrip("/")
        require(
            site.startswith(("https://", "http://localhost:")),
            "请通过正式网址或 localhost 使用通行密钥",
        )
        return site, urlsplit(site).hostname

    @app.post("/api/account/key-options")
    def key_options(f: Form, request: Request, user=auth):
        db, u = user
        verify(account(db, u), f.password)
        _, rp = origin(request)
        options = wa.generate_registration_options(
            rp_id=rp,
            rp_name="同一天",
            user_name="小熊" if u == 1 else "小兔",
            user_id=hashlib.sha256(f"{rp}/{u}".encode()).digest(),
            authenticator_selection=AuthenticatorSelectionCriteria(
                resident_key=ResidentKeyRequirement.REQUIRED,
                user_verification=UserVerificationRequirement.REQUIRED,
            ),
        )
        ticket = start(
            db, "create", request, u, options.challenge, request.state.device
        )
        return dict(**ticket, options=json.loads(wa.options_to_json(options)))

    @app.post("/api/account/add-key")
    def add_key(f: Form, request: Request, user=auth):
        db, u = user
        ticket = pending(db, f, "create")
        require(ticket["device"] == request.state.device and ticket["uid"] == u)
        site, rp = origin(request)
        try:
            result = wa.verify_registration_response(
                credential=f.credential,
                expected_challenge=ticket["proof"],
                expected_rp_id=rp,
                expected_origin=site,
                require_user_verification=True,
            )
        except Exception:  # noqa: BLE001 - never disclose authenticator payloads
            raise HTTPException(400, "无法验证通行密钥") from None
        db.execute("DELETE FROM requests WHERE id=?", (f.id,))
        require(
            db.execute(
                "INSERT OR IGNORE INTO credentials VALUES(?,?,?,?,?)",
                (
                    bytes_to_base64url(result.credential_id),
                    u,
                    f.label.strip() or device_name(request),
                    result.credential_public_key,
                    result.sign_count,
                ),
            ).rowcount,
            "密钥已存在",
        )

    @app.post("/api/account/remove-key")
    def remove_key(f: Form, user=auth):
        db, u = user
        verify(account(db, u), f.password)
        db.execute("DELETE FROM credentials WHERE uid=? AND id=?", (u, f.id))

    @app.post("/api/account/sign-options")
    def sign_options(request: Request, db=public_db):
        _, rp = origin(request)
        options = wa.generate_authentication_options(
            rp_id=rp, user_verification=UserVerificationRequirement.REQUIRED
        )
        ticket = start(db, "sign", request, proof=options.challenge)
        return dict(**ticket, options=json.loads(wa.options_to_json(options)))

    @app.post("/api/account/sign")
    def sign(f: Form, request: Request, response: Response, db=public_db):
        ticket = pending(db, f, "sign")
        site, rp = origin(request)
        key = (f.credential or {}).get("id")
        require(isinstance(key, str))
        row = db.execute("SELECT * FROM credentials WHERE id=?", (key,)).fetchone()
        require(row, "密钥无效，请用密码登录")
        try:
            result = wa.verify_authentication_response(
                credential=f.credential,
                expected_challenge=ticket["proof"],
                expected_rp_id=rp,
                expected_origin=site,
                credential_public_key=row["public"],
                credential_current_sign_count=row["counter"],
                require_user_verification=True,
            )
        except Exception:  # noqa: BLE001 - never disclose authenticator payloads
            raise HTTPException(400, "通行密钥验证失败") from None
        require(bytes_to_base64url(result.credential_id) == key)
        db.execute("DELETE FROM requests WHERE id=?", (f.id,))
        db.execute(
            "UPDATE credentials SET counter=? WHERE id=?", (result.new_sign_count, key)
        )
        issue(db, row["uid"], request, response, now())
