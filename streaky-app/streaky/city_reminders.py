"""Daily Telegram reminders for unfinished San Estero missions."""
import json
import re
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .core import Problem

DEFAULTS = {"enabled": False, "time": "20:00", "timezone": "", "blocked": False}
KINDS = ("main", "habit", "once")
OPTIONS = {"days": list(range(7)), "kinds": list(KINDS), "tone": "bold", "extra_times": []}
EPOCH = date(1970, 1, 1)


def valid_time(value):
    return isinstance(value, str) and re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value)


def read_options(raw):
    return {**OPTIONS, **(json.loads(raw) if raw else {})}


def validated_options(values, saved, enabled, clock):
    options = {key: values.get(key, saved[key]) for key in OPTIONS}
    days, kinds, times = options["days"], options["kinds"], options["extra_times"]
    if not isinstance(days, list) or len(days) > 7 or any(type(day) is not int or day not in range(7) for day in days) or enabled and not days:
        raise Problem("Выбери дни недели для напоминаний.")
    if not isinstance(kinds, list) or len(kinds) > len(KINDS) or any(kind not in KINDS for kind in kinds) or enabled and not kinds:
        raise Problem("Выбери типы миссий для напоминаний.")
    if options["tone"] not in ("bold", "calm"):
        raise Problem("Выбери тон напоминаний.")
    if not isinstance(times, list) or len(times) > 2 or any(not valid_time(value) for value in times):
        raise Problem("Укажи время каждого уведомления.")
    if [clock, *times] != sorted(set((clock, *times))):
        raise Problem("Укажи время уведомлений по порядку, без повторов.")
    return {**options, "days": sorted(set(days)), "kinds": [kind for kind in KINDS if kind in kinds]}


def reminder_settings(players, token, values=None):
    with players.connect() as db:
        player = players.player(db, token)["id"]
        row = db.execute("""
            SELECT r.enabled,r.time,r.timezone,r.blocked,p.options
            FROM reminders r LEFT JOIN reminder_preferences p ON r.player=p.player WHERE r.player=?
            """, (player,)).fetchone()
        options = read_options(row["options"] if row else None)
        if values is not None:
            enabled = values.get("enabled")
            clock = values.get("time")
            zone = values.get("timezone")
            if type(enabled) is not bool or not valid_time(clock):
                raise Problem("Укажи время в формате ЧЧ:ММ.")
            if not isinstance(zone, str) or not 1 <= len(zone) <= 64:
                raise Problem("Укажи часовой пояс, например Europe/Moscow.")
            try:
                ZoneInfo(zone)
            except (ZoneInfoNotFoundError, ValueError):
                raise Problem("Неизвестный часовой пояс. Пример: Europe/Moscow.") from None
            options = validated_options(values, options, enabled, clock)
            db.execute("""
                INSERT INTO reminders(player, enabled, time, timezone) VALUES(?,?,?,?)
                ON CONFLICT(player) DO UPDATE SET enabled=excluded.enabled,
                time=excluded.time, timezone=excluded.timezone, blocked=0
                """, (player, enabled, clock, zone))
            db.execute("""
                INSERT INTO reminder_preferences(player, options) VALUES(?,?)
                ON CONFLICT(player) DO UPDATE SET options=excluded.options
                """, (player, json.dumps(options)))
            return {"enabled":enabled, "time":clock, "timezone":zone, "blocked":False, **options}
        if not row:
            return {**DEFAULTS, **options}
        return {"enabled":bool(row["enabled"]), "time":row["time"], "timezone":row["timezone"],
                "blocked":bool(row["blocked"]), **options}


def unfinished_missions(game, today, kinds=KINDS):
    origin = game.get("origin")
    if type(origin) is not int:
        return 0
    day = (today - EPOCH).days - origin // 86_400_000
    weekday = today.isoweekday() % 7
    made_today = set()
    made_once = set()
    for event in game["history"]:
        if not isinstance(event, dict) or not isinstance(event.get("id"), str):
            continue
        if event.get("day") == day:
            made_today.add(event["id"])
        if event.get("kind") == "once":
            made_once.add(event["id"])
    count = 0
    for task in game["tasks"]:
        if not isinstance(task, dict) or not isinstance(task.get("id"), str) or task.get("archived"):
            continue
        kind = task.get("kind")
        if kind not in kinds:
            continue
        if kind == "once":
            due = task.get("due")
            if task["id"] not in made_once and (due is None or type(due) is int and due <= day):
                count += 1
        elif kind in ("main", "habit"):
            completed, target = game.get("mainCount"), game.get("target")
            if kind == "main" and type(completed) is int and type(target) is int and completed >= target:
                continue
            days = task.get("days")
            if task["id"] not in made_today and isinstance(days, list) and weekday in days:
                count += 1
    return count


def due_reminders(players, now):
    due = []
    with players.connect() as db:
        rows = db.execute("""
            SELECT r.*, p.telegram, p.game, prefs.options, prefs.last_slot
            FROM reminders r JOIN players p ON p.id=r.player
            LEFT JOIN reminder_preferences prefs ON prefs.player=r.player
            WHERE r.enabled=1 AND r.blocked=0 AND p.blocked=0 AND p.game IS NOT NULL
            """)
        for row in rows:
            zone = ZoneInfo(row["timezone"])
            today = now.astimezone(zone).date()
            day = today.isoformat()
            options = read_options(row["options"])
            if today.isoweekday() % 7 not in options["days"]:
                continue
            last_slot = (row["last_slot"] or 0) if row["last_day"] == day else -1
            scheduled = enumerate([row["time"], *options["extra_times"]])
            due_slots = [
                slot for slot, clock in scheduled
                if slot > last_slot and timedelta() <= now - datetime.combine(
                    today, time.fromisoformat(clock), zone).astimezone(timezone.utc) < timedelta(hours=1)
            ]
            if not due_slots:
                continue
            count = unfinished_missions(json.loads(row["game"]), today, options["kinds"])
            if count:
                slot = max(due_slots)
                # Claim before calling Telegram so a restart or concurrent worker cannot send it twice.
                db.execute("UPDATE reminders SET last_day=? WHERE player=?", (day, row["player"]))
                db.execute("""
                    INSERT INTO reminder_preferences(player, options, last_slot) VALUES(?,?,?)
                    ON CONFLICT(player) DO UPDATE SET last_slot=excluded.last_slot
                    """, (row["player"], json.dumps(options), slot))
                due.append((row["telegram"], count, options["tone"], slot))
    return due


def mark_chat_blocked(players, telegram, blocked):
    with players.connect() as db:
        db.execute("""UPDATE reminders SET blocked=? WHERE blocked<>? AND
                      player=(SELECT id FROM players WHERE telegram=?)""", (blocked, blocked, telegram))
