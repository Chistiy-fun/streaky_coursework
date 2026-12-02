"""Local San Estero site with Telegram login and shared player profiles."""
import gzip
import hashlib
import io
import json
import os
import re
import sys
import threading
from functools import lru_cache, partial
from http.cookies import CookieError, SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent))
from streaky.bot import Bot, Telegram, TelegramError
from streaky.city_players import Players
from streaky.core import Problem, Store, validate_init_data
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


def create_server(address, players, api=None):
    bot_name = ""

    class Handler(SimpleHTTPRequestHandler):
        def end_headers(self):
            if getattr(self, "varies_by_encoding", False):
                self.send_header("Vary", "Accept-Encoding")
            super().end_headers()

        def send_head(self):
            url = urlsplit(self.path)
            path = Path(self.translate_path(url.path))
            if url.path == "/":
                path = path / "index.html"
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

        def respond(self, status, obj, cookie=None):
            data = json.dumps(obj, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if cookie is not None:
                self.send_header("Set-Cookie", "streaky_session="+cookie+"; HttpOnly; SameSite=Strict; Path=/; Max-Age="+("2592000" if cookie else "0"))
            self.end_headers()
            self.wfile.write(data)

        def api(self, method):
            nonlocal bot_name
            url = urlsplit(self.path)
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
                        return self.respond(200,players.board(token,q))
                    if url.path == "/api/account":
                        return self.respond(200,players.get(token))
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
                        if not bot_name:
                            name = api.call("getMe")["username"]
                            if not re.fullmatch(r"[a-zA-Z0-9_]+",name):
                                raise ValueError()
                            bot_name = name
                        challenge = players.begin()
                        link = f"https://t.me/{bot_name}?start=city_{challenge['ticket']}"
                        return self.respond(200,{**challenge,"link":link})
                    if url.path == "/api/verify":
                        ticket, verifier, code = (body.get(k) for k in ("ticket","verifier","code"))
                        if not all(isinstance(v,str) for v in (ticket,verifier,code)):
                            raise ValueError()
                        session = players.verify(ticket,verifier,code)
                        return self.respond(200,{"player":players.get(session)},session)
                    if url.path == "/api/logout":
                        players.logout(token)
                        return self.respond(200,{}, "")
                    if url.path == "/api/save":
                        status,payload = players.save(token,body)
                        return self.respond(status,payload)
                raise Problem("Маршрут не найден.",404)
            except Problem as error:
                self.respond(error.status,{"error":str(error)})
            except (ValueError, UnicodeError, CookieError):
                self.respond(400,{"error":"Некорректный запрос."})
            except TelegramError:
                self.respond(503,{"error":"Сервер не смог подключиться к Telegram. Проверь соединение и BOT_TOKEN."})

        def do_GET(self):
            if urlsplit(self.path).path.startswith("/api/"):
                return self.api("GET")
            return super().do_GET()

        def do_POST(self):
            self.api("POST")

    return ThreadingHTTPServer(address,partial(Handler,directory=str(ROOT / "dist")))


if __name__ == "__main__":
    load_env()
    token = os.environ.get("BOT_TOKEN")
    api = Telegram(token) if token else None
    with create_server(("0.0.0.0",8000),Players(),api) as server:
        bot = None
        if api:
            db = Path(os.environ.get("DATABASE_PATH") or ROOT.parent / "data/streaky.sqlite3")
            if not db.is_absolute():
                db = ROOT.parent / db
            db.parent.mkdir(parents=True,exist_ok=True)
            # The Telegram launcher owns the game menu and its temporary URL.
            bot = Bot(Store(db),api)
            threading.Thread(target=bot.run,daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if bot:
                bot.stop.set()
