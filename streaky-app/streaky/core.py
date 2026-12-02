"""Shared domain for the bot and Mini App. Python standard library only."""
import csv
import hashlib
import hmac
import io
import json
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from urllib.parse import parse_qsl
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

CONTEXTS = {"busy": "Много дел", "away": "Вне дома", "forgot": "Забыл(а)", "other": "Другое"}
PRESETS = [("Выпить воду", "water"), ("Сделать зарядку", "move"), ("Почитать", "read")]
ICONS = {"water", "move", "read", "spark", "walk", "create"}


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def validate_init_data(raw, token, now=None):
    try:
        pairs = parse_qsl(raw, keep_blank_values=True, strict_parsing=True)
        values = dict(pairs)
        if len(values) != len(pairs):
            raise ValueError()
        received = values.pop("hash")
        check = "\n".join(f"{key}={value}" for key, value in sorted(values.items()))
        secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
        expected = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
        age = (time.time() if now is None else now) - int(values["auth_date"])
        if not token or not hmac.compare_digest(expected, received) or not -30 <= age <= 86400:
            raise ValueError()
        user = json.loads(values["user"])
        if type(user["id"]) is not int or user["id"] <= 0:
            raise ValueError()
        return user
    except (ValueError, KeyError, TypeError):
        raise Problem("Откройте мини-апп заново через Telegram.", 401) from None


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self.db.executescript("""
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Europe/Moscow',
                reminder TEXT NOT NULL DEFAULT '21:00', paused INTEGER NOT NULL DEFAULT 0,
                chat_id INTEGER, created TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS habits (
                id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL, icon TEXT NOT NULL, created TEXT NOT NULL, archived TEXT
            );
            CREATE TABLE IF NOT EXISTS entries (
                habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
                day TEXT NOT NULL, value INTEGER NOT NULL CHECK(value IN (0,1)), context TEXT,
                updated TEXT NOT NULL, PRIMARY KEY(habit_id, day)
            );
            CREATE TABLE IF NOT EXISTS deliveries (
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
                day TEXT NOT NULL, state TEXT NOT NULL, updated REAL NOT NULL, attempts INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY(user_id, kind, day)
            );
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS habit_rules (
                habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
                effective_from TEXT NOT NULL, rule TEXT NOT NULL,
                PRIMARY KEY(habit_id,effective_from)
            );
            CREATE TABLE IF NOT EXISTS habit_breaks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
                start TEXT NOT NULL, end TEXT
            );
        """)
        # Additive migrations preserve profiles created by the first local MVP.
        columns = {r["name"] for r in self.db.execute("PRAGMA table_info(users)")}
        with self.db:
            if "pause_until" not in columns:
                self.db.execute("ALTER TABLE users ADD COLUMN pause_until TEXT")
            if "onboarded" not in columns:
                self.db.execute("ALTER TABLE users ADD COLUMN onboarded INTEGER NOT NULL DEFAULT 0")
                self.db.execute("UPDATE users SET onboarded=1 WHERE id IN (SELECT user_id FROM habits)")
            self.db.execute("""INSERT INTO habit_breaks(habit_id,start)
                SELECT id, archived FROM habits WHERE archived IS NOT NULL
                AND id NOT IN (SELECT habit_id FROM habit_breaks)""")

    @contextmanager
    def transaction(self):
        with self.lock:
            outer = not self.db.in_transaction
            if outer:
                self.db.execute("BEGIN")
            try:
                yield
            except Exception:
                if outer:
                    self.db.rollback()
                raise
            else:
                if outer:
                    self.db.commit()

    def rows(self, sql, args=()):
        with self.lock:
            return [dict(row) for row in self.db.execute(sql, args).fetchall()]

    def execute(self, sql, args=()):
        with self.transaction():
            return self.db.execute(sql, args).lastrowid

    def user(self, uid):
        rows = self.rows("SELECT * FROM users WHERE id=?", (uid,))
        if not rows:
            raise Problem("Пользователь не найден.", 404)
        return rows[0]

    def ensure_user(self, uid, name, chat_id=None, demo=False):
        with self.transaction():
            self.db.execute("INSERT OR IGNORE INTO users(id,name,created,chat_id,demo) VALUES(?,?,?,?,?)",
                            (uid, str(name)[:80], datetime.now(timezone.utc).isoformat(), chat_id, int(demo)))
            if chat_id is not None:
                self.db.execute("UPDATE users SET chat_id=? WHERE id=?", (chat_id, uid))
        return self.user(uid)

    def today(self, uid, now=None):
        return (now or datetime.now(timezone.utc)).astimezone(ZoneInfo(self.user(uid)["timezone"])).date()

    def habits(self, uid, active=True):
        return self.rows("SELECT * FROM habits WHERE user_id=?" + (" AND archived IS NULL" if active else "") + " ORDER BY id", (uid,))

    def owned(self, uid, hid):
        rows = self.rows("SELECT * FROM habits WHERE id=? AND user_id=?", (hid, uid))
        if not rows:
            raise Problem("Привычка не найдена.", 404)
        return rows[0]

    @staticmethod
    def validate_habit(name, icon, rule=""):
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 60:
            raise Problem("Название должно содержать от 1 до 60 символов.")
        if not isinstance(icon, str) or icon not in ICONS:
            raise Problem("Выберите значок из списка.")
        if not isinstance(rule, str) or len(rule.strip()) > 160:
            raise Problem("Правило должно быть не длиннее 160 символов.")

    def add_habit(self, uid, name, icon="spark", rule=""):
        self.validate_habit(name, icon, rule)
        with self.transaction():
            if len(self.habits(uid)) >= 3:
                raise Problem("Можно отслеживать до трёх привычек. Сначала уберите одну из текущих.")
            if any(h["name"].casefold() == name.strip().casefold() for h in self.habits(uid)):
                raise Problem("Такая привычка уже есть.")
            created = self.today(uid).isoformat()
            hid = self.db.execute("INSERT INTO habits(user_id,name,icon,created) VALUES(?,?,?,?)",
                                  (uid, name.strip(), icon, created)).lastrowid
            self.db.execute("INSERT INTO habit_rules VALUES(?,?,?)", (hid, created, rule.strip()))
            return hid

    def edit_habit(self, uid, hid, data):
        with self.transaction():
            habit = self.owned(uid, hid)
            name, icon = data.get("name", habit["name"]), data.get("icon", habit["icon"])
            rule = data.get("rule", "")
            self.validate_habit(name, icon, rule)
            if not habit["archived"] and any(h["id"] != hid and h["name"].casefold() == name.strip().casefold() for h in self.habits(uid)):
                raise Problem("Такая привычка уже есть.")
            self.db.execute("UPDATE habits SET name=?,icon=? WHERE id=?", (name.strip(), icon, hid))
            if "rule" in data:
                # Today's answers retain their original meaning; changes apply tomorrow.
                effective = (self.today(uid) + timedelta(days=1)).isoformat()
                self.db.execute("INSERT INTO habit_rules VALUES(?,?,?) ON CONFLICT(habit_id,effective_from) DO UPDATE SET rule=excluded.rule",
                                (hid, effective, rule.strip()))

    def rule_at(self, hid, day):
        rows = self.rows("SELECT rule FROM habit_rules WHERE habit_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1", (hid, day))
        return rows[0]["rule"] if rows else ""

    def archive(self, uid, hid):
        with self.transaction():
            habit = self.owned(uid, hid)
            if habit["archived"]:
                return
            today = self.today(uid).isoformat()
            self.db.execute("UPDATE habits SET archived=? WHERE id=?", (today, hid))
            self.db.execute("INSERT INTO habit_breaks(habit_id,start) VALUES(?,?)", (hid, today))

    def restore(self, uid, hid):
        with self.transaction():
            habit = self.owned(uid, hid)
            if not habit["archived"]:
                return
            if len(self.habits(uid)) >= 3:
                raise Problem("Сначала освободите место: можно отслеживать до трёх привычек.")
            if any(h["name"].casefold() == habit["name"].casefold() for h in self.habits(uid)):
                raise Problem("У текущей привычки уже есть такое название. Сначала измените её название.")
            self.db.execute("UPDATE habit_breaks SET end=? WHERE habit_id=? AND end IS NULL", (self.today(uid).isoformat(), hid))
            self.db.execute("UPDATE habits SET archived=NULL WHERE id=?", (hid,))

    @staticmethod
    def tracked(habit, day, breaks):
        return habit["created"] <= day and not any(b["start"] <= day and (b["end"] is None or day < b["end"]) for b in breaks)

    def checkin(self, uid, hid, day, value, context=None):
        habit = self.owned(uid, hid)
        try:
            selected = date.fromisoformat(day)
        except (ValueError, TypeError):
            raise Problem("Некорректная дата.") from None
        today = self.today(uid)
        if habit["archived"] or not max(date.fromisoformat(habit["created"]), today - timedelta(days=6)) <= selected <= today:
            raise Problem("Можно менять отметки за последние 7 дней после добавления привычки.")
        breaks = self.rows("SELECT * FROM habit_breaks WHERE habit_id=?", (hid,))
        if not self.tracked(habit, day, breaks) and not self.rows("SELECT day FROM entries WHERE habit_id=? AND day=?", (hid, day)):
            raise Problem("В этот день привычка была в архиве и не отслеживалась.")
        if type(value) is not bool and value is not None:
            raise Problem("Отметка должна быть «да» или «нет».")
        if context is not None and (not isinstance(context, str) or context not in CONTEXTS):
            raise Problem("Неизвестное обстоятельство.")
        if value is None:
            self.execute("DELETE FROM entries WHERE habit_id=? AND day=?", (hid, day))
        else:
            self.execute("""INSERT INTO entries VALUES(?,?,?,?,?) ON CONFLICT(habit_id,day)
                DO UPDATE SET value=excluded.value, context=excluded.context, updated=excluded.updated""",
                         (hid, day, int(value), context if not value else None, datetime.now(timezone.utc).isoformat()))

    def set_context(self, uid, hid, day, context):
        habit = self.owned(uid, hid)
        if habit["archived"] or not isinstance(context, str) or context not in CONTEXTS:
            raise Problem("Обстоятельство недоступно.")
        rows = self.rows("SELECT * FROM entries WHERE habit_id=? AND day=? AND value=0", (hid, day))
        if not rows:
            raise Problem("Сначала поставьте отметку «нет».")
        self.checkin(uid, hid, day, False, context)

    def settings(self, uid, data):
        user = self.user(uid)
        tz = data.get("timezone", user["timezone"])
        reminder = data.get("reminder", user["reminder"])
        paused = data.get("paused", self.is_paused(user))
        pause_until = data.get("pause_until", user["pause_until"]) or None
        try:
            if not isinstance(tz, str):
                raise ValueError()
            ZoneInfo(tz)
        except (ZoneInfoNotFoundError, ValueError):
            raise Problem("Укажите часовой пояс, например Europe/Moscow.") from None
        try:
            if not isinstance(reminder, str) or len(reminder) != 5 or datetime.strptime(reminder, "%H:%M").strftime("%H:%M") != reminder:
                raise ValueError()
        except ValueError:
            raise Problem("Время должно быть в формате ЧЧ:ММ.") from None
        if type(paused) is not bool:
            raise Problem("Некорректное значение паузы.")
        if paused and pause_until:
            try:
                selected = date.fromisoformat(pause_until)
            except (ValueError, TypeError):
                raise Problem("Укажите дату возобновления напоминаний.") from None
            if selected <= datetime.now(timezone.utc).astimezone(ZoneInfo(tz)).date():
                raise Problem("Дата возобновления должна быть позже сегодняшнего дня.")
        self.execute("UPDATE users SET timezone=?,reminder=?,paused=?,pause_until=? WHERE id=?", (tz, reminder, int(paused), pause_until if paused else None, uid))

    def is_paused(self, user, day=None):
        day = day or datetime.now(timezone.utc).astimezone(ZoneInfo(user["timezone"])).date()
        return bool(user["paused"] and (not user["pause_until"] or day.isoformat() < user["pause_until"]))

    def onboard(self, uid, data):
        with self.transaction():
            if self.user(uid)["onboarded"] or self.habits(uid, active=False):
                raise Problem("Первый запуск уже завершён.")
            self.settings(uid, data)
            self.add_habit(uid, data.get("name"), data.get("icon", "spark"), data.get("rule", ""))
            self.execute("UPDATE users SET onboarded=1 WHERE id=?", (uid,))

    def streak(self, habit, end):
        rows = self.rows("SELECT day,value FROM entries WHERE habit_id=? AND day<=? ORDER BY day", (habit["id"], end.isoformat()))
        yes_days = {date.fromisoformat(row["day"]) for row in rows if row["value"]}
        best = run = 0
        previous = None
        for day in sorted(yes_days):
            run = run + 1 if previous and day == previous + timedelta(days=1) else 1
            best = max(best, run)
            previous = day
        answered = next((row for row in reversed(rows) if row["day"] == end.isoformat()), None)
        pending = answered is None
        cursor = end - timedelta(days=1) if pending else end
        current = 0
        if not habit["archived"] or habit["archived"] > end.isoformat():
            while cursor in yes_days:
                current += 1
                cursor -= timedelta(days=1)
        return {"current": current, "best": best, "pending_today": pending,
                "through": (end - timedelta(days=1) if pending else end).isoformat() if current else None}

    def snapshot(self, uid, end=None):
        user = self.user(uid)
        today = self.today(uid)
        user["paused"] = self.is_paused(user, today)
        if not user["paused"]:
            user["pause_until"] = None
        end = end or today
        days = [(end - timedelta(days=6-i)).isoformat() for i in range(7)]
        habits = self.habits(uid, active=False)
        entries = self.rows("SELECT e.* FROM entries e JOIN habits h ON h.id=e.habit_id WHERE h.user_id=? AND e.day BETWEEN ? AND ?", (uid, days[0], days[-1]))
        for habit in habits:
            breaks = self.rows("SELECT start,end FROM habit_breaks WHERE habit_id=?", (habit["id"],))
            habit["tracked_days"] = [d for d in days if self.tracked(habit, d, breaks)]
            habit["entries"] = {e["day"]: {"value": bool(e["value"]), "context": e["context"]} for e in entries if e["habit_id"] == habit["id"]}
            eligible = habit["tracked_days"]
            # An explicit entry on the day of archiving still belongs in the report.
            eligible = sorted(set(eligible) | set(habit["entries"]))
            habit["tracked_days"] = eligible
            habit["rules"] = self.rows("SELECT effective_from,rule FROM habit_rules WHERE habit_id=? ORDER BY effective_from", (habit["id"],))
            habit["rule"] = self.rule_at(habit["id"], today.isoformat())
            upcoming = [r for r in habit["rules"] if r["effective_from"] > today.isoformat()]
            habit["next_rule"] = upcoming[0] if upcoming else None
            habit["streak"] = self.streak(habit, end)
            habit["stats"] = {"yes": sum(e["value"] for e in habit["entries"].values()),
                              "no": sum(not e["value"] for e in habit["entries"].values()),
                              "missing": len([d for d in eligible if d not in habit["entries"]]), "total": len(eligible)}
        contexts = [{"key": key, "label": label, "count": sum(e["context"] == key and e["value"] == 0 for e in entries)} for key, label in CONTEXTS.items()]
        user.pop("chat_id", None)
        return {"user": user, "today": today.isoformat(), "days": days, "habits": habits, "contexts": contexts}

    def report(self, uid, end=None):
        state = self.snapshot(uid, end)
        lines = [f"Ваши отметки · {state['days'][0]} — {state['days'][-1]}"]
        for habit in state["habits"]:
            s = habit["stats"]
            if s["total"]:
                lines.append(f"\n{habit['name']}: да — {s['yes']} из {s['total']} дней; нет — {s['no']}; без ответа — {s['missing']}.")
                missed = [d for d, e in habit["entries"].items() if not e["value"]]
                if missed:
                    lines.append("Отметки «нет»: " + "; ".join(f"{d}" + (f" — {CONTEXTS[habit['entries'][d]['context']]}" if habit['entries'][d]['context'] else "") for d in sorted(missed)) + ".")
                streak = habit["streak"]
                lines.append(f"🔥 Серия на {state['days'][-1]}: {streak['current']}; лучшая к этой дате: {streak['best']}.")
        for item in state["contexts"]:
            if item["count"]:
                lines.append(f"«{item['label']}» отмечено при ответе «нет»: {item['count']} раз.")
        lines.append("\nТолько ваши отметки. Обстоятельства не объясняют причину и не доказывают связь.")
        return "\n".join(lines)

    def export(self, uid):
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(["habit_id", "habit", "date", "answer", "context", "rule"])
        for row in self.rows("SELECT h.id,h.name,e.day,e.value,e.context FROM entries e JOIN habits h ON h.id=e.habit_id WHERE h.user_id=? ORDER BY e.day,h.id", (uid,)):
            def safe(value):
                return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r", "\n")) else value
            writer.writerow([row["id"], safe(row["name"]), row["day"], "да" if row["value"] else "нет", CONTEXTS.get(row["context"], ""), safe(self.rule_at(row["id"], row["day"]))])
        return "\ufeff" + buffer.getvalue()

    def delete_user(self, uid):
        with self.transaction():
            self.db.execute("DELETE FROM users WHERE id=?", (uid,))
            self.db.execute("DELETE FROM meta WHERE key=?", (f"sample:{uid}",))

    def claim_delivery(self, uid, kind, day, now=None):
        now = time.time() if now is None else now
        with self.transaction():
            existing = self.rows("SELECT * FROM deliveries WHERE user_id=? AND kind=? AND day=?", (uid, kind, day))
            if existing and (existing[0]["state"] == "sent" or now - existing[0]["updated"] < 120 or existing[0]["attempts"] >= 5):
                return False
            self.db.execute("""INSERT INTO deliveries VALUES(?,?,?,'sending',?,1)
                ON CONFLICT(user_id,kind,day) DO UPDATE SET state='sending',updated=excluded.updated,attempts=attempts+1""", (uid, kind, day, now))
            return True

    def delivery_result(self, uid, kind, day, success):
        self.execute("UPDATE deliveries SET state=?,updated=? WHERE user_id=? AND kind=? AND day=?", ("sent" if success else "failed", time.time(), uid, kind, day))
