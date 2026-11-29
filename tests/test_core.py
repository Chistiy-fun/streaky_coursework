import hashlib
import hmac
import json
import sqlite3
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from streaky.bot import Bot, TelegramError
from streaky.core import Problem, Store, validate_init_data
from streaky.server import create_server


def signed_data(uid=42, now=1000, token="123:test", **extra):
    data = {"auth_date": str(now), "user": json.dumps({"id": uid, "first_name": "Тест"}), **extra}
    check = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    data["hash"] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    return urlencode(data)


class StoreFixture(unittest.TestCase):
    def setUp(self):
        self.store = Store(":memory:")
        self.store.ensure_user(1, "Аня", 1)
        self.store.execute("UPDATE users SET onboarded=1 WHERE id=1")
        self.store.ensure_user(2, "Саша", 2)
        self.today = self.store.today(1)
        self.hid = self.store.add_habit(1, "Почитать", "read")

    def tearDown(self):
        self.store.db.close()


class CoreTests(StoreFixture):
    def seed_days(self, values, end=None):
        end=end or self.today
        start=end-timedelta(days=len(values)-1)
        self.store.execute("UPDATE habits SET created=? WHERE id=?", (start.isoformat(),self.hid))
        for i,value in enumerate(values):
            if value is not None:
                self.store.execute("INSERT OR REPLACE INTO entries VALUES(?,?,?,?,?)", (self.hid,(start+timedelta(days=i)).isoformat(),int(value),None,"test"))
        return self.store.owned(1,self.hid)

    def test_streak_uses_full_history_and_waits_for_today(self):
        habit=self.seed_days([True]*12+[None])
        streak=self.store.streak(habit,self.today)
        self.assertEqual((streak["current"],streak["best"],streak["pending_today"]),(12,12,True))
        self.store.checkin(1,self.hid,self.today.isoformat(),True)
        streak=self.store.snapshot(1)["habits"][0]["streak"]
        self.assertEqual((streak["current"],streak["best"]),(13,13))

    def test_streak_no_missing_and_correction_recalculate(self):
        habit=self.seed_days([True]*5+[None,None])
        self.assertEqual(self.store.streak(habit,self.today)["current"],0)
        self.store.checkin(1,self.hid,(self.today-timedelta(days=1)).isoformat(),True)
        self.assertEqual(self.store.streak(habit,self.today)["current"],6)
        self.store.checkin(1,self.hid,self.today.isoformat(),False)
        self.assertEqual(self.store.streak(habit,self.today)["current"],0)
        self.assertEqual(self.store.streak(habit,self.today)["best"],6)
        self.store.checkin(1,self.hid,self.today.isoformat(),True)
        self.assertEqual(self.store.streak(habit,self.today)["best"],7)
        self.store.checkin(1,self.hid,(self.today-timedelta(days=2)).isoformat(),None)
        self.assertEqual(self.store.streak(habit,self.today)["current"],2)

    def test_streak_uses_profile_timezone_midnight(self):
        self.seed_days([True,True])
        now=datetime.combine(self.today,datetime.min.time(),tzinfo=timezone.utc)+timedelta(hours=15)
        self.store.settings(1,{"timezone":"Asia/Vladivostok"})
        local_day=self.store.today(1,now)
        self.assertEqual(local_day,self.today+timedelta(days=1))
        self.assertEqual(self.store.streak(self.store.owned(1,self.hid),local_day)["current"],2)
        self.assertEqual(self.store.streak(self.store.owned(1,self.hid),local_day+timedelta(days=1))["current"],0)

    def test_rule_change_applies_tomorrow_and_preserves_csv(self):
        hid=self.store.add_habit(1,"Писать","create","Написать строку")
        self.store.checkin(1,hid,self.today.isoformat(),True)
        self.store.edit_habit(1,hid,{"name":"Мои заметки","rule":"Написать абзац"})
        self.assertEqual(self.store.rule_at(hid,self.today.isoformat()),"Написать строку")
        self.assertEqual(self.store.rule_at(hid,(self.today+timedelta(days=1)).isoformat()),"Написать абзац")
        self.assertIn("Написать строку",self.store.export(1))
        self.store.edit_habit(1,hid,{"name":"Записывать идеи"})
        self.assertEqual(self.store.rule_at(hid,(self.today+timedelta(days=1)).isoformat()),"Написать абзац")
        with self.assertRaises(Problem):
            self.store.edit_habit(2,hid,{"name":"Чужая привычка"})

    def test_restore_keeps_archived_days_out_of_denominator(self):
        self.seed_days([True,None,None,None,None,None,None])
        self.store.execute("UPDATE habits SET archived=? WHERE id=?", ((self.today-timedelta(days=5)).isoformat(),self.hid))
        self.store.execute("INSERT INTO habit_breaks(habit_id,start) VALUES(?,?)", (self.hid,(self.today-timedelta(days=5)).isoformat()))
        self.store.restore(1,self.hid)
        habit=self.store.snapshot(1)["habits"][0]
        self.assertEqual(habit["stats"],{"yes":1,"no":0,"missing":1,"total":2})
        with self.assertRaises(Problem):
            self.store.checkin(1,self.hid,(self.today-timedelta(days=2)).isoformat(),True)
        self.store.checkin(1,self.hid,self.today.isoformat(),True)
        self.assertEqual(self.store.snapshot(1)["habits"][0]["streak"]["current"],1)

    def test_restore_limit_ownership_and_repeated_cycles(self):
        self.store.archive(1,self.hid)
        for i in range(3):
            self.store.add_habit(1,f"Новая {i}")
        with self.assertRaises(Problem):
            self.store.restore(1,self.hid)
        with self.assertRaises(Problem):
            self.store.restore(2,self.hid)
        self.store.archive(1,self.store.habits(1)[0]["id"])
        self.store.restore(1,self.hid)
        self.store.checkin(1,self.hid,self.today.isoformat(),True)
        self.store.archive(1,self.hid)
        self.store.restore(1,self.hid)
        self.assertEqual(self.store.snapshot(1)["habits"][0]["stats"]["yes"],1)

    def test_bounded_pause_resumes_on_selected_local_day(self):
        until=(self.today+timedelta(days=2)).isoformat()
        self.store.settings(1,{"paused":True,"pause_until":until})
        user=self.store.user(1)
        self.assertTrue(self.store.is_paused(user,self.today+timedelta(days=1)))
        self.assertFalse(self.store.is_paused(user,self.today+timedelta(days=2)))
        with self.assertRaises(Problem):
            self.store.settings(1,{"paused":True,"pause_until":self.today.isoformat()})
        self.store.settings(1,{"paused":False})
        self.assertIsNone(self.store.user(1)["pause_until"])

    def test_onboarding_is_atomic_and_creates_only_one_habit(self):
        data={"name":"Писать","icon":"create","rule":"Строка текста","reminder":"19:45","timezone":"Asia/Tbilisi"}
        with self.assertRaises(Problem):
            self.store.onboard(2,{**data,"name":""})
        self.assertEqual(self.store.user(2)["reminder"],"21:00")
        self.assertEqual(self.store.habits(2),[])
        self.store.onboard(2,data)
        self.assertEqual(len(self.store.habits(2)),1)
        self.assertEqual(self.store.user(2)["reminder"],"19:45")
        self.assertTrue(self.store.user(2)["onboarded"])
        with self.assertRaises(Problem):
            self.store.onboard(2,data)

    def test_initial_mvp_database_migrates_without_losing_entries(self):
        with tempfile.TemporaryDirectory() as folder:
            path=folder+"/old.sqlite3"
            db=sqlite3.connect(path)
            db.executescript("""
                CREATE TABLE users (id INTEGER PRIMARY KEY,name TEXT,timezone TEXT DEFAULT 'Europe/Moscow',reminder TEXT DEFAULT '21:00',paused INTEGER DEFAULT 0,chat_id INTEGER,created TEXT,demo INTEGER DEFAULT 0);
                CREATE TABLE habits (id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,name TEXT,icon TEXT,created TEXT,archived TEXT);
                CREATE TABLE entries (habit_id INTEGER REFERENCES habits(id) ON DELETE CASCADE,day TEXT,value INTEGER,context TEXT,updated TEXT,PRIMARY KEY(habit_id,day));
                INSERT INTO users(id,name,created) VALUES(1,'Аня','2026-10-01');
                INSERT INTO habits VALUES(1,1,'Читать','read','2026-10-01','2026-10-20');
                INSERT INTO entries VALUES(1,'2026-10-19',1,NULL,'test');
            """)
            db.close()
            upgraded=Store(path)
            self.assertTrue(upgraded.user(1)["onboarded"])
            self.assertEqual(len(upgraded.rows("SELECT * FROM habit_breaks")),1)
            self.assertEqual(upgraded.rows("SELECT value FROM entries")[0]["value"],1)
            upgraded.db.close()
            reopened=Store(path)
            self.assertEqual(len(reopened.rows("SELECT * FROM habit_breaks")),1)
            reopened.db.close()

    def test_init_data_authenticity_age_and_duplicates(self):
        self.assertEqual(validate_init_data(signed_data(signature="also-signed"), "123:test", 1010)["id"], 42)
        for raw, now in [(signed_data(), 90000), (signed_data(), 900), (signed_data()+"&user=x", 1000), (signed_data().replace("1000", "1001"), 1000)]:
            with self.subTest(raw=raw):
                with self.assertRaises(Problem):
                    validate_init_data(raw, "123:test", now)
        with self.assertRaises(Problem):
            validate_init_data(signed_data(), "wrong-token", 1000)

    def test_max_three_under_concurrent_requests(self):
        errors = []
        def add(i):
            try:
                self.store.add_habit(1, f"Привычка {i}")
            except Problem:
                errors.append(i)
        threads = [threading.Thread(target=add, args=(i,)) for i in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(self.store.habits(1)), 3)
        self.assertEqual(len(errors), 6)

    def test_missing_is_separate_and_pre_creation_days_excluded(self):
        stats = self.store.snapshot(1)["habits"][0]["stats"]
        self.assertEqual(stats, {"yes": 0, "no": 0, "missing": 1, "total": 1})
        self.store.execute("UPDATE habits SET created=? WHERE id=?", ((self.today-timedelta(days=6)).isoformat(), self.hid))
        self.store.checkin(1, self.hid, self.today.isoformat(), False, "busy")
        stats = self.store.snapshot(1)["habits"][0]["stats"]
        self.assertEqual(stats, {"yes": 0, "no": 1, "missing": 6, "total": 7})
        self.assertIn(self.today.isoformat(), self.store.report(1))
        self.assertEqual(self.store.snapshot(1)["contexts"][0]["count"], 1)

    def test_update_idempotence_context_and_clear(self):
        day = self.today.isoformat()
        self.store.checkin(1, self.hid, day, False, "away")
        self.store.checkin(1, self.hid, day, False, "busy")
        self.assertEqual(len(self.store.rows("SELECT * FROM entries")), 1)
        self.store.checkin(1, self.hid, day, True, "busy")
        self.assertIsNone(self.store.rows("SELECT * FROM entries")[0]["context"])
        with self.assertRaises(Problem):
            self.store.set_context(1, self.hid, day, "busy")
        self.store.checkin(1, self.hid, day, None)
        self.assertEqual(self.store.rows("SELECT * FROM entries"), [])

    def test_ownership_future_dates_and_input_types(self):
        for uid, day, value in [(2,self.today,True),(1,self.today+timedelta(days=1),True),(1,self.today-timedelta(days=1),True),(1,self.today,1),(1,self.today,"false")]:
            with self.subTest(uid=uid,day=day,value=value), self.assertRaises(Problem):
                self.store.checkin(uid, self.hid, day.isoformat(), value)
        with self.assertRaises(Problem):
            self.store.archive(2, self.hid)

    def test_archive_preserves_history_but_stops_new_marks(self):
        self.store.checkin(1, self.hid, self.today.isoformat(), True)
        self.store.archive(1, self.hid)
        self.assertEqual(self.store.habits(1), [])
        self.assertEqual(self.store.snapshot(1)["habits"][0]["stats"]["yes"], 1)
        self.assertIn("Почитать", self.store.export(1))
        with self.assertRaises(Problem):
            self.store.checkin(1, self.hid, self.today.isoformat(), False)

    def test_settings_validation_and_timezone_midnight(self):
        self.store.settings(1, {"timezone": "Asia/Vladivostok", "reminder": "00:05", "paused": False})
        now = datetime(2026, 10, 28, 15, 0, tzinfo=timezone.utc)
        self.assertEqual(self.store.today(1, now).isoformat(), "2026-10-29")
        for data in [{"timezone":"fake/zone"},{"reminder":"9:00"},{"reminder":"24:00"},{"paused":"false"},{"timezone":None}]:
            with self.subTest(data=data), self.assertRaises(Problem):
                self.store.settings(1, data)

    def test_deletion_cascades_and_csv_formula_escaping(self):
        hid = self.store.add_habit(1, '=HYPERLINK("bad")')
        self.store.checkin(1, hid, self.today.isoformat(), True)
        self.assertIn("'=HYPERLINK", self.store.export(1))
        self.store.claim_delivery(1, "daily", self.today.isoformat())
        self.store.delete_user(1)
        for table in ("habits", "entries", "deliveries"):
            self.assertEqual(self.store.rows(f"SELECT * FROM {table}"), [])
        self.assertEqual(self.store.user(2)["name"], "Саша")

    def test_delivery_lease_retry_and_sent_idempotence(self):
        self.assertTrue(self.store.claim_delivery(1,"daily","2026-10-28",now=1000))
        self.assertFalse(self.store.claim_delivery(1,"daily","2026-10-28",now=1050))
        self.assertTrue(self.store.claim_delivery(1,"daily","2026-10-28",now=1121))
        self.store.delivery_result(1,"daily","2026-10-28",True)
        self.assertFalse(self.store.claim_delivery(1,"daily","2026-10-28",now=9999999999))


class FakeTelegram:
    def __init__(self):
        self.calls = []
        self.fail = False

    def call(self, method, **data):
        self.calls.append((method, data))
        if self.fail and method == "sendMessage":
            raise TelegramError(403)
        return True


class BotTests(StoreFixture):
    def test_invalid_command_does_not_interrupt_following_messages(self):
        api=FakeTelegram()
        bot=Bot(self.store,api)
        for cmd in ("   ", "/remove ²", "/rename 9223372036854775808 test", "/restore invalid", "/help"):
            bot.handle({"message":{"from":{"id":1},"chat":{"type":"private","id":1},"text":cmd}})
        self.assertIn("/today",api.calls[-1][1]["text"])
        self.assertFalse(self.store.owned(1,self.hid)["archived"])

    def test_scheduler_resumes_after_bounded_pause(self):
        api=FakeTelegram();bot=Bot(self.store,api)
        self.store.settings(1,{"paused":True,"pause_until":(self.today+timedelta(days=1)).isoformat()})
        now=datetime.combine(self.today,datetime.min.time(),tzinfo=timezone.utc)+timedelta(hours=18)
        bot.tick(now)
        self.assertEqual(api.calls,[])
        bot.tick(now+timedelta(days=1))
        daily=[call for call in api.calls if call[1].get("text","").startswith("Как сегодня")]
        self.assertEqual(len(daily),1)
        bot.tick(now+timedelta(days=1,minutes=1))
        self.assertEqual(len([call for call in api.calls if call[1].get("text","").startswith("Как сегодня")]),1)

    def test_incomplete_onboarding_does_not_schedule_question(self):
        api=FakeTelegram();bot=Bot(self.store,api)
        self.store.settings(1,{"paused":True})
        self.store.add_habit(2,"Писать")
        bot.tick(datetime.combine(self.today,datetime.min.time(),tzinfo=timezone.utc)+timedelta(hours=18))
        self.assertEqual(api.calls,[])

    def test_no_answer_is_one_click_without_context_question(self):
        api=FakeTelegram();bot=Bot(self.store,api)
        bot.callback({"id":"q","from":{"id":1},"message":{"chat":{"id":1,"type":"private"},"message_id":1},"data":f"a:{self.hid}:{self.today}:0"})
        method,payload=api.calls[-1]
        self.assertEqual(method,"editMessageText")
        self.assertNotIn("хотите отметить обстоятельство",payload["text"])
        self.assertIn("Обстоятельство (по желанию)",str(payload["reply_markup"]))
        self.assertEqual(self.store.snapshot(1)["habits"][0]["stats"]["no"],1)
        self.store.set_context(1,self.hid,self.today.isoformat(),"busy")
        bot.callback({"id":"q2","from":{"id":1},"message":{"chat":{"id":1,"type":"private"},"message_id":1},"data":f"a:{self.hid}:{self.today}:0"})
        self.assertEqual(self.store.snapshot(1)["habits"][0]["entries"][self.today.isoformat()]["context"],"busy")

    def test_bot_first_run_habit_time_then_first_question(self):
        api=FakeTelegram();bot=Bot(self.store,api)
        query={"id":"q","from":{"id":2},"message":{"chat":{"id":2,"type":"private"},"message_id":1}}
        bot.callback({**query,"data":"add:2"})
        self.assertIn("Когда задавать",api.calls[-1][1]["text"])
        bot.callback({**query,"data":"time:2000"})
        self.assertEqual(self.store.user(2)["reminder"],"20:00")
        self.assertTrue(self.store.user(2)["onboarded"])
        self.assertIn("Как сегодня",api.calls[-1][1]["text"])

    def test_chat_flow_and_cross_account_callback(self):
        api=FakeTelegram()
        bot=Bot(self.store,api)
        bot.handle({"message":{"from":{"id":1},"chat":{"id":1,"type":"private"},"text":"/today"}})
        text=api.calls[-1][1]["text"]
        self.assertIn("Как сегодня",text)
        self.assertEqual(len(api.calls[-1][1]["reply_markup"]["inline_keyboard"]),1)
        bot.callback({"id":"q","from":{"id":2},"message":{"chat":{"id":2,"type":"private"},"message_id":1},"data":f"a:{self.hid}:{self.today}:1"})
        self.assertEqual(self.store.rows("SELECT * FROM entries"),[])
        self.assertTrue(api.calls[-1][1]["show_alert"])

    def test_scheduler_timezone_pause_and_no_duplicates(self):
        api=FakeTelegram()
        bot=Bot(self.store,api)
        self.store.execute("UPDATE habits SET created='2026-10-01' WHERE id=?", (self.hid,))
        now=datetime(2026,10,28,18,0,tzinfo=timezone.utc) # 21:00 Moscow
        bot.tick(now-timedelta(minutes=1))
        self.assertEqual(len(api.calls),0)
        bot.tick(now)
        bot.tick(now+timedelta(minutes=1))
        self.assertEqual(len(api.calls),1)
        self.store.settings(1,{"paused":True})
        bot.tick(now+timedelta(days=1))
        self.assertEqual(len(api.calls),1)

    def test_blocked_bot_pauses_delivery(self):
        api=FakeTelegram();api.fail=True
        bot=Bot(self.store,api)
        self.store.execute("UPDATE habits SET created='2026-10-01' WHERE id=?", (self.hid,))
        bot.tick(datetime(2026,10,28,18,0,tzinfo=timezone.utc))
        self.assertTrue(self.store.user(1)["paused"])

    def test_monday_report_covers_previous_complete_week(self):
        self.store.execute("UPDATE habits SET created='2026-10-01' WHERE id=?", (self.hid,))
        api=FakeTelegram()
        bot=Bot(self.store,api)
        now=datetime(2026,10,26,18,0,tzinfo=timezone.utc)
        bot.tick(now)
        self.assertEqual(len(api.calls),2)
        self.assertIn("2026-10-19 — 2026-10-25",api.calls[0][1]["text"])
        self.assertIn("без ответа — 7",api.calls[0][1]["text"])
        self.assertIn("2026-10-26",api.calls[1][1]["text"])
        bot.tick(now)
        self.assertEqual(len(api.calls),2)

    def test_deleted_account_not_recreated_by_callback(self):
        self.store.delete_user(1)
        api=FakeTelegram()
        Bot(self.store,api).callback({"id":"q","from":{"id":1},"message":{"chat":{"id":1,"type":"private"},"message_id":1},"data":"add:0"})
        self.assertEqual(self.store.rows("SELECT * FROM users WHERE id=1"),[])


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.store=Store(":memory:")
        self.server=create_server(self.store, port=0, token="123:test")
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True)
        self.thread.start()
        self.base=f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.store.db.close()

    def request(self,path,method="GET",data=None,headers=None):
        hdr={"Content-Type":"application/json",**(headers or {})}
        req=Request(self.base+path,method=method,headers=hdr,data=None if data is None else json.dumps(data).encode())
        try:
            with urlopen(req,timeout=3) as response:
                return response.status,json.load(response)
        except HTTPError as exc:
            with exc:
                return exc.code,json.load(exc)

    def test_full_browser_api_and_ownership(self):
        self.assertEqual(self.request("/api/state")[1]["habits"],[])
        self.assertEqual(self.request("/api/habits","POST",{"name":"Читать","icon":"read"})[0],200)
        state=self.request("/api/state")[1]
        hid=state["habits"][0]["id"]
        self.assertEqual(self.request("/api/checkin","POST",{"habit_id":hid,"day":state["today"],"value":False,"context":"busy"})[0],200)
        self.assertEqual(self.request("/api/state")[1]["habits"][0]["stats"]["no"],1)
        import time
        headers={"X-Telegram-Init-Data":signed_data(now=int(time.time()))}
        self.assertEqual(self.request("/api/habits/"+str(hid),"DELETE",{},headers)[0],404)
        self.assertEqual(self.request("/api/account","DELETE",{})[0],200)
        self.assertEqual(self.request("/api/state")[1]["habits"],[])


    def test_onboarding_edit_restore_and_connection_status(self):
        status,initial=self.request("/api/state")
        self.assertFalse(initial["user"]["onboarded"])
        self.assertFalse(initial["connection"]["delivery_ready"])
        self.assertEqual(self.request("/api/onboarding","POST",{"name":"Писать","icon":"create","rule":"Строка","reminder":"20:15"})[0],200)
        data=self.request("/api/state")[1]
        hid=data["habits"][0]["id"]
        self.assertTrue(data["user"]["onboarded"])
        self.assertEqual(self.request(f"/api/habits/{hid}","POST",{"name":"Заметки","rule":"Абзац"})[0],200)
        self.assertEqual(self.request(f"/api/habits/{hid}","DELETE",{})[0],200)
        self.assertEqual(self.request(f"/api/habits/{hid}/restore","POST",{})[0],200)
        habit=self.request("/api/state")[1]["habits"][0]
        self.assertEqual(habit["name"],"Заметки")
        self.assertIsNone(habit["archived"])
        self.assertEqual(habit["rule"],"Строка")
        self.assertEqual(habit["next_rule"]["rule"],"Абзац")

    def test_origin_proxy_and_malformed_requests(self):
        self.assertEqual(self.request("/api/habits","POST",{"name":"X"},{"Origin":"https://evil.example"})[0],403)
        self.assertEqual(self.request("/api/state",headers={"X-Forwarded-For":"1.2.3.4"})[0],401)
        self.assertEqual(self.request("/api/state",headers={"Host":"evil.example"})[0],403)
        self.assertEqual(self.request("/api/habits","POST",[])[0],400)
        self.assertEqual(self.request("/api/state",headers={"X-Telegram-Init-Data":"fake"})[0],401)

    def test_demo_is_explicit_and_real_accounts_cannot_seed(self):
        self.assertEqual(self.request("/api/demo","POST",{})[0],200)
        self.assertEqual(len(self.request("/api/state")[1]["habits"]),3)
        self.assertTrue(self.request("/api/state")[1]["sample_data"])
        self.assertEqual(self.request("/api/demo","POST",{})[0],400)
        import time
        self.assertEqual(self.request("/api/demo","POST",{}, {"X-Telegram-Init-Data":signed_data(now=int(time.time()))})[0],404)

    def test_production_has_no_anonymous_demo(self):
        self.server.shutdown();self.thread.join();self.server.server_close()
        self.server=create_server(self.store,port=0,token="123:test",development=False)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.base=f"http://127.0.0.1:{self.server.server_port}"
        self.assertEqual(self.request("/api/state")[0],401)


if __name__ == "__main__":
    unittest.main()
