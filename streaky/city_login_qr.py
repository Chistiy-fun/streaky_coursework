"""Pair a browser with a Telegram login approved on another device."""
import base64
import re
import secrets
import time
from urllib.parse import urlencode

from .city_players import digest
from .core import Problem

QR_PATH = "/auth/telegram/qr"
QR_TTL = 300


def qr_svg(value):
    import qrcode
    from qrcode.image.svg import SvgPathFillImage

    image = qrcode.make(value, box_size=8, border=4, image_factory=SvgPathFillImage)
    return base64.b64encode(image.to_string()).decode("ascii")


def begin_pairing(players, origin, source="local"):
    ticket, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(32)
    match = f"{secrets.randbelow(10_000):04d}"
    now = int(time.time())
    with players.connect() as db:
        db.execute("""
            DELETE FROM oidc_pairings WHERE expires<=? AND
            NOT EXISTS (SELECT 1 FROM oidc_logins WHERE state=oidc_pairings.state AND expires>?)
            """, (now, now))
        players.check_login_capacity(db, "oidc_pairings", source)
        db.execute(
            "INSERT INTO oidc_pairings(ticket,verifier,match,expires,source) VALUES(?,?,?,?,?)",
            (digest(ticket),digest(verifier),match,now+QR_TTL,source),
        )
    link = origin + QR_PATH + "?" + urlencode({"ticket":ticket})
    return {"ticket":ticket,"verifier":verifier,"match":match,"qr":qr_svg(link)}


def pairing_code(players, ticket):
    if not valid_ticket(ticket):
        return None
    with players.connect() as db:
        row = db.execute(
            "SELECT match FROM oidc_pairings WHERE ticket=? AND expires>? AND state IS NULL",
            (digest(ticket),int(time.time())),
        ).fetchone()
        return row["match"] if row else None


def valid_ticket(ticket):
    return isinstance(ticket,str) and re.fullmatch(r"[A-Za-z0-9_-]{32}",ticket)


def valid_verifier(verifier):
    return isinstance(verifier,str) and re.fullmatch(r"[A-Za-z0-9_-]{43}",verifier)


def claim_pairing(players, ticket, verifier):
    if not valid_ticket(ticket) or not valid_verifier(verifier):
        raise Problem("QR-код недоступен. Создай новый.", 410)
    key = digest(ticket)
    now = int(time.time())
    with players.connect() as db:
        row = db.execute(
            "SELECT telegram,name FROM oidc_pairings WHERE ticket=? AND verifier=? AND expires>?",
            (key,digest(verifier),now),
        ).fetchone()
        if not row:
            raise Problem("QR-код истёк. Создай новый.", 410)
        if row["telegram"] is None:
            return None
        token = players.issue_session(db,row["telegram"],row["name"],now)
        db.execute("DELETE FROM oidc_pairings WHERE ticket=?", (key,))
        return token
