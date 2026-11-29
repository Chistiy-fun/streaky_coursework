"""Local San Estero site with Telegram login and shared player profiles."""
import gzip
import hashlib
import io
import ipaddress
import json
import os
import re
import sys
import threading
from functools import lru_cache, partial
from html import escape
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
from streaky.bot import Telegram, TelegramError
from streaky.city_admin import export_metrics, get_player, list_players, record_visit, update_player
from streaky.city_bot import CityBot
from streaky.city_login_qr import QR_PATH, begin_pairing, claim_pairing, pairing_code, qr_svg
from streaky.city_oidc import CALLBACK, LOGIN_COOKIE, LOGIN_TTL, LoginFailure, TelegramLogin
from streaky.city_reminders import reminder_settings
from streaky.city_players import Players
from streaky.core import Problem, validate_init_data
from streaky.server import load_env


@lru_cache(maxsize=32)
def compressed_asset(path, modified_ns, size):
    # The file metadata in the cache key keeps edits visible on the next request.
    data = gzip.compress(path.read_bytes(), compresslevel=6, mtime=0)
    etag = '"' + hashlib.sha256(data).hexdigest() + '"'
    return data, etag


def accepts_gzip(header):
    for item in header.lower().split(","):
        encoding, _, params = item.strip().partition(";")
        if encoding.strip() == "gzip":
            if not params:
                return True
            try:
                return float(params.strip().removeprefix("q=")) > 0
            except ValueError:
                return False
    return False


def create_server(address, players, api=None, oidc=None, *, trusted_proxy=None):
    proxy = ipaddress.ip_address(trusted_proxy) if trusted_proxy else None
    production = os.getenv("APP_ENV") == "production"
    bot_name = ""

    class Handler(SimpleHTTPRequestHandler):
        def end_headers(self):
            if getattr(self, "cache_art", False):
                self.send_header("Cache-Control", "public, max-age=604800")
            if getattr(self, "varies_by_encoding", False):
                self.send_header("Vary", "Accept-Encoding")
            super().end_headers()

        def send_head(self):
            url = urlsplit(self.path)
            path = Path(self.translate_path(url.path))
            if url.path == "/":
                path = path / "index.html"
            self.cache_art = path.suffix == ".webp" and url.query == "v=original-1" and path.is_file()
            if path.suffix not in {".html", ".css", ".js"} or not path.is_file():
                return super().send_head()
            self.varies_by_encoding = True
            if not accepts_gzip(self.headers.get("Accept-Encoding", "")):
                return super().send_head()
            stat = path.stat()
            data, etag = compressed_asset(path, stat.st_mtime_ns, stat.st_size)
            unchanged = self.headers.get("If-None-Match") == etag
            self.send_response(304 if unchanged else 200)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "max-age=3600" if url.query.startswith("v=") and path.suffix != ".html" else "no-cache")
            if not unchanged:
                self.send_header("Content-Type", self.guess_type(str(path)))
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            return None if unchanged else io.BytesIO(data)

        def proxied_https(self):
            return (proxy == ipaddress.ip_address(self.client_address[0])
                    and self.headers.get_all("X-Forwarded-Proto") == ["https"])

        def private_transport(self):
            if self.proxied_https():
                return True
            # Plain HTTP is for a direct local browser only.
            host = self.headers.get("Host", "").partition(":")[0].lower()
            peer = ipaddress.ip_address(self.client_address[0])
            return (not production and peer != proxy and peer.is_loopback
                    and host in ("127.0.0.1", "localhost")
                    and "X-Forwarded-Proto" not in self.headers and "X-Forwarded-For" not in self.headers)

        def login_source(self):
            client = ipaddress.ip_address(self.client_address[0])
            if self.proxied_https():
                chain = self.headers.get("X-Forwarded-For", "")
                try:
                    client = ipaddress.ip_address(chain.rsplit(",", 1)[-1].strip())
                except ValueError:
                    pass
            if client.version == 6:
                return str(ipaddress.ip_network((client, 64), strict=False))
            return str(client)

        def require_private_transport(self):
            if self.private_transport():
                return True
            self.respond(403, {"error":"Для входа открой игру через HTTPS или на localhost."})
            return False

        def session_cookie(self, token, *, secure=False):
            https = secure or production or self.proxied_https()
            return ("streaky_session=" + token + "; HttpOnly; SameSite=Strict; Path=/"
                    + ("; Secure" if https else "") + ("; Max-Age=2592000" if token else "; Max-Age=0"))

        def respond(self, status, obj, cookie=None, *, secure_cookie=False):
            data = json.dumps(obj, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if cookie is not None:
                self.send_header("Set-Cookie", self.session_cookie(cookie,secure=secure_cookie))
            self.end_headers()
            self.wfile.write(data)

        def redirect(self, url, cookies=()):
            self.send_response(303)
            self.send_header("Location", url)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            for cookie in cookies:
                self.send_header("Set-Cookie", cookie)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def metrics_csv(self, token):
            filename, report = export_metrics(players, token)
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("Content-Length", str(len(report)))
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.end_headers()
            self.wfile.write(report)

        def log_request(self, code="-", size="-"):
            path = self.path.partition("?")[0]
            if path in (CALLBACK, QR_PATH):
                self.log_message("Telegram login %s %s", path, code)
            else:
                super().log_request(code, size)

        def telegram_login(self, url):
            if not self.require_private_transport():
                return
            if not oidc:
                return self.respond(404, {"error":"Вход через OpenID Connect не настроен."})
            flags = "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="
            if url.path == "/auth/telegram/start":
                try:
                    location, browser = oidc.begin(players, source=self.login_source(), show_qr=url.query == "mode=qr")
                except Problem as error:
                    return self.respond(error.status, {"error":str(error)})
                return self.redirect(location, (LOGIN_COOKIE + "=" + browser + flags + str(LOGIN_TTL),))
            cleared = LOGIN_COOKIE + "=" + flags + "0"
            try:
                params = parse_qs(url.query, max_num_fields=12)
                if "error" in params:
                    raise LoginFailure("denied_by_telegram")
                cookies = SimpleCookie(self.headers.get("Cookie", ""))
                browser = cookies[LOGIN_COOKIE].value if LOGIN_COOKIE in cookies else ""
                session = oidc.finish(players, params.get("state",[""])[0], browser, params.get("code",[""])[0])
            except LoginFailure as error:
                self.log_message("Telegram OIDC failed: %s", error.reason)
                return self.redirect("/?login=telegram-error#players", (cleared,))
            except Problem as error:
                issue = "telegram-blocked" if error.status == 403 else "telegram-error"
                return self.redirect("/?login=" + issue + "#players", (cleared,))
            except (ValueError, CookieError):
                self.log_message("Telegram OIDC failed: invalid_callback")
                return self.redirect("/?login=telegram-error#players", (cleared,))
            if session is None:
                return self.redirect(QR_PATH + "/done", (cleared,))
            return self.redirect("/#players", (cleared, self.session_cookie(session, secure=True)))

        def pairing_page(self, title, content, status=200):
            page = (
                '<!doctype html><html lang="ru"><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width, initial-scale=1">'
                f'<title>{escape(title)} · Streaky</title><link rel="stylesheet" href="/assets/app.css">'
                f'<main class="shell"><section class="panel"><h1>{escape(title)}</h1>{content}</section></main>'
            ).encode()
            self.send_response(status)
            self.send_header("Content-Type","text/html; charset=utf-8")
            self.send_header("Content-Length",str(len(page)))
            self.send_header("Cache-Control","no-store")
            self.send_header("Referrer-Policy","no-referrer")
            self.end_headers()
            self.wfile.write(page)

        def telegram_pairing(self, url, method):
            if not self.require_private_transport():
                return
            if not oidc:
                return self.respond(404, {"error":"Вход через OpenID Connect не настроен."})
            if url.path == QR_PATH + "/done":
                return self.pairing_page("Вход подтверждён",'<p>Вернись к вкладке, где открыл QR-код.</p>')
            try:
                if method == "POST":
                    origin = self.headers.get("Origin")
                    if origin and origin != oidc.redirect_uri.removesuffix(CALLBACK):
                        raise Problem("Недопустимый источник запроса.", 403)
                    size = int(self.headers.get("Content-Length","0"))
                    if self.headers.get_content_type() != "application/x-www-form-urlencoded" or not 1<=size<=256:
                        raise ValueError()
                    params = parse_qs(self.rfile.read(size).decode("ascii"),max_num_fields=4)
                    location, browser = oidc.begin(players, params.get("ticket",[""])[0], source=self.login_source())
                    cookie = LOGIN_COOKIE + "=" + browser + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + str(LOGIN_TTL)
                    return self.redirect(location,(cookie,))
                params = parse_qs(url.query,max_num_fields=4)
                ticket = params.get("ticket",[""])[0]
                code = pairing_code(players,ticket)
                if not code:
                    raise Problem("QR-код недоступен. Создай новый в браузере.", 410)
                return self.pairing_page("Вход на другом устройстве",
                    f'<p>На твоём компьютере должен быть показан код <strong>{escape(code)}</strong>. '
                    'Подтверждай вход только для своего устройства.</p>'
                    f'<form class="spaced" method="post" action="{QR_PATH}">'
                    f'<input type="hidden" name="ticket" value="{escape(ticket)}">'
                    '<button type="submit" class="btn">Продолжить в Telegram</button></form>')
            except Problem as error:
                return self.pairing_page("Вход не начался",f"<p>{escape(str(error))}</p>",error.status)
            except (ValueError, UnicodeError):
                return self.pairing_page("Вход не начался","<p>Некорректный QR-код.</p>",400)

        def api(self, method):
            nonlocal bot_name
            url = urlsplit(self.path)
            public = method == "GET" and url.path in ("/api/players", "/api/miniapp/status")
            if not public and not self.require_private_transport():
                return
            cookies = SimpleCookie()
            try:
                cookies.load(self.headers.get("Cookie",""))
                token = cookies["streaky_session"].value if "streaky_session" in cookies else ""
                authorization = self.headers.get("Authorization")
                if authorization is not None:
                    token = authorization.removeprefix("Bearer ") if authorization.startswith("Bearer ") else ""
                if method == "GET":
                    if url.path == "/api/miniapp/status":
                        return self.respond(200,{"app":"streaky-san-estero"})
                    if url.path == "/api/players":
                        q = parse_qs(url.query).get("q",[""])[0][:80]
                        return self.respond(200,players.board(token if self.private_transport() else "",q))
                    if url.path == "/api/account":
                        return self.respond(200,players.get(token))
                    if url.path == "/api/admin/metrics.csv":
                        return self.metrics_csv(token)
                    if url.path == "/api/admin/players":
                        params = parse_qs(url.query, max_num_fields=4)
                        page = int(params.get("page",["0"])[0])
                        if not 0<=page<=100000:
                            raise ValueError()
                        return self.respond(200,list_players(players,token,params.get("q",[""])[0][:80],page))
                    if url.path == "/api/admin/player":
                        params = parse_qs(url.query, max_num_fields=4)
                        return self.respond(200,get_player(players,token,int(params.get("id",["0"])[0])))
                    if url.path == "/api/reminders":
                        return self.respond(200,reminder_settings(players,token))
                else:
                    origin = self.headers.get("Origin")
                    if origin and origin not in {s+"://"+self.headers.get("Host","") for s in ("http","https")}:
                        raise Problem("Недопустимый источник запроса.",403)
                    if self.headers.get_content_type() != "application/json":
                        raise Problem("Ожидается JSON.",415)
                    length = int(self.headers.get("Content-Length","0"))
                    if not 0<length<=4*1024*1024:
                        raise Problem("Некорректный размер запроса.",413)
                    body = json.loads(self.rfile.read(length))
                    if not isinstance(body,dict):
                        raise ValueError()
                    if url.path == "/api/miniapp":
                        if not api:
                            raise Problem("Telegram-бот не подключён.",503)
                        raw = body.get("initData")
                        if not isinstance(raw,str) or not 0<len(raw)<=16384:
                            raise Problem("Открой игру из меню Telegram-бота.",401)
                        user = validate_init_data(raw,api.token)
                        session = players.miniapp_login(user)
                        return self.respond(200,{"player":players.get(session),"session":session})
                    if url.path == "/api/login":
                        if not api:
                            raise Problem("Для входа укажи BOT_TOKEN в .env и перезапусти сайт.",503)
                        if oidc and body.get("method") != "code":
                            return self.respond(200, {"oidc":True})
                        if not bot_name:
                            name = api.call("getMe")["username"]
                            if not re.fullmatch(r"[a-zA-Z0-9_]+",name):
                                raise ValueError()
                            bot_name = name
                        challenge = players.begin(self.login_source())
                        link = f"https://t.me/{bot_name}?start=city_{challenge['ticket']}"
                        return self.respond(200,{**challenge,"link":link,"qr":qr_svg(link)})
                    if url.path in ("/api/login/qr","/api/login/qr/claim"):
                        if not oidc:
                            raise Problem("Вход через OpenID Connect не настроен.", 404)
                        if url.path == "/api/login/qr":
                            return self.respond(200,begin_pairing(players,oidc.redirect_uri.removesuffix(CALLBACK), self.login_source()))
                        session = claim_pairing(players,body.get("ticket"),body.get("verifier"))
                        return self.respond(200,{"ready":bool(session)},session,secure_cookie=True)
                    if url.path == "/api/verify":
                        ticket, verifier, code = (body.get(k) for k in ("ticket","verifier","code"))
                        if not all(isinstance(v,str) for v in (ticket,verifier,code)):
                            raise ValueError()
                        session = players.verify(ticket,verifier,code)
                        return self.respond(200,{"player":players.get(session)},session)
                    if url.path == "/api/logout":
                        players.logout(token)
                        return self.respond(200,{}, "")
                    if url.path == "/api/account/reset":
                        return self.respond(200,players.reset(token,body))
                    if url.path == "/api/activity":
                        return self.respond(200,record_visit(players,token,continued=body.get("continued") is True))
                    if url.path == "/api/admin/player":
                        return self.respond(200,update_player(players,token,body))
                    if url.path == "/api/completions":
                        return self.respond(*players.award(token,body))
                    if url.path == "/api/save":
                        status,payload = players.save(token,body)
                        return self.respond(status,payload)
                    if url.path == "/api/reminders":
                        if not api:
                            raise Problem("Для напоминаний нужен Telegram-бот.",503)
                        return self.respond(200,reminder_settings(players,token,body))
                raise Problem("Маршрут не найден.",404)
            except Problem as error:
                self.respond(error.status,{"error":str(error)})
            except (ValueError, UnicodeError, CookieError):
                self.respond(400,{"error":"Некорректный запрос."})
            except TelegramError:
                self.respond(503,{"error":"Сервер не смог подключиться к Telegram. Проверь соединение и BOT_TOKEN."})

        def do_GET(self):
            url = urlsplit(self.path)
            if url.path in ("/auth/telegram/start", CALLBACK):
                return self.telegram_login(url)
            if url.path in (QR_PATH, QR_PATH + "/done"):
                return self.telegram_pairing(url,"GET")
            if url.path.startswith("/api/"):
                return self.api("GET")
            return super().do_GET()

        def do_POST(self):
            url = urlsplit(self.path)
            if url.path == QR_PATH:
                return self.telegram_pairing(url,"POST")
            self.api("POST")

    return ThreadingHTTPServer(address,partial(Handler,directory=str(ROOT / "dist")))


def main(host="0.0.0.0"):
    load_env()
    token = os.environ.get("BOT_TOKEN")
    api = Telegram(token) if token else None
    public_url = os.environ.get("WEBAPP_URL", "").strip()
    production = os.environ.get("APP_ENV") == "production"
    if (production and (not token or not public_url)) or (public_url and (urlsplit(public_url).scheme != "https" or not urlsplit(public_url).hostname)):
        raise SystemExit("Укажи BOT_TOKEN и публичный HTTPS-адрес игры в WEBAPP_URL.")
    client_id = os.environ.get("TELEGRAM_OIDC_CLIENT_ID", "").strip()
    secret = os.environ.get("TELEGRAM_OIDC_CLIENT_SECRET", "")
    oidc = None
    if client_id or secret:
        origin = urlsplit(public_url)
        if (not token or client_id != token.partition(":")[0] or not client_id.isdecimal() or not secret
                or not origin.hostname or origin.path not in ("", "/") or origin.query or origin.fragment or origin.username):
            raise SystemExit("Для OpenID Connect укажи Client ID того же Telegram-бота, Client Secret и HTTPS-адрес без пути.")
        oidc = TelegramLogin(client_id, secret, public_url)
    players = Players()
    with create_server((host,8000),players,api,oidc, trusted_proxy=os.getenv("CITY_TRUSTED_PROXY")) as server:
        bot = None
        if api and public_url:
            bot = CityBot(players,api,public_url)
            threading.Thread(target=bot.run,daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if bot:
                bot.stop.set()


if __name__ == "__main__":
    main()
