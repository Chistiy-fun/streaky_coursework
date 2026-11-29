"""Run the game on this Mac and connect a verified HTTPS tunnel to the bot menu."""
import argparse
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
from contextlib import contextmanager
from urllib.request import urlopen

from server import Players, Telegram, TelegramError, create_server, load_env
from streaky.city_bot import CityBot, OPEN_GAME


def tunnel_commands(port):
    cloudflare = shutil.which("cloudflared")
    if cloudflare:
        yield ("Cloudflare", r"https://[a-z0-9-]+\.trycloudflare\.com\b",
               [cloudflare, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"])
    ssh = shutil.which("ssh")
    if ssh:
        yield ("localhost.run", r"(?<![.\w-])(?:https?://)?(?P<host>[a-z0-9-]+\.lhr\.(?:life|rocks))(?=[/:\"'\s,]|$)",
               [ssh, "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new",
                "-o", "IdentityAgent=none", "-o", "IdentityFile=none", "-o", "ExitOnForwardFailure=yes",
                "-o", "ConnectTimeout=12", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3",
                "-R", f"80:127.0.0.1:{port}", "nokey@localhost.run"])


def tunnel_url(process, pattern):
    result = queue.Queue()

    last_message = []

    def collect():
        found = False
        for raw in process.stdout:
            line = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", raw).strip()
            if not found:
                if line:
                    last_message[:] = [line[:240]]
                match = re.search(pattern,line,re.IGNORECASE)
                if not match and "tunneled with tls termination" in line.lower():
                    # The provider may change its assigned domain while keeping the announcement format.
                    match = re.search(r"^(?P<host>[a-z0-9-]+(?:[.][a-z0-9-]+)+) +tunneled with tls termination",line,re.IGNORECASE)
                if match:
                    host = match.groupdict().get("host")
                    result.put("https://"+host if host else match.group())
                    found = True
        if not found:
            result.put(None)

    threading.Thread(target=collect,daemon=True).start()
    try:
        url = result.get(timeout=50)
    except queue.Empty:
        url = None
    if not url:
        reason = "процесс завершился" if process.poll() is not None else "за 50 секунд не получен адрес"
        detail = last_message[0] if last_message else "провайдер не прислал вывода"
        raise RuntimeError(f"{reason}. Ответ туннеля: {detail}")
    return url


def https_get(url):
    args = ["/usr/bin/curl", "--disable", "--silent", "--show-error", "--fail",
            "--noproxy", "*", "--connect-timeout", "6", "--max-time", "15",
            "--max-filesize", "8192", url]
    return subprocess.run(args, capture_output=True, text=True, errors="replace")


def site_error(url):
    check = https_get(url + "/api/miniapp/status")
    if check.returncode:
        return check.stderr.strip()[:220] or f"curl завершился с кодом {check.returncode}"
    try:
        if json.loads(check.stdout) == {"app": "streaky-san-estero"}:
            return None
    except ValueError:
        pass
    return "HTTPS ответил, но не вернул статус игры"


def wait_for_site(url):
    deadline = time.monotonic()+65
    delay = 2
    while True:
        reason = site_error(url)
        if reason is None:
            return
        print(f"Проверка HTTPS: {reason}",flush=True)
        remaining = deadline-time.monotonic()
        if remaining<=0:
            raise RuntimeError(reason)
        time.sleep(min(delay,remaining))
        delay = min(delay*2,12)


def monitor_tunnel(tunnel, url):
    failures = 0
    while True:
        try:
            code = tunnel.wait(timeout=30)
            return f"процесс туннеля завершился с кодом {code}"
        except subprocess.TimeoutExpired:
            pass
        reason = site_error(url)
        if reason is None:
            failures = 0
            continue
        failures += 1
        print(f"Связь с игрой ({failures}/3): {reason}", flush=True)
        if failures >= 3:
            return reason


@contextmanager
def tunnel_process(command):
    with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, errors="replace") as tunnel:
        try:
            yield tunnel
        finally:
            if tunnel.poll() is None:
                tunnel.terminate()
                try:
                    tunnel.wait(timeout=4)
                except subprocess.TimeoutExpired:
                    tunnel.kill()


def connect_game(port, api, provider, bot=None):
    failures = []
    previous = None
    menu = None
    try:
        for name, pattern, command in tunnel_commands(port):
            if provider and name.lower() != provider:
                continue
            print(f"Открываем туннель через {name}…", flush=True)
            with tunnel_process(command) as tunnel:
                try:
                    url = tunnel_url(tunnel, pattern)
                    print(f"Проверяем {url}", flush=True)
                    wait_for_site(url)
                except RuntimeError as error:
                    reason = str(error)
                else:
                    current = api.call("getChatMenuButton")
                    if menu is not None and current != menu:
                        raise RuntimeError("Кнопка меню изменена другим запуском. Этот запуск остановлен.")
                    if menu is None:
                        previous = current
                    username = api.call("getMe")["username"]
                    menu = {"type":"web_app", "text":OPEN_GAME, "web_app":{"url":url}}
                    api.call("setChatMenuButton", menu_button=menu)
                    print(f"Адрес игры: {url}\nОткрой чат https://t.me/{username} и нажми «{OPEN_GAME}» у поля ввода.\n"
                          "Оставь терминал открытым. Для остановки нажми Ctrl+C.", flush=True)
                    if bot:
                        bot.url = url
                    reason = monitor_tunnel(tunnel, url)
                failures.append(f"{name}: {reason}")
                print(f"{name}: {reason}", flush=True)
    finally:
        if menu is not None and api.call("getChatMenuButton") == menu:
            api.call("setChatMenuButton", menu_button=previous)
    if not failures:
        raise RuntimeError(f"Для {provider} не найден клиент туннеля." if provider else "Не найден ни cloudflared, ни ssh.")
    raise RuntimeError("Туннели недоступны. " + " | ".join(failures))


def serve(api, provider=None):
    players = Players()
    bot = CityBot(players, api, "")
    with create_server(("127.0.0.1",int(os.environ.get("CITY_PORT") or 0)),players,api, trusted_proxy="127.0.0.1") as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with urlopen(f"http://127.0.0.1:{server.server_port}/api/miniapp/status",timeout=4) as local:
                if json.load(local)!={"app":"streaky-san-estero"}:
                    raise RuntimeError("Локальный сервер не вернул статус игры.")
            print("Сан-Эстеро запущен на Mac.",flush=True)
            threading.Thread(target=bot.run,kwargs={"manage_menu":False},daemon=True).start()
            connect_game(server.server_port, api, provider, bot)
        finally:
            bot.stop.set()
            server.shutdown()


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tunnel", choices=("cloudflare", "localhost.run"),
                        help="использовать только выбранный туннель")
    args = parser.parse_args()
    load_env()
    token=os.environ.get("BOT_TOKEN")
    if not token:
        raise SystemExit("Укажи BOT_TOKEN в .env проекта Streaky.")
    try:
        serve(Telegram(token), args.tunnel)
    except KeyboardInterrupt:
        pass
    except TelegramError as error:
        raise SystemExit(f"Не удалось подключиться к Telegram (код {error.code}). Проверь токен и соединение.") from None
    except (OSError,RuntimeError) as error:
        raise SystemExit(str(error)) from None
