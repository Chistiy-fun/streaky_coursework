"""Telegram chat for the San Estero game."""
import hashlib
import logging
import sqlite3
import threading
from datetime import datetime, timezone
from urllib.parse import urljoin

from .bot import TelegramError
from .city_reminders import due_reminders, mark_chat_blocked

TITLE = "streaky. · Сан-Эстеро"
INVITE = "Загляни в город и выбери свою миссию на сегодня."
OPEN_GAME = "Войти в Сан-Эстеро"
REMINDER_LINES = (
    "Неон уже включили. Ты сегодня в деле или просто мимо проезжаешь?",
    "План «потом» снова в деле? Сан-Эстеро предлагает план получше.",
    "Главный герой пропустил свою сцену. Дубль два?",
    "У тебя эффектный выход. Осталось выйти на задание.",
    "Город не спит. И твой список дел явно на его стороне.",
    "Миссии уже пустили слух, что ты сбежал из города. Опровергнешь?",
    "Сан-Эстеро, вечерняя сводка. Дела всё ещё на свободе.",
)
log = logging.getLogger("streaky.city_bot")


class CityBot:
    def __init__(self, players, api, url):
        self.players, self.api, self.url = players, api, url
        self.stop = threading.Event()

    def game_button(self, label=OPEN_GAME):
        return {"inline_keyboard": [[{"text": label, "web_app": {"url": self.url}}]]}

    def handle(self, update):
        msg = update.get("message", {})
        chat, sender = msg.get("chat", {}), msg.get("from", {})
        if chat.get("type") != "private" or sender.get("is_bot") or chat.get("id") != sender.get("id"):
            return
        words = msg.get("text", "").split()
        if not words:
            return
        uid = sender["id"]
        mark_chat_blocked(self.players, uid, False)
        command = words[0].split("@")[0].lower()
        if command == "/start" and len(words) == 2 and words[1].startswith("city_"):
            code = self.players.telegram_code(words[1][5:], sender)
            text = (f"Код для входа в Streaky: {code}. Введи его на устройстве, где открыл сайт."
                    if code else "Ссылка истекла. Запроси новый код на сайте.")
            return self.api.call("sendMessage", chat_id=uid, text=text)
        keyboard = self.game_button()
        caption = f"<b>{TITLE}</b>\n\n{INVITE}"
        try:
            return self.api.call("sendPhoto", chat_id=uid,
                                 photo=urljoin(self.url, "assets/telegram-welcome.png"),
                                 caption=caption, parse_mode="HTML", reply_markup=keyboard)
        except TelegramError as error:
            if error.code != 400:
                raise
            # Some tunnels serve the page to users but block Telegram's image fetcher.
            return self.api.call("sendMessage", chat_id=uid, text=caption,
                                 parse_mode="HTML", reply_markup=keyboard)

    def send_reminders(self, now):
        for uid, count, tone, slot in due_reminders(self.players, now):
            line = (REMINDER_LINES[(now.date().toordinal() + uid + slot) % len(REMINDER_LINES)]
                    if tone == "bold" else "На сегодня ещё есть дела. Загляни в список миссий.")
            try:
                self.api.call("sendMessage", chat_id=uid, reply_markup=self.game_button("На задание"),
                              text=f"🌆 {line}\n\nОсталось выполнить: {count}.")
            except TelegramError as error:
                if error.code == 403:
                    mark_chat_blocked(self.players, uid, True)
                log.warning("Reminder delivery failed (Telegram %s)", error.code)

    def schedule_reminders(self):
        while not self.stop.is_set():
            try:
                if self.url:
                    self.send_reminders(datetime.now(timezone.utc))
            except sqlite3.Error:
                log.warning("Could not check the reminder schedule")
            self.stop.wait(20)

    def run(self, *, manage_menu=True):
        key = hashlib.sha256(self.api.token.encode()).hexdigest()
        with self.players.connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS bot_offsets(bot TEXT PRIMARY KEY, offset INTEGER NOT NULL)")
            row = db.execute("SELECT offset FROM bot_offsets WHERE bot=?", (key,)).fetchone()
        offset = row[0] if row else 0
        configured = False
        while not self.stop.is_set():
            try:
                if not configured:
                    if self.api.call("getWebhookInfo").get("url"):
                        log.error("Telegram webhook is active. Stop it before using long polling.")
                        self.stop.wait(30)
                        continue
                    self.api.call("setMyDescription", description=f"{TITLE}\n\n{INVITE}")
                    self.api.call("deleteMyCommands")
                    if manage_menu and self.url:
                        self.api.call("setChatMenuButton", menu_button={"type":"web_app","text":OPEN_GAME,"web_app":{"url":self.url}})
                    configured = True
                    threading.Thread(target=self.schedule_reminders, daemon=True, name="city-reminders").start()
                if not self.url:
                    self.stop.wait(1)
                    continue
                updates = self.api.call("getUpdates", offset=offset, timeout=20, allowed_updates=["message"])
                for update in updates:
                    try:
                        self.handle(update)
                    except TelegramError as error:
                        if error.code not in (400, 403):
                            raise
                    next_offset = update["update_id"] + 1
                    with self.players.connect() as db:
                        db.execute("INSERT OR REPLACE INTO bot_offsets VALUES(?,?)", (key,next_offset))
                    offset = next_offset
            except (TelegramError, sqlite3.Error) as error:
                log.warning("Telegram worker will retry: %s", error)
                self.stop.wait(5)
