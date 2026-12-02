"""Players, browser sessions and one-time Telegram logins for San Estero."""
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .core import Problem

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATABASE = ROOT / "data" / "players.sqlite3"
MISSION_XP = {"main": 50, "habit": 20, "once": 20}
# New user-defined task IDs must not bypass the daily ranking allowance.
DAILY_RANK_LIMIT = {"main": 1, "side": 20}


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def history_xp(game):
    try:
        return sum(MISSION_XP[event["kind"]] for event in game["history"])
    except (TypeError, KeyError):
        raise Problem("Некорректная история миссий.") from None


def player_name(name):
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 24 or not name.strip().isprintable():
        raise Problem("Введи ник длиной от 1 до 24 символов.")
    return name.strip()


class Players:
    def __init__(self, path=None):
        self.path = path or os.getenv("PLAYERS_DATABASE_PATH") or DEFAULT_DATABASE
        self.demo_owner = int(os.getenv("DEMO_TELEGRAM_ID") or 0)
        self.admin_owner = int(os.getenv("ADMIN_TELEGRAM_ID") or self.demo_owner)
        with self.connect() as db:
            db.executescript("""
              CREATE TABLE IF NOT EXISTS players(
                id INTEGER PRIMARY KEY, telegram INTEGER UNIQUE NOT NULL, name TEXT NOT NULL,
                joined INTEGER NOT NULL, xp INTEGER NOT NULL DEFAULT 0,
                revision INTEGER NOT NULL DEFAULT 0, game TEXT,
                reset_revision INTEGER NOT NULL DEFAULT 0);
              CREATE TABLE IF NOT EXISTS player_id_floor(singleton INTEGER PRIMARY KEY CHECK(singleton=1), value INTEGER NOT NULL);
              CREATE INDEX IF NOT EXISTS ranking ON players(xp DESC,id);
              CREATE TABLE IF NOT EXISTS logins(
                ticket TEXT PRIMARY KEY, verifier TEXT NOT NULL, expires INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0, telegram INTEGER, name TEXT, code TEXT);
              CREATE TABLE IF NOT EXISTS sessions(
                token TEXT PRIMARY KEY, player INTEGER NOT NULL REFERENCES players(id), expires INTEGER NOT NULL);
              CREATE TABLE IF NOT EXISTS reminders(
                player INTEGER PRIMARY KEY REFERENCES players(id), enabled INTEGER NOT NULL,
                time TEXT NOT NULL, timezone TEXT NOT NULL, blocked INTEGER NOT NULL DEFAULT 0,
                last_day TEXT);
              CREATE TABLE IF NOT EXISTS reminder_preferences(
                player INTEGER PRIMARY KEY REFERENCES reminders(player),
                options TEXT NOT NULL, last_slot INTEGER NOT NULL DEFAULT 0);
              CREATE TABLE IF NOT EXISTS oidc_logins(
                state TEXT PRIMARY KEY, browser TEXT NOT NULL, verifier TEXT NOT NULL, expires INTEGER NOT NULL);
              CREATE TABLE IF NOT EXISTS oidc_pairings(
                ticket TEXT PRIMARY KEY, verifier TEXT NOT NULL, match TEXT NOT NULL, expires INTEGER NOT NULL,
                state TEXT UNIQUE, telegram INTEGER, name TEXT);
              CREATE TABLE IF NOT EXISTS mission_awards(
                player INTEGER NOT NULL REFERENCES players(id), mission TEXT NOT NULL,
                kind TEXT NOT NULL, day INTEGER NOT NULL,
                PRIMARY KEY(player,mission,day));
              CREATE INDEX IF NOT EXISTS daily_awards ON mission_awards(player,day,kind);
              CREATE TABLE IF NOT EXISTS player_activity(
                player INTEGER NOT NULL REFERENCES players(id), day INTEGER NOT NULL,
                visits INTEGER NOT NULL, seconds INTEGER NOT NULL, last_seen INTEGER NOT NULL,
                PRIMARY KEY(player, day));
            """)
        with self.connect() as db:
            columns = {column["name"] for column in db.execute("PRAGMA table_info(players)")}
            for name, definition in (
                ("reset_revision", "INTEGER NOT NULL DEFAULT 0"),
                ("xp_adjustment", "INTEGER NOT NULL DEFAULT 0"),
                ("ranked_xp", "INTEGER NOT NULL DEFAULT 0"),
                ("rank_zone", "TEXT"),
                ("grants", "TEXT NOT NULL DEFAULT '{}'"),
                ("admin", "INTEGER NOT NULL DEFAULT 0"),
                ("blocked", "INTEGER NOT NULL DEFAULT 0"),
            ):
                if name not in columns:
                    db.execute(f"ALTER TABLE players ADD COLUMN {name} {definition}")

            for table in ("logins", "oidc_logins", "oidc_pairings"):
                if "source" not in {c["name"] for c in db.execute(f"PRAGMA table_info({table})")}:
                    db.execute(f"ALTER TABLE {table} ADD COLUMN source TEXT")
                db.execute(f"CREATE INDEX IF NOT EXISTS {table}_source ON {table}(source)")
            if "ranked_xp" not in columns:
                self.migrate_ranking(db)
            db.execute("CREATE INDEX IF NOT EXISTS ranked_players ON players(ranked_xp DESC,id)")

    @staticmethod
    def migrate_ranking(db):
        # Freeze the existing balance once. Only previously stored events can consume old awards.
        db.execute("UPDATE players SET ranked_xp=xp")
        for player in db.execute("SELECT id,game FROM players WHERE game IS NOT NULL"):
            game = json.loads(player["game"])
            origin = game.get("origin")
            if type(origin) is int:
                first_day = origin // 86_400_000
            else:
                offset = game.get("day", 0)
                first_day = int(time.time()) // 86400 - (offset if type(offset) is int else 0)
            for event in game.get("history", []):
                if not isinstance(event, dict) or not isinstance(event.get("id"), str):
                    continue
                kind, offset = event.get("kind"), event.get("day")
                if kind not in ("main", "habit", "once") or type(offset) is not int:
                    continue
                day = first_day + offset
                if -(2**63) <= day < 2**63:
                    db.execute("INSERT OR IGNORE INTO mission_awards VALUES(?,?,?,?)",
                               (player["id"], event["id"], kind, day))

    @contextmanager
    def connect(self, *, read_only=False):
        db = sqlite3.connect(self.path, timeout=8)
        db.row_factory = sqlite3.Row
        try:
            with db:
                if read_only:
                    db.execute("PRAGMA query_only=ON")
                db.execute("BEGIN" if read_only else "BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    @staticmethod
    def check_login_capacity(db, table, source):
        # Each caller supplies a fixed table name. Expired rows were removed in this transaction.
        if (db.execute(f"SELECT count(*) FROM {table} WHERE source=?", (source,)).fetchone()[0] >= 16
                or db.execute(f"SELECT count(*) FROM {table}").fetchone()[0] >= 1000):
            raise Problem("Слишком много попыток входа. Попробуй через несколько минут.", 429)

    def begin(self, source="local"):
        ticket, verifier = secrets.token_urlsafe(18), secrets.token_urlsafe(32)
        now = int(time.time())
        with self.connect() as db:
            db.execute("DELETE FROM logins WHERE expires<=?", (now,))
            db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
            self.check_login_capacity(db, "logins", source)
            db.execute("INSERT INTO logins(ticket,verifier,expires,source) VALUES(?,?,?,?)",
                       (ticket,digest(verifier),now+300,source))
        return {"ticket": ticket, "verifier": verifier}

    def telegram_code(self, ticket, user):
        uid = user["id"]
        name = str(user.get("first_name") or user.get("username") or "Игрок")[:24]
        code = f"{secrets.randbelow(1000000):06d}"
        with self.connect() as db:
            found = db.execute("""UPDATE logins SET telegram=?,name=?,code=?
                                  WHERE ticket=? AND expires>? AND attempts<5
                                  AND (telegram IS NULL OR telegram=?)""",
                               (uid,name,digest(ticket+code),ticket,int(time.time()),uid)).rowcount
        return code if found else None

    def verify(self, ticket, verifier, code):
        now = int(time.time())
        with self.connect() as db:
            row = db.execute("SELECT * FROM logins WHERE ticket=? AND expires>? AND attempts<5",
                             (ticket,now)).fetchone()
            if row and hmac.compare_digest(row["verifier"],digest(verifier)) and row["code"]:
                if hmac.compare_digest(row["code"],digest(ticket+code)):
                    db.execute("DELETE FROM logins WHERE ticket=?", (ticket,))
                    return self.issue_session(db,row["telegram"],row["name"],now)
                db.execute("UPDATE logins SET attempts=attempts+1 WHERE ticket=?", (ticket,))
        raise Problem("Код неверен или истёк. Проверь код в чате или запроси новый.", 401)

    @staticmethod
    def issue_session(db, telegram_id, name, now):
        db.execute("""INSERT INTO players(id,telegram,name,joined) VALUES(
                       1+max(coalesce((SELECT max(id) FROM players),0),
                             coalesce((SELECT value FROM player_id_floor WHERE singleton=1),0)),?,?,?)
                       ON CONFLICT(telegram) DO NOTHING""",
                   (telegram_id,name,now))
        user = db.execute("SELECT id,blocked FROM players WHERE telegram=?", (telegram_id,)).fetchone()
        if user["blocked"]:
            raise Problem("Доступ к профилю приостановлен.",403)
        token = secrets.token_urlsafe(32)
        db.execute("INSERT INTO sessions VALUES(?,?,?)",(digest(token),user["id"],now+30*86400))
        return token

    @staticmethod
    def telegram_name(value):
        return "".join(c for c in str(value or "") if c.isprintable()).strip()[:24] or "Игрок"

    def miniapp_login(self, user):
        name = self.telegram_name(user.get("first_name"))
        now = int(time.time())
        with self.connect() as db:
            db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
            return self.issue_session(db,user["id"],name,now)

    def player(self, db, token):
        row = db.execute("""SELECT p.* FROM sessions s JOIN players p ON p.id=s.player
                            WHERE s.token=? AND s.expires>?""",(digest(token),int(time.time()))).fetchone()
        if not row:
            raise Problem("Войди через Telegram.",401)
        if row["blocked"]:
            raise Problem("Доступ к профилю приостановлен.",403)
        return row

    def role(self, row):
        if self.admin_owner > 0 and row["telegram"] == self.admin_owner:
            return "owner"
        return "admin" if row["admin"] else "player"

    def account(self, row):
        profile = {"id":row["id"], "name":row["name"], "revision":row["revision"],
                "game":json.loads(row["game"]) if row["game"] else None}
        if row["reset_revision"]:
            profile["resetRevision"] = row["reset_revision"]

        role = self.role(row)
        if role != "player":
            profile["role"] = role
        if row["xp_adjustment"]:
            profile["xpAdjustment"] = row["xp_adjustment"]
        if row["grants"] != "{}":
            profile["grants"] = json.loads(row["grants"])
        if role != "player" or row["telegram"] == self.demo_owner > 0:
            profile["demo"] = json.loads((ROOT / "city/demo.json").read_text(encoding="utf-8"))
        return profile

    def get(self, token):
        with self.connect() as db:
            return self.account(self.player(db,token))

    def logout(self, token):
        with self.connect() as db:
            db.execute("DELETE FROM sessions WHERE token=?", (digest(token),))

    @staticmethod
    def reset_progress(db, player_id):
        db.execute("DELETE FROM mission_awards WHERE player=?", (player_id,))
        return db.execute("""
            UPDATE players
            SET game=NULL, xp=0, ranked_xp=0, xp_adjustment=0, grants='{}', revision=revision+1, reset_revision=revision+1
            WHERE id=? RETURNING *
            """, (player_id,)).fetchone()

    def reset(self, token, payload):
        with self.connect() as db:
            user = self.player(db,token)
            if type(payload.get("id")) is not int or payload["id"] != user["id"]:
                raise Problem("Аккаунт изменился. Обнови страницу.",409)
            if payload.get("confirm") is not True:
                raise Problem("Подтверди сброс игрового прогресса.")
            generation = payload.get("resetRevision")
            if type(generation) is not int or not 0 <= generation <= user["reset_revision"]:
                raise Problem("Некорректная версия профиля. Обнови страницу.",409)
            if generation < user["reset_revision"]:
                return self.account(user)
            return self.account(self.reset_progress(db, user["id"]))

    def save(self, token, payload):
        with self.connect() as db:
            user = self.player(db,token)
            if payload.get("id") != user["id"]:
                raise Problem("Аккаунт изменился. Обнови страницу.",409)
            if payload.get("revision") != user["revision"]:
                return 409,self.account(user)
            game = payload.get("game")
            if not isinstance(game,dict) or not all(isinstance(game.get(k),list) for k in ("tasks","archive","history")) or not isinstance(game.get("contracts"),dict):
                raise Problem("Некорректное сохранение.")
            xp = max(0, history_xp(game) + user["xp_adjustment"])
            if xp != game.get("xp"):
                raise Problem("XP должен совпадать с историей миссий.")
            name = player_name(payload.get("name",user["name"]))
            db.execute("UPDATE players SET game=?,xp=?,name=?,revision=revision+1 WHERE id=?",
                       (json.dumps(game,ensure_ascii=False),xp,name,user["id"]))
            return 200,{"revision":user["revision"]+1}

    def award(self, token, payload):
        """Settle explicit completions against the player's committed mission schedule."""
        with self.connect() as db:
            user = self.player(db, token)
            if payload.get("id") != user["id"]:
                raise Problem("Аккаунт изменился.", 409)
            if payload.get("revision") != user["revision"]:
                return 409, self.account(user)
            claims = payload.get("completions")
            if not isinstance(claims, list):
                raise Problem("Некорректный список завершений.")
            zone = user["rank_zone"] or payload.get("timezone", "UTC")
            try:
                if not isinstance(zone, str) or len(zone) > 64:
                    raise ValueError
                today = datetime.now(ZoneInfo(zone)).date()
            except (ValueError, ZoneInfoNotFoundError):
                raise Problem("Неизвестный часовой пояс.") from None
            game = json.loads(user["game"]) if user["game"] else {}
            origin = game.get("origin")
            if type(origin) is not int:
                return 200, {"revision": user["revision"]}
            day = (today - date(1970, 1, 1)).days
            game_day = day - origin // 86_400_000
            tasks = {t["id"]: t for t in game["tasks"] if isinstance(t, dict)
                     and isinstance(t.get("id"), str)}
            remaining = DAILY_RANK_LIMIT.copy()
            for group, count in db.execute("""SELECT CASE kind WHEN 'main' THEN 'main' ELSE 'side' END, count(*)
                                               FROM mission_awards WHERE player=? AND day=? GROUP BY 1""",
                                          (user["id"], day)):
                remaining[group] -= count
            earned = 0
            seen = set()
            for claim in claims:
                if not isinstance(claim, dict) or claim.get("date") != today.isoformat():
                    continue
                mission = claim.get("id")
                task = tasks.get(mission) if isinstance(mission, str) else None
                if not task or task.get("archived") or mission in seen:
                    continue
                seen.add(mission)
                start = task.get("activeFrom", 0)
                if type(start) is not int or start > game_day:
                    continue
                kind = task.get("kind")
                if kind == "once":
                    due = task.get("due")
                    if due is not None and (type(due) is not int or due > game_day):
                        continue
                elif kind in ("main", "habit"):
                    days = task.get("days")
                    if not isinstance(days, list) or today.isoweekday() % 7 not in days:
                        continue
                else:
                    continue
                previous = db.execute("""SELECT kind,count(*) AS awards FROM mission_awards
                                         WHERE player=? AND mission=? GROUP BY kind""",
                                      (user["id"], mission)).fetchone()
                if previous and (previous["kind"] != kind or kind == "once"):
                    continue
                if kind == "main":
                    target = game.get("target")
                    if type(target) is not int or not 3 <= target <= 90 or (previous and previous["awards"] >= target):
                        continue
                group = "main" if kind == "main" else "side"
                if remaining[group] <= 0:
                    continue
                inserted = db.execute("""INSERT INTO mission_awards(player,mission,kind,day)
                                         VALUES(?,?,?,?) ON CONFLICT DO NOTHING""",
                                      (user["id"], mission, kind, day)).rowcount
                remaining[group] -= inserted
                earned += inserted * MISSION_XP[kind]
            revision = user["revision"] + int(earned > 0)
            db.execute("UPDATE players SET ranked_xp=ranked_xp+?,rank_zone=?,revision=? WHERE id=?",
                       (earned, zone, revision, user["id"]))
            return 200, {"revision": revision}

    def board(self, token, search=""):
        with self.connect(read_only=True) as db:
            db.create_function("casefold",1,str.casefold)
            uid = None
            if token:
                try:
                    uid = self.player(db,token)["id"]
                except Problem:
                    pass
            ranked = """WITH ranking AS (SELECT id,name,ranked_xp AS xp,joined,rank() OVER(ORDER BY ranked_xp DESC) AS place FROM players WHERE blocked=0) """
            rows = db.execute(ranked+"SELECT * FROM ranking WHERE instr(casefold(name),?)>0 OR CAST(id AS TEXT)=? ORDER BY xp DESC,id LIMIT 100",(search.casefold(),search.lstrip("#№")))
            return {"rows":[dict(row) for row in rows],
                    "me":dict(me) if (me:=db.execute(ranked+"SELECT * FROM ranking WHERE id=?",(uid,)).fetchone()) else None,
                    "total":db.execute("SELECT count(*) FROM players WHERE blocked=0").fetchone()[0]}
