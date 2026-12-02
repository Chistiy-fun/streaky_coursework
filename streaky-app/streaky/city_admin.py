"""Telegram-authorized player management and daily activity totals."""

import csv
import io
import json
import time
import unicodedata
from datetime import datetime, timezone

from .city_players import history_xp, player_name
from .core import Problem

DAY = 86400
PAGE_SIZE = 20
ROLE_NAMES = {"owner": "Владелец", "admin": "Администратор", "player": "Игрок"}
DECOR = {"radio", "record", "amber", "mint", "violet", "sunset"}
POSTERS = {"boulevard", "skyline", "terrace", "card-0", "card-1", "card-2", "card-3"}


def admin_actor(players, db, token):
    actor = players.player(db, token)
    if players.role(actor) == "player":
        raise Problem("Доступ только для администраторов.", 403)
    return actor


def activity_totals(db, player, today):
    return dict(db.execute("""
        SELECT COALESCE(SUM(visits),0) AS visits, MAX(last_seen) AS lastSeen,
               COUNT(CASE WHEN day>=? THEN 1 END) AS activeDays,
               COALESCE(SUM(CASE WHEN day>=? THEN visits END),0) AS visits30,
               COALESCE(SUM(CASE WHEN day>=? THEN seconds END),0) AS seconds30
        FROM player_activity WHERE player=?
        """, (today-29, today-29, today-29, player)).fetchone())


def record_visit(players, token, *, continued=True, now=None):
    now = int(time.time()) if now is None else now
    with players.connect() as db:
        user = players.player(db, token)
        previous = db.execute("""
            SELECT last_seen FROM player_activity WHERE player=? ORDER BY day DESC LIMIT 1
            """, (user["id"],)).fetchone()
        elapsed = now - previous["last_seen"] if previous else None
        if elapsed is None or elapsed > 0:
            visits = int(elapsed is None or elapsed >= 1800)
            seconds = elapsed if continued and elapsed is not None and elapsed <= 90 else 0
            db.execute("""
                INSERT INTO player_activity(player,day,visits,seconds,last_seen) VALUES(?,?,?,?,?)
                ON CONFLICT(player,day) DO UPDATE SET visits=visits+excluded.visits,
                  seconds=seconds+excluded.seconds,last_seen=excluded.last_seen
                """, (user["id"], now//DAY, visits, seconds, now))
        return {"role": players.role(user), "revision": user["revision"]}


def player_summary(players, row):
    return {"id": row["id"], "name": row["name"], "xp": row["ranked_xp"], "joined": row["joined"],
            "role": players.role(row), "blocked": bool(row["blocked"])}


def list_players(players, token, query, page):
    with players.connect() as db:
        admin_actor(players, db, token)
        db.create_function("casefold", 1, str.casefold)
        rows = db.execute("""
            SELECT p.id,p.telegram,p.name,p.ranked_xp,p.joined,p.admin,p.blocked,
                        (SELECT last_seen FROM player_activity WHERE player=p.id
                         ORDER BY day DESC LIMIT 1) AS lastSeen
            FROM players p WHERE instr(casefold(p.name),?)>0 OR CAST(id AS TEXT)=?
            ORDER BY id DESC LIMIT ? OFFSET ?
            """, (query.casefold(), query.lstrip("#№"), PAGE_SIZE+1, page*PAGE_SIZE)).fetchall()
        return {"rows": [{**player_summary(players, row), "lastSeen": row["lastSeen"]} for row in rows[:PAGE_SIZE]],
                "page": page, "more": len(rows) > PAGE_SIZE,
                "total": db.execute("SELECT count(*) FROM players").fetchone()[0]}


def player_stats(db, player, today):
    game = json.loads(player["game"]) if player["game"] else {}
    stats = activity_totals(db, player["id"], today)
    history = game.get("history", [])
    origin = game.get("origin")
    days = [
        today - (origin//(DAY*1000) + event["day"])
        for event in history if type(origin) is int and isinstance(event, dict) and type(event.get("day")) is int
    ]
    stats.update(missions=len(history), missions7=sum(0<=day<7 for day in days),
                 missions30=sum(0<=day<30 for day in days))
    return stats


def player_detail(players, db, actor, target):
    owner = players.role(actor) == "owner"
    role = players.role(target)
    return {**player_summary(players, target), "revision": target["revision"],
            "canEdit": owner or role == "player", "canSetRole": owner and role != "owner",
            "canDelete": role != "owner" and (owner or role == "player"),
            "canBlock": (owner or role == "player") and role != "owner",
            "grants": json.loads(target["grants"]), "stats": player_stats(db, target, int(time.time())//DAY)}


def target_player(db, player_id):
    if type(player_id) is not int or not 1<=player_id<2**53:
        raise Problem("Некорректный номер игрока.")
    target = db.execute("SELECT * FROM players WHERE id=?", (player_id,)).fetchone()
    if not target:
        raise Problem("Игрок не найден.", 404)
    return target


def get_player(players, token, player_id):
    with players.connect() as db:
        actor = admin_actor(players, db, token)
        return player_detail(players, db, actor, target_player(db, player_id))


def export_datetime(value):
    return datetime.fromtimestamp(value, timezone.utc).strftime("%Y-%m-%d %H:%M:%S") if value is not None else ""


def export_name(name):
    normalized = "".join(char for char in unicodedata.normalize("NFKC", name) if char.isprintable()).lstrip()
    if normalized.startswith(("=", "+", "-", "@")) or name.startswith(("\t", "\r", "\n")):
        # A visible prefix remains ordinary text if a spreadsheet re-saves the CSV.
        return "Ник: " + name
    return name


def export_metrics(players, token):
    with players.connect(read_only=True) as db:
        admin_actor(players, db, token)
        now = int(time.time())
        today = now//DAY
        report = io.StringIO(newline="")
        writer = csv.writer(report, delimiter=";")
        writer.writerow((
            "ID игрока", "Ник", "Роль", "Доступ", "Регистрация (UTC)", "Последняя активность (UTC)", "XP",
            "Входы за всё время", "Входы за 30 дней", "Активные дни из 30", "Время за 30 дней (мин, оценка)",
            "Миссии за 7 дней", "Миссии за 30 дней", "Миссии в текущей истории", "Темп за неделю (миссий в день)",
        ))
        for player in db.execute("SELECT id,name,telegram,admin,blocked,joined,ranked_xp,game FROM players ORDER BY id"):
            stats = player_stats(db, player, today)
            writer.writerow((
                player["id"], export_name(player["name"]), ROLE_NAMES[players.role(player)],
                "Приостановлен" if player["blocked"] else "Активен",
                export_datetime(player["joined"]), export_datetime(stats["lastSeen"]), player["ranked_xp"],
                stats["visits"], stats["visits30"], stats["activeDays"], (stats["seconds30"]+30)//60,
                stats["missions7"], stats["missions30"], stats["missions"],
                f'{stats["missions7"]/7:.1f}'.replace(".", ","),
            ))
    return f"streaky-metrics-{export_datetime(now)[:10]}.csv", report.getvalue().encode("utf-8-sig")


def checked_grants(value):
    if not isinstance(value, dict) or set(value) - {"district", "room", "postcards", "decor", "posters"}:
        raise Problem("Некорректные награды.")
    grants = {}
    for key in ("district", "room"):
        level = value.get(key, 0)
        if type(level) is not int or not 0<=level<=3:
            raise Problem("Некорректный район или база.")
        if level:
            grants[key] = level
    for key, allowed in (("postcards", range(4)), ("decor", DECOR), ("posters", POSTERS)):
        items = value.get(key, [])
        item_type = int if key == "postcards" else str
        if not isinstance(items, list) or len(items)>len(allowed) or any(
                type(item) is not item_type or item not in allowed for item in items):
            raise Problem("В списке есть неизвестная награда.")
        if items:
            grants[key] = sorted(set(items))
    return grants


def update_player(players, token, payload):
    with players.connect() as db:
        actor = admin_actor(players, db, token)
        target = target_player(db, payload.get("id"))
        owner = players.role(actor) == "owner"
        role = players.role(target)
        if not owner and (role != "player" or "admin" in payload):
            raise Problem("Изменение прав доступно владельцу.", 403)
        if type(payload.get("revision")) is not int or payload["revision"] != target["revision"]:
            raise Problem("Профиль обновился. Открой карточку заново.", 409)
        blocked = payload.get("blocked", bool(target["blocked"]))
        admin = payload.get("admin", bool(target["admin"]))
        if type(blocked) is not bool or type(admin) is not bool:
            raise Problem("Некорректная роль или статус аккаунта.")
        if role == "owner" and (blocked or "admin" in payload):
            raise Problem("Права владельца заданы на сервере.", 403)
        if payload.get("action") == "delete":
            if role == "owner":
                raise Problem("Аккаунт владельца защищён от удаления.", 403)
            if payload.get("confirm") is not True:
                raise Problem("Подтверди удаление аккаунта.")
            player_id = target["id"]
            # Browser drafts use the public player ID. Never assign it to a later account.
            db.execute("""INSERT INTO player_id_floor VALUES(1,?)
                          ON CONFLICT(singleton) DO UPDATE SET value=max(value,excluded.value)""", (player_id,))
            for table in ("reminder_preferences", "reminders", "player_activity", "sessions", "mission_awards"):
                db.execute(f"DELETE FROM {table} WHERE player=?", (player_id,))
            db.execute("DELETE FROM oidc_logins WHERE state IN (SELECT state FROM oidc_pairings WHERE telegram=?)",
                       (target["telegram"],))
            for table in ("oidc_pairings", "logins"):
                db.execute(f"DELETE FROM {table} WHERE telegram=?", (target["telegram"],))
            db.execute("DELETE FROM players WHERE id=?", (player_id,))
            return {"deleted": player_id}
        if payload.get("action") == "reset":
            if payload.get("confirm") is not True:
                raise Problem("Подтверди сброс игрового прогресса.")
            target = players.reset_progress(db, target["id"])
            return player_detail(players, db, actor, target)
        name = player_name(payload.get("name", target["name"]))
        xp = payload.get("xp", target["ranked_xp"])
        if type(xp) is not int or xp<0 or (xp!=target["ranked_xp"] and xp>1_000_000):
            raise Problem("Укажи от 0 до 1 000 000 XP.")
        grants = checked_grants(payload.get("grants", json.loads(target["grants"])))
        adjustment = target["xp_adjustment"]
        game = json.loads(target["game"]) if target["game"] else None
        if xp != target["ranked_xp"]:
            adjustment = xp - (history_xp(game) if game else 0)
            if game is not None:
                game["xp"] = xp
        prior = (target["name"], target["ranked_xp"], target["xp_adjustment"], json.loads(target["grants"]),
                 bool(target["admin"]), bool(target["blocked"]))
        if prior != (name, xp, adjustment, grants, admin, blocked):
            target = db.execute("""
                UPDATE players SET name=?,ranked_xp=?,xp_adjustment=?,grants=?,admin=?,blocked=?,
                    game=?,revision=revision+1 WHERE id=? RETURNING *
                """, (name, xp, adjustment, json.dumps(grants), admin, blocked,
                      json.dumps(game, ensure_ascii=False) if game is not None else None, target["id"])).fetchone()
            if blocked:
                db.execute("DELETE FROM sessions WHERE player=?", (target["id"],))
        return player_detail(players, db, actor, target)
