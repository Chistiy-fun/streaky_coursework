"""Telegram OpenID Connect for browser sign-in."""

import base64
import gzip
import hashlib
import json
import re
import secrets
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .city_login_qr import valid_ticket
from .city_players import digest
from .core import Problem

ISSUER = "https://oauth.telegram.org"
CALLBACK = "/auth/telegram/callback"
LOGIN_COOKIE = "__Host-streaky_oidc"
LOGIN_TTL = 300


def read_telegram_json(response, limit=65536):
    encoding = response.headers.get("Content-Encoding","identity").strip().lower()
    if encoding == "gzip":
        with gzip.GzipFile(fileobj=response) as decoded:
            data = decoded.read(limit+1)
    elif encoding in ("", "identity"):
        data = response.read(limit+1)
    else:
        raise ValueError("Unexpected content encoding")
    if len(data) > limit:
        raise ValueError("Telegram JSON response is too large")
    return json.loads(data)


class LoginFailure(Problem):
    def __init__(self, reason):
        super().__init__("Не удалось подтвердить вход через Telegram.", 401)
        self.reason = reason


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class TelegramLogin:
    def __init__(self, client_id, secret, public_url):
        import jwt

        class TelegramKeys(jwt.PyJWKClient):
            def fetch_data(keys):
                request = Request(keys.uri, headers={"Accept-Encoding":"gzip"})
                with self.http.open(request, timeout=keys.timeout) as response:
                    return read_telegram_json(response)

        self.client_id = client_id
        self.secret = secret
        self.redirect_uri = public_url.rstrip("/") + CALLBACK
        self.jwt = jwt
        self.http = build_opener(NoRedirect())
        self.keys = TelegramKeys(ISSUER + "/.well-known/jwks.json", timeout=8)

    def begin(self, players, qr_ticket=None, *, show_qr=False, source="local"):
        if qr_ticket is not None and not valid_ticket(qr_ticket):
            raise Problem("QR-код недоступен. Создай новый.", 410)
        state = secrets.token_urlsafe(32)
        browser = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        now = int(time.time())
        with players.connect() as db:
            db.execute("DELETE FROM oidc_logins WHERE expires <= ?", (now,))
            players.check_login_capacity(db, "oidc_logins", source)
            if qr_ticket is not None:
                paired = db.execute("""
                    UPDATE oidc_pairings SET state=? WHERE ticket=? AND expires>? AND state IS NULL
                    """, (digest(state),digest(qr_ticket),now)).rowcount
                if paired != 1:
                    raise Problem("QR-код истёк или уже открыт. Создай новый.", 410)
            db.execute("INSERT INTO oidc_logins(state,browser,verifier,expires,source) VALUES (?,?,?,?,?)", (digest(state), digest(browser), verifier, now+LOGIN_TTL, source))
        params = {
            "client_id": self.client_id, "redirect_uri": self.redirect_uri, "response_type": "code",
            "scope": "openid profile", "state": state, "code_challenge": challenge, "code_challenge_method": "S256",
        }
        if show_qr:
            # Telegram's hosted authorization page uses this flag to show its native QR flow.
            params["force_qr"] = "1"
        return ISSUER + "/auth?" + urlencode(params), browser

    def finish(self, players, state, browser, code):
        if not 0 < len(browser) <= 128:
            raise LoginFailure("missing_browser_cookie")
        if not (0 < len(state) <= 128 and 0 < len(code) <= 2048):
            raise LoginFailure("missing_state_or_code")
        with players.connect() as db:
            row = db.execute(
                "DELETE FROM oidc_logins WHERE state=? AND browser=? AND expires>? RETURNING verifier",
                (digest(state), digest(browser), int(time.time())),
            ).fetchone()
            pairing = db.execute("SELECT ticket FROM oidc_pairings WHERE state=?", (digest(state),)).fetchone()
        if not row:
            raise LoginFailure("state_expired_or_used")

        claims = self.exchange(code, row["verifier"])
        telegram_id = claims.get("id")
        if isinstance(telegram_id,str) and re.fullmatch(r"[1-9][0-9]{0,15}",telegram_id):
            telegram_id = int(telegram_id)
        if type(telegram_id) is not int or not 0 < telegram_id < 2**52:
            raise LoginFailure("invalid_telegram_id")
        name = claims.get("name") or claims.get("preferred_username") or ""
        if pairing:
            with players.connect() as db:
                matched = db.execute("""
                    UPDATE oidc_pairings SET telegram=?, name=?
                    WHERE ticket=? AND state=? AND expires>? AND telegram IS NULL
                    """, (telegram_id,players.telegram_name(name),pairing["ticket"],digest(state),int(time.time()))).rowcount
            if not matched:
                raise LoginFailure("pairing_expired")
            return None
        return players.miniapp_login({"id":telegram_id, "first_name":name})

    def exchange(self, code, verifier):
        auth = base64.b64encode(f"{self.client_id}:{self.secret}".encode()).decode()
        body = urlencode({
            "grant_type":"authorization_code", "code":code, "redirect_uri":self.redirect_uri,
            "client_id":self.client_id, "code_verifier":verifier,
        }).encode()
        req = Request(ISSUER + "/token", body, {
            "Authorization":"Basic " + auth, "Content-Type":"application/x-www-form-urlencoded",
            "Accept-Encoding":"gzip",
        })
        try:
            with self.http.open(req, timeout=8) as response:
                payload = read_telegram_json(response)
        except HTTPError as error:
            with error:
                try:
                    detail = read_telegram_json(error,4096)
                except (OSError, ValueError, EOFError):
                    detail = {}
            kind = detail.get("error") if isinstance(detail,dict) else None
            known = ("invalid_client","invalid_grant","invalid_request","unauthorized_client","unsupported_grant_type")
            label = kind if kind in known else "unknown"
            raise LoginFailure(f"token_http_{error.code}_{label}") from None
        except (OSError, ValueError, EOFError):
            raise LoginFailure("token_unavailable") from None
        token = payload.get("id_token") if isinstance(payload,dict) else None
        if not isinstance(token,str) or not 0 < len(token) < 16384:
            raise LoginFailure("missing_id_token")
        try:
            key = self.keys.get_signing_key_from_jwt(token)
            return self.jwt.decode(token, key.key, algorithms=["RS256"], issuer=ISSUER,
                                   audience=self.client_id, options={"require":["exp","iat","sub","id"]}, leeway=30)
        except (OSError, ValueError, TypeError, EOFError, self.jwt.PyJWTError) as error:
            raise LoginFailure("id_token_" + type(error).__name__) from None
