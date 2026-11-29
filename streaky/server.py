"""Single-process local server: static Mini App + authenticated JSON API."""
import ipaddress
import json
import logging
import os
import threading
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from .bot import Bot, Telegram
from .core import PRESETS, Problem, Store, validate_init_data

ROOT = Path(__file__).resolve().parent.parent
log = logging.getLogger("streaky")


def load_env():
    path = ROOT / ".env"
    if path.exists():
        for line in path.read_text().splitlines():
            if line.strip() and not line.lstrip().startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


def create_server(store, host="127.0.0.1", port=8080, token="", development=True, webapp_url="", bot=None):
    class Handler(BaseHTTPRequestHandler):
        server_version = "Streaky"

        def log_message(self, fmt, *args):
            # Avoid logging credentials, headers, or user-provided URL parameters.
            pass

        def respond(self, status, body, content_type="application/json; charset=utf-8", attachment=None):
            data = json.dumps(body, ensure_ascii=False).encode() if content_type.startswith("application/json") else body.encode() if isinstance(body, str) else body
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org")
            if attachment:
                self.send_header("Content-Disposition", f'attachment; filename="{attachment}"')
            self.end_headers()
            self.wfile.write(data)

        def authenticate(self):
            raw = self.headers.get("X-Telegram-Init-Data", "")
            if raw:
                user = validate_init_data(raw, token)
                store.ensure_user(user["id"], user.get("first_name", ""))
                return user["id"]
            if development and ipaddress.ip_address(self.client_address[0]).is_loopback:
                # Reject forwarded traffic; demo access is for a direct local browser only.
                if any(self.headers.get(h) for h in ("X-Forwarded-For", "Forwarded", "X-Real-IP")):
                    raise Problem("Для Telegram нужна авторизация.", 401)
                host_header = self.headers.get("Host", "")
                parsed = urlsplit("http://" + host_header)
                if parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
                    raise Problem("Локальный режим доступен только на localhost.", 403)
                uid = 9000000000000001
                store.ensure_user(uid, "Друг", demo=True)
                return uid
            raise Problem("Откройте мини-апп через Telegram.", 401)

        def dispatch(self, method):
            try:
                path = urlsplit(self.path).path
                if path == "/health" and method == "GET":
                    return self.respond(200, {"ok": True})
                if path.startswith("/api/"):
                    if method != "GET":
                        origin = self.headers.get("Origin")
                        allowed = {f"http://{self.headers.get('Host')}", f"https://{self.headers.get('Host')}"}
                        if webapp_url:
                            parts = urlsplit(webapp_url)
                            allowed.add(f"{parts.scheme}://{parts.netloc}")
                        if origin and origin not in allowed:
                            raise Problem("Запрос с другого сайта отклонён.", 403)
                    uid = self.authenticate()
                    data = {}
                    if method != "GET":
                        if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                            raise Problem("Ожидается JSON.", 415)
                        try:
                            length = int(self.headers.get("Content-Length", 0))
                        except ValueError:
                            raise Problem("Некорректный размер запроса.") from None
                        if not 0 < length <= 8192:
                            raise Problem("Слишком большой или пустой запрос.", 413)
                        try:
                            data = json.loads(self.rfile.read(length))
                        except (ValueError, UnicodeDecodeError):
                            raise Problem("Некорректный JSON.") from None
                        if not isinstance(data, dict):
                            raise Problem("Ожидается объект JSON.")
                    if path == "/api/state" and method == "GET":
                        result = store.snapshot(uid)
                        result["telegram_connected"] = bool(store.user(uid)["chat_id"])
                        status = bot.status if bot else "not_configured" if not token else "not_running"
                        result["connection"] = {"status": status, "token_configured": bool(token),
                            "chat_started": result["telegram_connected"],
                            "delivery_ready": status == "ready" and result["telegram_connected"] and not result["user"]["demo"] and not result["user"]["paused"]}
                        result["sample_data"] = bool(store.rows("SELECT value FROM meta WHERE key=?", (f"sample:{uid}",)))
                        return self.respond(200, result)
                    if path == "/api/export" and method == "GET":
                        return self.respond(200, store.export(uid), "text/csv; charset=utf-8", "streaky.csv")
                    if path == "/api/habits" and method == "POST":
                        store.add_habit(uid, data.get("name"), data.get("icon", "spark"), data.get("rule", ""))
                        store.execute("UPDATE users SET onboarded=1 WHERE id=?", (uid,))
                    elif path == "/api/onboarding" and method == "POST":
                        store.onboard(uid, data)
                    elif path.startswith("/api/habits/") and method == "POST":
                        parts = path.split("/")
                        if len(parts) not in (4, 5) or not parts[3].isdigit():
                            raise Problem("Привычка не найдена.", 404)
                        hid = int(parts[3])
                        if len(parts) == 5 and parts[4] == "restore":
                            store.restore(uid, hid)
                        elif len(parts) == 4:
                            store.edit_habit(uid, hid, data)
                        else:
                            raise Problem("Маршрут не найден.", 404)
                    elif path.startswith("/api/habits/") and method == "DELETE":
                        try:
                            hid = int(path.rsplit("/", 1)[-1])
                        except ValueError:
                            raise Problem("Некорректный номер привычки.") from None
                        store.archive(uid, hid)
                    elif path == "/api/checkin" and method == "POST":
                        if type(data.get("habit_id")) is not int:
                            raise Problem("Укажите привычку.")
                        if "value" not in data:
                            raise Problem("Укажите ответ «да», «нет» или уберите отметку явно.")
                        store.checkin(uid, data["habit_id"], data.get("day"), data.get("value"), data.get("context"))
                    elif path == "/api/settings" and method == "POST":
                        store.settings(uid, data)
                    elif path == "/api/account" and method == "DELETE":
                        store.delete_user(uid)
                        return self.respond(200, {"ok": True})
                    elif path == "/api/demo" and method == "POST" and store.user(uid)["demo"]:
                        if store.habits(uid, active=False):
                            raise Problem("Пример можно загрузить только в пустой профиль.")
                        today = store.today(uid)
                        patterns = [[True, True, False, True, None, True], [True, False, True, None, False, True], [None, True, True, False, True, True]]
                        for index, (name, icon) in enumerate(PRESETS):
                            hid = store.add_habit(uid, name, icon)
                            store.execute("UPDATE habits SET created=? WHERE id=?", ((today - timedelta(days=6)).isoformat(), hid))
                            for i, value in enumerate(patterns[index]):
                                if value is not None:
                                    store.checkin(uid, hid, (today - timedelta(days=6-i)).isoformat(), value, "busy" if value is False else None)
                        store.execute("INSERT OR REPLACE INTO meta VALUES(?, '1')", (f"sample:{uid}",))
                        store.execute("UPDATE users SET onboarded=1 WHERE id=?", (uid,))
                    else:
                        raise Problem("Маршрут не найден.", 404)
                    return self.respond(200, {"ok": True})
                if method != "GET":
                    raise Problem("Метод недоступен.", 405)
                files = {"/": ("index.html", "text/html; charset=utf-8"), "/app.js": ("app.js", "text/javascript; charset=utf-8"), "/style.css": ("style.css", "text/css; charset=utf-8"), "/favicon.svg": ("favicon.svg", "image/svg+xml")}
                if path not in files:
                    raise Problem("Страница не найдена.", 404)
                filename, kind = files[path]
                return self.respond(200, (ROOT / "web" / filename).read_bytes(), kind)
            except Problem as exc:
                self.respond(exc.status, {"error": str(exc)})
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception:
                log.exception("Request failed")
                self.respond(500, {"error": "Не удалось выполнить запрос. Попробуйте ещё раз."})

        def do_GET(self):
            self.dispatch("GET")

        def do_POST(self):
            self.dispatch("POST")

        def do_DELETE(self):
            self.dispatch("DELETE")

    return ThreadingHTTPServer((host, port), Handler)


def main():
    load_env()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    host = os.environ.get("APP_HOST", "127.0.0.1")
    port = int(os.environ.get("APP_PORT", "8080"))
    token = os.environ.get("TRACKER_BOT_TOKEN", "")
    url = os.environ.get("TRACKER_WEBAPP_URL", "").rstrip("/")
    development = os.environ.get("APP_ENV", "development") == "development"
    if not development and (not token or not url.startswith("https://")):
        raise SystemExit("Production requires TRACKER_BOT_TOKEN and HTTPS TRACKER_WEBAPP_URL.")
    if development and host not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("Development demo must bind to localhost. Use APP_ENV=production for public hosting.")
    if url and not url.startswith("https://"):
        raise SystemExit("TRACKER_WEBAPP_URL must start with https:// for Telegram.")
    path = Path(os.environ.get("DATABASE_PATH", str(ROOT / "data" / "streaky.sqlite3")))
    path.parent.mkdir(parents=True, exist_ok=True)
    store = Store(path)
    bot = Bot(store, Telegram(token), url) if token else None
    server = create_server(store, host, port, token, development, url, bot)
    if bot:
        threading.Thread(target=bot.run, daemon=True, name="telegram").start()
    log.info("Streaky: http://%s:%s · %s", host, port, "Telegram enabled" if bot else "local demo")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if bot:
            bot.stop.set()
        server.server_close()


if __name__ == "__main__":
    main()
