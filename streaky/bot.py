"""Telegram long polling and timezone-aware reminder worker."""
import hashlib
import json
import os
import tempfile
from pathlib import Path
import logging
import threading
from datetime import date, datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from .core import CONTEXTS, PRESETS, Problem

log = logging.getLogger("streaky.bot")


def command_number(text):
    if not text.isascii() or not text.isdecimal() or len(text) > 19:
        raise Problem("Укажите номер из списка.")
    value = int(text)
    if value > 2**63 - 1:
        raise Problem("Укажите номер из списка.")
    return value


class TelegramError(Exception):
    def __init__(self, code=0):
        self.code = code
        super().__init__(f"Telegram API error {code}")


class Telegram:
    def __init__(self, token):
        self.token = token

    def call(self, method, **data):
        req = Request(f"https://api.telegram.org/bot{self.token}/{method}",
                      data=json.dumps(data).encode(), headers={"Content-Type": "application/json"})
        try:
            with urlopen(req, timeout=40) as response:
                result = json.load(response)
            if not result.get("ok"):
                raise TelegramError(result.get("error_code", 0))
            return result["result"]
        except HTTPError as exc:
            raise TelegramError(exc.code) from None
        except (URLError, TimeoutError, OSError, ValueError):
            # Never log request URLs: they contain the bot token.
            raise TelegramError() from None


class Bot:
    def __init__(self, store, api, webapp_url=""):
        self.store, self.api, self.webapp_url = store, api, webapp_url
        self.stop = threading.Event()
        self.status = "starting"

    def send(self, uid, text, keyboard=None):
        user = self.store.user(uid)
        data = {"chat_id": user["chat_id"], "text": text}
        if keyboard:
            data["reply_markup"] = {"inline_keyboard": keyboard}
        return self.api.call("sendMessage", **data)

    def app_button(self):
        return [[{"text": "Открыть Streaky ↗", "web_app": {"url": self.webapp_url}}]] if self.webapp_url else []

    def choose(self, uid):
        buttons = [[{"text": f"+ {name}", "callback_data": f"add:{i}"}] for i, (name, _) in enumerate(PRESETS)]
        self.send(uid, "Начнём с одной привычки. Выберите готовую или отправьте /add и своё название. Всего можно добавить до трёх.\n\nНикаких нормативов: вы сами решаете, что означает «да».", buttons + self.app_button())

    def setup_reminder(self, uid):
        user = self.store.user(uid)
        self.send(uid, f"Привычка готова. Когда задавать ежедневный вопрос?\nЧасовой пояс: {user['timezone']}. Изменить: /timezone Europe/Moscow.\nСвоё время: /reminder 20:30.",
                  [[{"text": label, "callback_data": f"time:{value}"} for label, value in [("19:00", "1900"), ("20:00", "2000"), ("21:00", "2100")]]] + self.app_button())

    def prompt(self, uid, day=None, context_hid=None, edit=None):
        day = day or self.store.today(uid).isoformat()
        habits = [h for h in self.store.snapshot(uid, date.fromisoformat(day))["habits"] if not h["archived"] and day in h["tracked_days"]]
        if not habits:
            return self.choose(uid)
        entries = self.store.rows("SELECT e.* FROM entries e JOIN habits h ON h.id=e.habit_id WHERE h.user_id=? AND e.day=?", (uid, day))
        entries = {e["habit_id"]: e for e in entries}
        lines = [f"Как сегодня с привычками? · {day}", ""]
        keyboard = []
        for habit in habits:
            entry = entries.get(habit["id"])
            answer = "да" if entry and entry["value"] else "нет" if entry else "без ответа"
            lines.append(f"{habit['name']} — {answer}")
            rule = self.store.rule_at(habit["id"], day)
            if rule:
                lines.append(f"«Да» = {rule}")
            if habit["streak"]["current"]:
                lines.append(f"🔥 Серия: {habit['streak']['current']} дн.")
            keyboard.append([{"text": f"{'✓ ' if entry and entry['value'] else ''}{habit['name']} · Да", "callback_data": f"a:{habit['id']}:{day}:1"},
                             {"text": f"{'✓ ' if entry and not entry['value'] else ''}Нет", "callback_data": f"a:{habit['id']}:{day}:0"}])
            if entry and not entry["value"]:
                keyboard.append([{"text": f"{habit['name']} · Обстоятельство (по желанию)", "callback_data": f"ctx:{habit['id']}:{day}"}])
        lines.append("\nОтметку можно изменить. Отсутствие ответа считается отдельно.")
        if context_hid is not None:
            habit = self.store.owned(uid, context_hid)
            lines.append(f"\n«{habit['name']}»: хотите отметить обстоятельство? Это необязательно.")
            items = [{"text": label, "callback_data": f"c:{context_hid}:{day}:{key}"} for key, label in CONTEXTS.items()]
            keyboard.extend([items[:2], items[2:]])
        keyboard.extend(self.app_button())
        if edit:
            return self.api.call("editMessageText", chat_id=edit["chat"]["id"], message_id=edit["message_id"],
                                 text="\n".join(lines), reply_markup={"inline_keyboard": keyboard})
        return self.send(uid, "\n".join(lines), keyboard)

    def handle(self, update):
        if "callback_query" in update:
            return self.callback(update["callback_query"])
        msg = update.get("message", {})
        if msg.get("chat", {}).get("type") != "private" or not msg.get("text") or msg.get("from", {}).get("is_bot"):
            return
        uid = msg["from"]["id"]
        words = msg["text"].strip().split()
        if not words:
            return
        if len(words) == 2 and words[0].split("@")[0] == "/start" and words[1].startswith("city_"):
            from .city_players import Players
            code = Players().telegram_code(words[1][5:], msg["from"])
            text = (f"Код для входа в Streaky: {code}. Введи его на том устройстве, где открыл сайт. "
                    "Если ты не начинал вход, просто закрой сообщение.") if code else "Ссылка истекла. Начни вход заново на сайте Streaky."
            self.api.call("sendMessage", chat_id=uid, text=text)
            return
        self.store.ensure_user(uid, msg["from"].get("first_name", ""), msg["chat"]["id"])
        raw = msg["text"].strip().split(maxsplit=1)
        cmd, arg = raw[0].split("@")[0].lower(), raw[1] if len(raw) > 1 else ""
        try:
            if cmd == "/start":
                self.send(uid, "Это Streaky. До трёх привычек, один ежедневный вопрос и ваши отметки — без оценок.\n\n«Да», «нет» и «без ответа» считаются отдельно. /help — все команды.")
                if not self.store.habits(uid):
                    self.choose(uid)
                elif not self.store.user(uid)["onboarded"]:
                    self.setup_reminder(uid)
                else:
                    self.prompt(uid)
            elif cmd == "/add":
                self.store.add_habit(uid, arg)
                self.prompt(uid) if self.store.user(uid)["onboarded"] else self.setup_reminder(uid)
            elif cmd == "/today":
                self.prompt(uid)
            elif cmd == "/week":
                self.send(uid, self.store.report(uid))
            elif cmd == "/habits":
                habits = self.store.habits(uid, active=False)
                self.send(uid, "\n".join(f"{h['id']}. {h['name']}" + (" · архив" if h["archived"] else "") for h in habits) + "\n\n/add название — добавить\n/remove номер — убрать из текущих\n/restore номер — вернуть из архива\n/rename номер название — изменить название\n/rule номер правило — правило «да» с завтрашнего дня", self.app_button())
            elif cmd == "/restore":
                if not arg.isdigit():
                    raise Problem("Укажите номер из /habits: /restore 1.")
                self.store.restore(uid, command_number(arg))
                self.send(uid, "Привычка возвращена. Дни в архиве не добавляются в статистику как дни без ответа.")
            elif cmd in ("/rename", "/rule"):
                parts = arg.split(maxsplit=1)
                if len(parts) != 2 or not parts[0].isdigit():
                    raise Problem(f"Формат: {cmd} номер " + ("название" if cmd == "/rename" else "правило"))
                self.store.edit_habit(uid, command_number(parts[0]), {"name" if cmd == "/rename" else "rule": parts[1]})
                self.send(uid, "Название изменено." if cmd == "/rename" else "Правило изменится завтра. Старые отметки сохраняют прежний смысл.")
            elif cmd == "/remove":
                if not arg.isdigit():
                    raise Problem("Укажите номер из /habits: /remove 1.")
                self.store.archive(uid, command_number(arg))
                self.send(uid, "Привычка убрана из текущих. История остаётся в статистике.")
            elif cmd in ("/reminder", "/timezone"):
                first_setup = not self.store.user(uid)["onboarded"] and bool(self.store.habits(uid))
                self.store.settings(uid, {"reminder" if cmd == "/reminder" else "timezone": arg})
                user = self.store.user(uid)
                self.send(uid, f"Вопрос придёт в {user['reminder']} · {user['timezone']}. Пропущенные во время выключения бота напоминания не досылаются после окончания дня.")
                if first_setup and cmd == "/reminder":
                    self.store.execute("UPDATE users SET onboarded=1 WHERE id=?", (uid,))
                    self.prompt(uid)
            elif cmd in ("/pause", "/resume"):
                self.store.settings(uid, {"paused": cmd == "/pause", "pause_until": arg or None})
                self.send(uid, "Напоминания на паузе. /resume — включить." if cmd == "/pause" else "Напоминания включены.")
            elif cmd == "/delete":
                self.send(uid, "Удалить привычки, отметки и настройки без возможности восстановления?", [[{"text": "Удалить все мои данные", "callback_data": "delete:confirm"}, {"text": "Оставить", "callback_data": "delete:cancel"}]])
            elif cmd == "/export":
                # Bot API accepts multipart uploads; keep the Mini App's CSV export as the single export path.
                if self.webapp_url:
                    self.send(uid, "CSV с вашими отметками: мини-апп → Настройки → Скачать CSV.", self.app_button())
                else:
                    self.send(uid, "CSV доступен в настройках мини-аппа. Для доступа из Telegram настройте WEBAPP_URL. Локальные данные браузера и Telegram хранятся раздельно.")
            else:
                self.send(uid, "Streaky · команды\n/today — отметки за сегодня\n/add название — новая привычка\n/habits — список и управление привычками\n/remove номер — убрать привычку\n/restore номер — вернуть привычку\n/rename номер название — изменить название\n/rule номер правило — новое правило с завтра\n/week — последние 7 дней\n/reminder 21:00 — время вопроса\n/timezone Europe/Moscow — часовой пояс\n/pause или /pause ГГГГ-ММ-ДД — пауза до даты\n/resume — включить напоминания\n/export — выгрузка отметок\n/delete — удалить данные\n\n🔥 Серия — подряд дни с «да». Сегодня без ответа: ждём до конца дня. Лучшая серия остаётся в истории.", self.app_button())
        except Problem as exc:
            self.send(uid, str(exc))

    def callback(self, query):
        uid = query["from"]["id"]
        msg = query.get("message", {})
        if msg.get("chat", {}).get("type") != "private" or msg["chat"]["id"] != uid:
            return self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Откройте личный чат с ботом.")
        try:
            # Callback presses must never recreate deleted accounts.
            self.store.user(uid)
            parts = query.get("data", "").split(":")
            if parts[0] == "add" and len(parts) == 2 and parts[1].isdigit() and command_number(parts[1]) < len(PRESETS):
                self.store.add_habit(uid, *PRESETS[command_number(parts[1])])
                self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Привычка добавлена")
                return self.prompt(uid) if self.store.user(uid)["onboarded"] else self.setup_reminder(uid)
            if parts[0] == "time" and len(parts) == 2 and parts[1] in ("1900", "2000", "2100"):
                self.store.settings(uid, {"reminder": parts[1][:2] + ":" + parts[1][2:]})
                self.store.execute("UPDATE users SET onboarded=1 WHERE id=?", (uid,))
                self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Время сохранено")
                return self.prompt(uid)
            if parts[0] == "a" and len(parts) == 4 and parts[1].isdigit() and parts[3] in ("0", "1"):
                hid, day, value = command_number(parts[1]), parts[2], parts[3] == "1"
                old = self.store.rows("SELECT context,value FROM entries WHERE habit_id=? AND day=?", (hid, day))
                context = old[0]["context"] if not value and old and not old[0]["value"] else None
                self.store.checkin(uid, hid, day, value, context)
                self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Отметка сохранена")
                return self.prompt(uid, day, edit=msg)
            if parts[0] == "ctx" and len(parts) == 3 and parts[1].isdigit():
                hid, day = command_number(parts[1]), parts[2]
                self.store.owned(uid, hid)
                self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Обстоятельство необязательно")
                return self.prompt(uid, day, hid, edit=msg)
            if parts[0] == "c" and len(parts) == 4 and parts[1].isdigit():
                self.store.set_context(uid, command_number(parts[1]), parts[2], parts[3])
                self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Обстоятельство сохранено")
                return self.prompt(uid, parts[2], edit=msg)
            if parts == ["delete", "confirm"]:
                self.store.delete_user(uid)
                self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Данные удалены")
                return self.api.call("editMessageText", chat_id=uid, message_id=msg["message_id"], text="Данные удалены. Напоминания отключены. /start — начать заново.")
            if parts == ["delete", "cancel"]:
                self.api.call("answerCallbackQuery", callback_query_id=query["id"], text="Данные оставлены")
                return self.api.call("editMessageText", chat_id=uid, message_id=msg["message_id"], text="Данные оставлены.")
            raise Problem("Эта кнопка недоступна. Используйте /today.")
        except Problem as exc:
            self.api.call("answerCallbackQuery", callback_query_id=query["id"], text=str(exc)[:190], show_alert=True)

    def tick(self, now=None):
        now = now or datetime.now(timezone.utc)
        for user in self.store.rows("SELECT * FROM users WHERE chat_id IS NOT NULL AND demo=0"):
            local = now.astimezone(ZoneInfo(user["timezone"]))
            if not user["onboarded"] or self.store.is_paused(user, local.date()) or local.strftime("%H:%M") < user["reminder"] or not self.store.habits(user["id"]):
                continue
            day = local.date().isoformat()
            for kind in (["weekly", "daily"] if local.weekday() == 0 else ["daily"]):
                if not self.store.claim_delivery(user["id"], kind, day):
                    continue
                try:
                    if kind == "weekly":
                        self.send(user["id"], self.store.report(user["id"], local.date() - timedelta(days=1)))
                    else:
                        self.prompt(user["id"], day)
                    self.store.delivery_result(user["id"], kind, day, True)
                except TelegramError as exc:
                    self.store.delivery_result(user["id"], kind, day, False)
                    if exc.code == 403:
                        self.store.settings(user["id"], {"paused": True})
                    log.warning("Reminder delivery failed (code %s)", exc.code)
                    if exc.code == 403:
                        break

    def schedule(self):
        while not self.stop.is_set():
            try:
                self.tick()
            except Exception:
                log.error("Reminder worker failed; retrying next cycle")
            self.stop.wait(20)

    def run(self):
        # The tracker and the game can share one token on the same Mac.
        try:
            import fcntl
        except ImportError:
            return self.poll()
        bot_key = hashlib.sha256(self.api.token.encode()).hexdigest()[:16]
        lock_path = Path(tempfile.gettempdir()) / f"streaky-{os.getuid()}-{bot_key}.lock"
        with lock_path.open("a") as lock:
            while not self.stop.is_set():
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    self.status = "shared"
                    self.stop.wait(3)
                    continue
                return self.poll()

    def poll(self):
        try:
            info = self.api.call("getWebhookInfo")
            if info.get("url"):
                self.status = "webhook_active"
                log.error("An existing Telegram webhook is active. Remove it before using long polling.")
                return
            self.api.call("setMyCommands", commands=[{"command": cmd, "description": text} for cmd, text in [
                ("today", "Отметки за сегодня"), ("habits", "Мои привычки"), ("week", "Последние 7 дней"),
                ("reminder", "Время напоминания"), ("pause", "Пауза напоминаний"), ("help", "Все команды")]])
            if self.webapp_url:
                self.api.call("setChatMenuButton", menu_button={"type": "web_app", "text": "Streaky", "web_app": {"url": self.webapp_url}})
        except TelegramError as exc:
            self.status = "error"
            log.error("Telegram setup failed (code %s); check token and network", exc.code)
            return
        self.status = "ready"
        threading.Thread(target=self.schedule, daemon=True, name="reminders").start()
        rows = self.store.rows("SELECT value FROM meta WHERE key='offset'")
        offset = int(rows[0]["value"]) if rows else 0
        while not self.stop.is_set():
            try:
                updates = self.api.call("getUpdates", offset=offset, timeout=25, allowed_updates=["message", "callback_query"])
                self.status = "ready"
                for update in updates:
                    try:
                        self.handle(update)
                    except (ValueError, OverflowError, IndexError, KeyError, TypeError):
                        log.warning("Ignoring invalid Telegram update %s", update["update_id"])
                    except TelegramError as exc:
                        if exc.code not in (400, 403):
                            raise
                        log.warning("Telegram update response failed (code %s)", exc.code)
                    offset = update["update_id"] + 1
                    self.store.execute("INSERT INTO meta VALUES('offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (str(offset),))
            except TelegramError as exc:
                self.status = "reconnecting"
                log.warning("Telegram polling failed (code %s); retrying", exc.code)
                self.stop.wait(5)
            except Exception:
                log.error("Update processing failed; retrying")
                self.stop.wait(5)
