"""Integration coverage for the game, its private Telegram login and the XP ranking."""
import csv
import gzip
import http.cookiejar
import importlib.util
import io
import json
import re
import sqlite3
import tempfile
import threading
import unittest
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, build_opener, HTTPCookieProcessor

from test_core import signed_data
from streaky.city_admin import record_visit
from streaky.city_bot import CityBot
from streaky.city_players import Players

spec = importlib.util.spec_from_file_location("city_http",Path(__file__).resolve().parents[1]/"city/server.py")
site = importlib.util.module_from_spec(spec)
spec.loader.exec_module(site)


class TestTelegram:
    token = "123:test"

    def call(self, method, **data):
        if method == "getMe":
            return {"username":"StreakyTestBot"}
        if method in ("sendPhoto", "sendMessage"):
            self.method = method
            self.message = data


class PlayerLoginTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.players = Players(Path(folder.name)/"players.db")
        self.api = TestTelegram()
        server = site.create_server(("127.0.0.1",0),self.players,self.api)
        self.base = f"http://127.0.0.1:{server.server_port}/api/"
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.alice = self.client()
        self.bob = self.client()

    def client(self):
        return build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def request(self, client, path, data=None, headers=None):
        req = Request(self.base+path, data=None if data is None else json.dumps(data).encode(),
                      headers={"Content-Type":"application/json",**(headers or {})})
        try:
            response=client.open(req)
        except HTTPError as e:
            response=e
        with response:
            return response.status,json.load(response)

    def challenge(self,client,uid,name):
        _,challenge=self.request(client,"login",{})
        self.assertTrue(challenge["link"].endswith("city_"+challenge["ticket"]))
        bot = CityBot(self.players, self.api, "https://example.test")
        bot.handle({"message":{"from":{"id":uid,"first_name":name},"chat":{"id":uid,"type":"private"},
                               "text":"/start city_"+challenge["ticket"]}})
        self.assertEqual(self.api.message["chat_id"],uid)
        return {**challenge,"code":re.search(r"\d{6}",self.api.message["text"])[0]}

    def login(self,client,uid,name):
        challenge=self.challenge(client,uid,name)
        status,result=self.request(client,"verify",challenge)
        self.assertEqual(status,200)
        self.assertEqual(self.request(client,"verify",challenge)[0],401)
        return result["player"]

    def test_admin_deletes_account_and_retires_player_id(self):
        self.players.admin_owner = 100
        owner = self.login(self.alice,100,"Владелец")
        target = self.login(self.bob,200,"Игрок")
        self.request(self.bob,"activity",{})
        self.request(self.bob,"reminders",{"enabled":True,"time":"20:00","timezone":"Europe/Moscow"})
        pending = self.challenge(self.bob,200,"Игрок")
        def delete(client, player, **extra):
            return self.request(client,"admin/player",{"id":player["id"],"revision":player["revision"],
                                "action":"delete","confirm":True,**extra})[0]
        self.assertEqual(delete(self.bob,target),403)
        self.assertEqual(delete(self.alice,owner),403)
        self.assertEqual(delete(self.alice,target,confirm=False),400)
        self.assertEqual(delete(self.alice,target,revision=-1),409)
        self.assertEqual(delete(self.alice,target),200)
        self.assertEqual(self.request(self.bob,"account")[0],401)
        self.assertEqual(self.request(self.bob,"verify",pending)[0],401)
        with self.players.connect() as db:
            for table in ("sessions","player_activity","reminders","reminder_preferences"):
                self.assertIsNone(db.execute(f"SELECT 1 FROM {table} WHERE player=?", (target["id"],)).fetchone())
        fresh = self.login(self.bob,200,"Вернулся")
        self.assertGreater(fresh["id"],target["id"])
        self.assertIsNone(fresh["game"])

    def test_demo_belongs_to_verified_telegram_owner(self):
        self.players.demo_owner = 200
        first = self.login(self.alice,100,"Первый")
        owner = self.login(self.bob,200,"Владелец")
        self.assertNotIn("demo",first)
        self.assertEqual(owner["demo"]["xp"],380)
        self.assertEqual(self.request(self.bob,"account")[1]["demo"],owner["demo"])
        self.assertNotIn("demo",self.request(self.alice,"account")[1])
        status, mini = self.request(self.bob,"miniapp",{"initData":signed_data(uid=200,now=int(time.time()))})
        self.assertEqual(status,200)
        self.assertEqual(mini["player"]["demo"],owner["demo"])

    def test_city_bot_invites_into_the_game(self):
        bot = CityBot(self.players,self.api,"https://example.test/game/")
        for text in ("/start", "/profile", "Привет"):
            bot.handle({"message":{"from":{"id":100},"chat":{"id":100,"type":"private"},"text":text}})
            self.assertEqual(self.api.method, "sendPhoto")
            invitation = self.api.message
            self.assertIn("Сан-Эстеро", invitation["caption"])
            self.assertEqual(invitation["photo"],"https://example.test/game/assets/telegram-welcome.png")
            self.assertEqual(invitation["reply_markup"]["inline_keyboard"],
                             [[{"text":"Войти в Сан-Эстеро","web_app":{"url":bot.url}}]])
        with self.alice.open(self.base.removesuffix("api/")+"assets/telegram-welcome.png") as cover:
            self.assertEqual(cover.headers.get_content_type(),"image/png")
            self.assertEqual(cover.read(),(Path(__file__).resolve().parents[1]/"city/dist/assets/telegram-welcome.png").read_bytes())

    def test_reminders_follow_local_schedule_and_send_once(self):
        self.assertEqual(self.request(self.alice,"reminders")[0],401)
        player = self.login(self.alice,100,"Алиса")
        bot = CityBot(self.players,self.api,"https://example.test")
        now = datetime(2026,11,25,17,tzinfo=timezone.utc)  # 20:00 on Wednesday in Moscow
        game = {
            "origin": int(now.replace(hour=12).timestamp()*1000), "xp": 40,
            "mainCount": 0, "target": 12, "archive": [], "contracts": {},
            "tasks": [
                {"id":"main","kind":"main","days":[3]},
                {"id":"due","kind":"once","due":0},
                {"id":"later","kind":"once","due":1},
                {"id":"done","kind":"habit","days":[3]},
                {"id":"past","kind":"once","due":-1},
                {"id":"off","kind":"habit","days":[4]},
                {"id":"archived","kind":"habit","days":[3],"archived":True},
            ],
            "history":[{"id":"done","kind":"habit","day":0},{"id":"past","kind":"once","day":-1}],
        }
        self.assertEqual(self.request(self.alice,"save",{**player,"game":game})[0],200)
        options = {"enabled":True,"time":"20:00","timezone":"Europe/Moscow"}
        self.assertFalse(self.request(self.alice,"reminders")[1]["enabled"])
        self.assertEqual(self.request(self.alice,"reminders",{**options,"timezone":"not/a/zone"})[0],400)
        self.assertEqual(self.request(self.alice,"reminders",{**options,"time":"24:00"})[0],400)
        for zone in ("Etc/UTC","Europe/Moscow"):
            status, settings = self.request(self.alice,"reminders",{**options,"timezone":zone})
            self.assertEqual(status,200)
            self.assertEqual(settings["timezone"],zone)
        with patch.object(self.api,"call",wraps=self.api.call) as send:
            bot.send_reminders(now-timedelta(minutes=1))
            send.assert_not_called()
            bot.send_reminders(now)
            bot.send_reminders(now+timedelta(minutes=1))
            send.assert_called_once()
            self.assertEqual(self.api.message["chat_id"],100)
            self.assertIn("Осталось выполнить: 2.",self.api.message["text"])
            self.assertEqual(self.api.message["reply_markup"],bot.game_button("На задание"))
            custom = {**options,"days":[3],"kinds":["once"],"tone":"calm","extra_times":["21:00","22:00"]}
            self.assertEqual(self.request(self.alice,"reminders",{**custom,"extra_times":["19:00"]})[0],400)
            self.assertEqual(self.request(self.alice,"reminders",{**custom,"days":[]})[0],400)
            status, configured = self.request(self.alice,"reminders",custom)
            self.assertEqual(status,200)
            self.assertEqual(configured,{**custom,"blocked":False})
            self.assertEqual(self.request(self.alice,"reminders")[1],configured)
            bot.send_reminders(now+timedelta(minutes=30))
            send.assert_called_once()
            bot.send_reminders(now+timedelta(hours=1))
            bot.send_reminders(now+timedelta(hours=1,minutes=1))
            self.assertEqual(send.call_count,2)
            self.assertIn("Загляни в список миссий.",self.api.message["text"])
            self.assertIn("Осталось выполнить: 1.",self.api.message["text"])
            bot.send_reminders(now+timedelta(days=1))
            self.assertEqual(send.call_count,2)
            completed = {**game,"xp":60,"history":[*game["history"],{"id":"due","kind":"once","day":0}]}
            self.assertEqual(self.request(self.alice,"save",{**player,"revision":1,"game":completed})[0],200)
            bot.send_reminders(now+timedelta(hours=2))
            self.assertEqual(send.call_count,2)
            self.assertEqual(self.request(self.alice,"save",{**player,"revision":2,"game":game})[0],200)
            bot.send_reminders(now+timedelta(hours=2,minutes=1))
            bot.send_reminders(now+timedelta(hours=2,minutes=2))
            self.assertEqual(send.call_count,3)
            self.request(self.alice,"reminders",{**options,"enabled":False})
            bot.send_reminders(now+timedelta(days=1))
            self.assertEqual(send.call_count,3)

    def test_static_gzip_and_conditional_request(self):
        url = self.base.removesuffix("api/") + "assets/app.js?v=test"
        with self.alice.open(Request(url, headers={"Accept-Encoding":"gzip;q=0"})) as plain:
            original = plain.read()
            self.assertIsNone(plain.headers.get("Content-Encoding"))
            self.assertEqual(plain.headers["Vary"], "Accept-Encoding")
        with self.alice.open(Request(url, headers={"Accept-Encoding":"gzip"})) as compressed:
            etag = compressed.headers["ETag"]
            data = compressed.read()
            self.assertEqual(compressed.headers["Content-Encoding"], "gzip")
            self.assertLess(len(data), len(original))
            self.assertEqual(gzip.decompress(data), original)
        with self.assertRaises(HTTPError) as unchanged:
            self.alice.open(Request(url, headers={"Accept-Encoding":"gzip", "If-None-Match":etag}))
        self.assertEqual(unchanged.exception.code, 304)
        unchanged.exception.close()

    def test_lan_login_requires_secure_transport(self):
        headers={"Host":"city.test","X-Forwarded-Proto":"https"}
        for route in ("login","verify","miniapp","login/qr/claim"):
            self.assertEqual(self.request(self.alice,route,{},headers)[0],403)
        self.assertEqual(self.request(self.alice,"players",headers=headers)[0],200)

    def test_proxy_uses_last_hop_and_sets_secure_session(self):
        server=site.create_server(("127.0.0.1",0),self.players,self.api,trusted_proxy="127.0.0.1")
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base=f"http://127.0.0.1:{server.server_port}/api/"
        headers={"Host":"city.test","X-Forwarded-Proto":"https","X-Forwarded-For":"192.0.2.9, 192.0.2.10"}
        _,draft=self.request(self.alice,"login",{},headers)
        with self.players.connect() as db:
            self.assertEqual(db.execute("SELECT source FROM logins").fetchone()[0],"192.0.2.10")
        code=self.players.telegram_code(draft["ticket"],{"id":100})
        request=Request(self.base+"verify",data=json.dumps({**draft,"code":code}).encode(),
                        headers={**headers,"Content-Type":"application/json"})
        with self.alice.open(request) as response:
            self.assertIn("; Secure",response.headers["Set-Cookie"])

    def test_two_devices_rank_and_account_isolation(self):
        alice=self.login(self.alice,100,"Алиса")
        bob=self.login(self.bob,200,"Борис")
        today=datetime.now(timezone.utc)
        game={"origin":int(today.timestamp()*1000),"target":12,"xp":50,"tasks":[{"id":"training","kind":"main","days":[today.isoweekday()%7]}],"history":[{"id":"training","kind":"main","key":1,"day":0,"xp":50}],"archive":[],"contracts":{}}
        save={"id":alice["id"],"name":"Пилот","revision":0,"game":game}
        self.assertEqual(self.request(self.bob,"save",save)[0],409)
        self.assertEqual(self.request(self.alice,"save",save)[0],200)
        status, restored = self.request(self.alice,"account")
        self.assertEqual(status,200)
        self.assertEqual(restored,{"id":alice["id"],"name":"Пилот","revision":1,"game":game})
        self.assertEqual(self.request(self.alice,"save",save)[0],409)
        claim={"id":alice["id"],"revision":1,"completions":[{"id":"training","date":today.date().isoformat()}]}
        self.assertEqual(self.request(self.alice,"players")[1]["me"]["xp"],0)
        self.assertEqual(self.request(self.bob,"completions",claim)[0],409)
        self.assertEqual(self.request(self.alice,"completions",claim),(200,{"revision":2}))
        self.assertEqual(self.request(self.alice,"completions",{**claim,"revision":2}),(200,{"revision":2}))
        ranking=self.request(self.bob,"players")[1]
        self.assertEqual([(r["name"],r["place"]) for r in ranking["rows"]],[("Пилот",1),("Борис",2)])
        self.assertEqual(ranking["me"]["id"],bob["id"])
        self.assertNotIn("telegram",ranking["rows"][0])
        self.assertNotIn("game",ranking["rows"][0])
        third=self.client()
        self.assertEqual(self.login(third,100,"Алиса")["game"],game)
        self.assertEqual(self.request(self.alice,"players?q=%D0%BF%D0%B8%D0%BB")[1]["rows"][0]["name"],"Пилот")
        save.update(revision=2,game={**game,"history":[],"xp":0})
        self.assertEqual(self.request(self.alice,"save",save)[0],200)
        self.assertEqual([r["place"] for r in self.request(self.bob,"players")[1]["rows"]],[1,2])
        self.request(self.alice,"logout",{})
        self.assertEqual(self.request(self.alice,"account")[0],401)
        self.assertEqual(self.request(third,"account")[0],200)

    def test_awards_follow_server_calendar_and_survive_history_edits(self):
        player=self.login(self.alice,100,"Алиса")
        monday=datetime(2026,11,23,12,tzinfo=timezone.utc)
        game={"origin":int(monday.timestamp()*1000),"xp":0,"history":[],"archive":[],"contracts":{},
              "tasks":[{"id":"habit","kind":"habit","days":[1,2]}, {"id":"once","kind":"once"},
                       {"id":"later","kind":"once","due":3}, {"id":"off","kind":"habit","days":[5]},
                       {"id":"closed","kind":"once","archived":True}]}
        self.assertEqual(self.request(self.alice,"save",{**player,"game":game})[0],200)
        for offset,expected in [(0,40),(1,60),(1,60)]:
            now=monday+timedelta(days=offset)
            claims=[{"id":task["id"],"date":now.date().isoformat()} for task in game["tasks"]]
            claims.append({"id":"missing","date":now.date().isoformat()})
            with patch("streaky.city_players.datetime") as clock:
                clock.now.return_value=now
                account=self.request(self.alice,"account")[1]
                self.assertEqual(self.request(self.alice,"completions",{**account,"completions":claims})[0],200)
            self.assertEqual(self.request(self.alice,"players")[1]["me"]["xp"],expected)
        reset=self.request(self.alice,"account/reset",{**player,"resetRevision":0,"confirm":True})[1]
        self.assertEqual(self.request(self.alice,"players")[1]["me"]["xp"],0)
        self.assertEqual(self.request(self.alice,"completions",{**account,"completions":claims}),(409,reset))

    def test_new_mission_ids_share_the_daily_allowance(self):
        player=self.login(self.alice,100,"Алиса")
        now=datetime.now(timezone.utc)
        tasks=[{"id":str(i),"kind":"once"} for i in range(21)]
        game={"origin":int(now.timestamp()*1000),"xp":0,"history":[],"archive":[],"contracts":{},"tasks":tasks}
        self.assertEqual(self.request(self.alice,"save",{**player,"game":game})[0],200)
        claims=[{"id":t["id"],"date":now.date().isoformat()} for t in tasks]
        self.assertEqual(self.request(self.alice,"completions",{**player,"revision":1,"completions":claims})[0],200)
        self.assertEqual(self.request(self.alice,"players")[1]["me"]["xp"],400)

    def test_miniapp_launch_uses_signed_identity_and_existing_progress(self):
        alice=self.login(self.alice,100,"Алиса")
        game={"xp":20,"tasks":[{"id":"walk","kind":"habit"}],"history":[{"id":"walk","kind":"habit","key":1,"day":0,"xp":20}],"archive":[],"contracts":{}}
        self.assertEqual(self.request(self.alice,"save",{"id":alice["id"],"revision":0,"game":game})[0],200)
        now=int(time.time())
        status,result=self.request(self.bob,"miniapp",{"initData":signed_data(uid=100,now=now)})
        self.assertEqual(status,200)
        self.assertEqual(result["player"]["id"],alice["id"])
        self.assertEqual(result["player"]["game"],game)
        self.assertEqual(self.request(self.bob,"account")[0],401)
        headers={"Authorization":"Bearer "+result["session"]}
        self.assertEqual(self.request(self.bob,"account",headers=headers)[1],result["player"])
        self.assertEqual(self.request(self.bob,"players",headers=headers)[1]["me"]["xp"],0)
        for raw in ["",signed_data(uid=100,now=now,token="other"),signed_data(uid=100,now=now-90000)]:
            self.assertEqual(self.request(self.bob,"miniapp",{"initData":raw})[0],401)
        self.assertEqual(self.request(self.bob,"players")[1]["total"],1)

    def test_account_reset_requires_confirmation_and_rejects_stale_progress(self):
        alice=self.login(self.alice,100,"Алиса")
        bob=self.login(self.bob,200,"Борис")
        game={"xp":50,"tasks":[{"id":"run","kind":"main"}],
              "history":[{"id":"run","kind":"main","day":0}],"archive":[],"contracts":{},
              "selectedBase":2,"contractsWon":[1],"roomSign":"Streaky"}
        self.assertEqual(self.request(self.alice,"save",{**alice,"name":"Пилот","game":game})[0],200)
        self.assertEqual(self.request(self.bob,"save",{**bob,"game":game})[0],200)
        reminders={"enabled":True,"time":"20:00","timezone":"Europe/Moscow"}
        self.assertEqual(self.request(self.alice,"reminders",reminders)[0],200)
        data={"id":alice["id"],"resetRevision":0,"confirm":True}
        self.assertEqual(self.request(self.client(),"account/reset",data)[0],401)
        self.assertEqual(self.request(self.bob,"account/reset",data)[0],409)
        self.assertEqual(self.request(self.alice,"account/reset",{**data,"confirm":False})[0],400)
        self.assertEqual(self.request(self.alice,"account/reset",data,{"Origin":"https://other.test"})[0],403)
        self.assertEqual(self.request(self.alice,"account")[1]["game"],game)

        status,mini=self.request(self.client(),"miniapp",{"initData":signed_data(uid=100,now=int(time.time()))})
        self.assertEqual(status,200)
        headers={"Authorization":"Bearer "+mini["session"]}
        status,reset=self.request(self.alice,"account/reset",data)
        self.assertEqual(status,200)
        self.assertEqual(reset,{"id":alice["id"],"name":"Пилот","revision":2,"resetRevision":2,"game":None})
        self.assertEqual(self.request(self.client(),"account",headers=headers)[1],reset)
        self.assertEqual(self.request(self.client(),"save",{**mini["player"],"game":game},headers),(409,reset))
        self.assertEqual(self.request(self.alice,"players")[1]["me"]["xp"],0)
        self.assertEqual(self.request(self.bob,"account")[1]["game"],game)
        self.assertTrue(self.request(self.alice,"reminders")[1]["enabled"])

        fresh={**game,"xp":0,"tasks":[],"history":[],"selectedBase":0,"roomSign":""}
        self.assertEqual(self.request(self.alice,"save",{**reset,"game":fresh})[0],200)
        self.assertEqual(self.request(self.alice,"account/reset",data)[1]["game"],fresh)
        self.assertEqual(self.request(self.client(),"account/reset",{**data,"resetRevision":2},headers)[1]["resetRevision"],4)

    def test_reset_supports_existing_database(self):
        path=self.players.path.with_name("old.sqlite3")
        with sqlite3.connect(path) as old:
            old.execute("""CREATE TABLE players(id INTEGER PRIMARY KEY, telegram INTEGER UNIQUE NOT NULL,
                name TEXT NOT NULL, joined INTEGER NOT NULL, xp INTEGER NOT NULL DEFAULT 0,
                revision INTEGER NOT NULL DEFAULT 0, game TEXT)""")
            old.execute("INSERT INTO players VALUES(1,100,'Алиса',0,50,5,'{}')")
        players=Players(path)
        token=players.miniapp_login({"id":100})
        self.assertEqual(players.get(token)["revision"],5)
        self.assertEqual(players.board(token)["me"]["xp"],50)
        reset=players.reset(token,{"id":1,"resetRevision":0,"confirm":True})
        self.assertEqual(reset,{"id":1,"name":"Алиса","revision":6,"resetRevision":6,"game":None})

    def test_owner_can_delegate_and_revoke_admin_role(self):
        self.players.admin_owner=100
        owner=self.login(self.alice,100,"Владелец")
        bob=self.login(self.bob,200,"Борис")
        third=self.client()
        player=self.login(third,300,"Игрок")
        self.assertEqual(owner["role"],"owner")
        self.assertIn("demo",owner)
        self.assertEqual(self.request(self.client(),"admin/players")[0],401)
        self.assertEqual(self.request(self.bob,"admin/players")[0],403)
        self.assertEqual(self.request(self.bob,"admin/player",{**bob,"admin":True})[0],403)

        status,assigned=self.request(self.alice,"admin/player",{"id":bob["id"],"revision":0,"admin":True})
        self.assertEqual((status,assigned["role"]),(200,"admin"))
        self.assertIn("demo",self.request(self.bob,"account")[1])
        self.assertEqual(self.request(self.bob,"admin/players?q=%D0%98%D0%B3%D1%80%D0%BE%D0%BA")[1]["rows"][0]["id"],player["id"])
        for data in ({**owner,"xp":25},{**player,"admin":True},{**assigned,"admin":False}):
            self.assertEqual(self.request(self.bob,"admin/player",data)[0],403)
        self.assertEqual(self.request(self.alice,"admin/player",{**owner,"blocked":True})[0],403)
        self.assertEqual(self.request(self.alice,"admin/player",{**owner,"admin":False})[0],403)

        self.assertEqual(self.request(self.bob,"admin/player",{**player,"name":"Сосед"})[0],200)
        self.assertEqual(self.request(self.alice,"admin/player",{**assigned,"admin":False})[0],200)
        self.assertEqual(self.request(self.bob,"admin/player?id="+str(player["id"]))[0],403)
        self.assertNotIn("demo",self.request(self.bob,"account")[1])

    def test_admin_progress_and_activity_are_separate_from_xp_history(self):
        self.players.admin_owner=100
        self.login(self.alice,100,"Владелец")
        bob=self.login(self.bob,200,"Борис")
        now=int(time.time())
        session=self.players.miniapp_login({"id":200})
        for offset,continued in ((-2000,False),(-1940,True),(-1940,True),(-1880,False),(0,False)):
            record_visit(self.players,session,continued=continued,now=now+offset)
        event={"kind":"main","day":0}
        game={"origin":now*1000,"xp":50,"tasks":[],"history":[event],"archive":[],"contracts":{}}
        self.assertEqual(self.request(self.bob,"save",{**bob,"game":game})[0],200)
        grants={"district":2,"room":3,"decor":["radio"],"postcards":[1],"posters":["skyline"]}
        route="admin/player"
        detail=self.request(self.alice,route+"?id="+str(bob["id"]))[1]
        self.assertEqual(detail["stats"]["visits"],2)
        self.assertEqual(detail["stats"]["seconds30"],60)
        self.assertEqual(detail["stats"]["missions7"],1)
        self.assertEqual(self.request(self.alice,route,{**detail,"grants":{"postcards":[True]}})[0],400)
        self.assertEqual(self.request(self.alice,route,{**detail,"xp":10,"grants":grants})[0],200)
        self.assertEqual(self.request(self.alice,route,{**detail,"xp":99})[0],409)
        account=self.request(self.bob,"account")[1]
        self.assertEqual(account["game"]["xp"],10)
        self.assertEqual(account["xpAdjustment"],-40)
        self.assertEqual(account["grants"],grants)
        self.assertEqual(account["game"]["history"],[event])
        self.assertEqual(self.request(self.bob,"save",{**account,"game":{**game,"xp":100}})[0],400)
        self.assertEqual(self.request(self.bob,"save",{**account,"game":{**game,"xp":30,"history":[event,{"kind":"once","day":0}]}})[0],200)
        current=self.request(self.alice,route+"?id="+str(bob["id"]))[1]
        self.assertEqual(current["stats"]["missions7"],2)
        self.assertEqual(self.request(self.alice,route,{**current,"action":"reset"})[0],400)
        _,reset=self.request(self.alice,route,{**current,"action":"reset","confirm":True})
        self.assertEqual((reset["xp"],reset["grants"],reset["stats"]["visits"]),(0,{},2))
        stale=self.request(self.bob,"save",{**account,"game":game})
        self.assertEqual(stale[0],409)
        self.assertEqual(stale[1]["resetRevision"],reset["revision"])
        self.assertEqual(self.request(self.alice,route,{**reset,"blocked":True})[0],200)
        self.assertEqual(self.request(self.bob,"account")[0],401)
        self.assertEqual(self.request(self.bob,"miniapp",{"initData":signed_data(uid=200,now=now)})[0],403)
        self.assertEqual(self.request(self.alice,"players")[1]["total"],1)

    def test_metrics_csv_exports_every_player_with_admin_cookie_or_bearer(self):
        self.players.admin_owner=100
        self.login(self.alice,100,"Владелец")
        unsafe_name='＝1+2;"тест"'
        player=self.login(self.bob,200,unsafe_name)
        path="admin/metrics.csv"
        self.assertEqual(self.request(self.client(),path)[0],401)
        self.assertEqual(self.request(self.bob,path)[0],403)
        for uid in range(300,321):
            self.players.miniapp_login({"id":uid})

        now=int(time.time())
        session=self.players.miniapp_login({"id":200})
        record_visit(self.players,session,continued=False,now=now-60)
        record_visit(self.players,session,now=now)
        game={"origin":now*1000,"xp":50,"tasks":[],"history":[{"kind":"main","day":0}],
              "archive":[],"contracts":{}}
        self.assertEqual(self.request(self.bob,"save",{**player,"game":game})[0],200)
        self.assertEqual(self.request(self.alice,"admin/player",{**player,"revision":1,"admin":True})[0],200)
        detail=self.request(self.alice,"admin/player?id="+str(player["id"]))[1]

        with self.alice.open(self.base+path) as response:
            data=response.read()
            self.assertEqual(response.headers.get_content_type(),"text/csv")
            self.assertEqual(response.headers["Cache-Control"],"private, no-store")
            self.assertRegex(response.headers["Content-Disposition"],r'^attachment; filename="streaky-metrics-\d{4}-\d{2}-\d{2}\.csv"$')
        self.assertTrue(data.startswith(b"\xef\xbb\xbf"))
        rows=list(csv.DictReader(io.StringIO(data.decode("utf-8-sig")),delimiter=";"))
        self.assertEqual(len(rows),23)
        row=next(row for row in rows if row["ID игрока"]==str(player["id"]))
        self.assertEqual(row["Ник"],"Ник: "+unsafe_name)
        self.assertEqual(row["Роль"],"Администратор")
        self.assertEqual(row["XP"],"0")
        self.assertEqual(row["Миссии за 7 дней"],str(detail["stats"]["missions7"]))
        self.assertEqual(row["Входы за всё время"],str(detail["stats"]["visits"]))
        self.assertEqual(row["Время за 30 дней (мин, оценка)"],"1")
        self.assertEqual(row["Темп за неделю (миссий в день)"],"0,1")
        self.assertNotIn("telegram", "".join(rows[0]))
        with self.client().open(Request(self.base+path,headers={"Authorization":"Bearer "+session})) as response:
            self.assertEqual(response.read(),data)

    def test_code_bound_to_browser_expires_and_limits_attempts(self):
        ch=self.challenge(self.alice,100,"Алиса")
        self.assertEqual(self.request(self.bob,"verify",{**ch,"verifier":"wrong"})[0],401)
        wrong="000000" if ch["code"]!="000000" else "000001"
        for _ in range(5):
            self.assertEqual(self.request(self.alice,"verify",{**ch,"code":wrong})[0],401)
        self.assertEqual(self.request(self.alice,"verify",ch)[0],401)
        fresh=self.challenge(self.alice,100,"Алиса")
        with patch("streaky.city_players.time.time",return_value=9999999999):
            self.assertEqual(self.request(self.alice,"verify",fresh)[0],401)
