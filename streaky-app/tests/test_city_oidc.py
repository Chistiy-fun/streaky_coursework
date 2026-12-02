import gzip
import base64
import io
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from http.client import HTTPConnection
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

from streaky.city_login_qr import begin_pairing
from streaky.city_oidc import ISSUER, TelegramLogin
from streaky.city_players import Players
from streaky.core import Problem
from test_city_players import TestTelegram, site

try:
    import jwt
    from cryptography.hazmat.primitives.asymmetric import rsa
except ImportError:
    jwt = None


@unittest.skipIf(jwt is None, "Install requirements-city.txt to test Telegram OpenID Connect")
class TestTelegramLogin(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.players = Players(Path(temp.name) / "game.sqlite")
        self.login = TelegramLogin("123", "test-secret", "https://example.test")

    def test_consumes_browser_bound_state_and_reuses_existing_account(self):
        old = self.players.miniapp_login({"id":456,"first_name":"Original"})
        url, browser = self.login.begin(self.players)
        query = parse_qs(urlsplit(url).query)
        state = query["state"][0]
        self.assertEqual(query["scope"], ["openid profile"])
        self.assertEqual(query["code_challenge_method"], ["S256"])
        with patch.object(self.login, "exchange", return_value={"sub":"unrelated","id":"456","name":"Other"}) as exchange:
            with self.assertRaises(Problem):
                self.login.finish(self.players,state,"different-browser","example-code")
            exchange.assert_not_called()
            token = self.login.finish(self.players,state,browser,"example-code")
            self.assertEqual(self.players.get(token), self.players.get(old))
            self.assertEqual(exchange.call_count,1)
            with self.assertRaises(Problem):
                self.login.finish(self.players,state,browser,"example-code")

    def test_pending_login_limits_are_per_source_for_each_flow(self):
        for begin in (self.players.begin, lambda source:self.login.begin(self.players,source=source),
                      lambda source:begin_pairing(self.players,"https://example.test",source)):
            with patch("streaky.city_login_qr.qr_svg",return_value="qr"):
                for _ in range(16):
                    begin("a")
                with self.assertRaises(Problem) as error:
                    begin("a")
                self.assertEqual(error.exception.status,429)
                self.assertTrue(begin("b"))

    def test_token_signature_and_claims(self):
        key = rsa.generate_private_key(public_exponent=65537,key_size=2048)
        other_key = rsa.generate_private_key(public_exponent=65537,key_size=2048)
        now = int(time.time())
        claims = {"iss":ISSUER,"aud":"123","exp":now+60,"iat":now,"sub":"unused","id":456}
        with patch.object(self.login.keys,"get_signing_key_from_jwt",return_value=SimpleNamespace(key=key.public_key())):
            for data, signing_key in ((claims,key),({**claims,"iss":"https://example.test"},key),
                                      ({**claims,"aud":"other"},key),({**claims,"exp":now-120},key),
                                      (claims,other_key)):
                token = jwt.encode(data,signing_key,algorithm="RS256")
                response = io.BytesIO(json.dumps({"id_token":token}).encode())
                response.headers = {}
                with patch.object(self.login.http,"open",return_value=response) as request:
                    if data==claims and signing_key is key:
                        self.assertEqual(self.login.exchange("test-code","test-verifier")["id"],456)
                        sent = parse_qs(request.call_args.args[0].data.decode())
                        self.assertEqual(sent["code_verifier"],["test-verifier"])
                    else:
                        with self.assertRaises(Problem):
                            self.login.exchange("test-code","test-verifier")

    def test_compressed_telegram_token_and_keys(self):
        key = rsa.generate_private_key(public_exponent=65537,key_size=2048)
        now = int(time.time())
        claims = {"iss":ISSUER,"aud":"123","exp":now+60,"iat":now,"sub":"unused","id":456}
        token = jwt.encode(claims,key,algorithm="RS256",headers={"kid":"telegram-key"})
        public = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
        public.update({"kid":"telegram-key","use":"sig","alg":"RS256"})

        def telegram_response(request, *, timeout):
            data = {"id_token":token} if request.full_url.endswith("/token") else {"keys":[public]}
            response = io.BytesIO(gzip.compress(json.dumps(data).encode()))
            response.headers = {"Content-Encoding":"gzip"}
            return response

        with patch.object(self.login.http,"open",side_effect=telegram_response) as fetch:
            self.assertEqual(self.login.exchange("code","verifier")["id"],456)
            self.assertEqual(self.login.exchange("another-code","verifier")["id"],456)
            self.assertEqual(fetch.call_count,3)  # two token requests and one cached key set

    def test_browser_redirect_sets_secure_session_cookie(self):
        self.check_browser_login("/auth/telegram/start")

    def test_native_qr_redirect_logs_in_the_original_browser(self):
        self.check_browser_login("/auth/telegram/start?mode=qr", show_qr=True)

    def check_browser_login(self, path, *, show_qr=False):
        server = site.create_server(("127.0.0.1",0),self.players,TestTelegram(),self.login)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        connection = HTTPConnection("127.0.0.1",server.server_port,timeout=3)
        self.addCleanup(connection.close)
        connection.request("POST","/api/login",body="{}",headers={"Content-Type":"application/json"})
        self.assertEqual(json.loads(connection.getresponse().read()), {"oidc":True})
        connection.request("GET",path)
        start = connection.getresponse()
        self.assertEqual(start.status,303)
        location = urlsplit(start.getheader("Location"))
        self.assertEqual(location._replace(query="").geturl(), ISSUER + "/auth")
        query = parse_qs(location.query)
        self.assertEqual(query.get("force_qr"), ["1"] if show_qr else None)
        self.assertEqual(query["redirect_uri"], [self.login.redirect_uri])
        browser = start.getheader("Set-Cookie")
        self.assertIn("HttpOnly; Secure; SameSite=Lax",browser)
        start.read()
        callback = "/auth/telegram/callback?code=example-code&state="+query["state"][0]
        with patch.object(self.login,"exchange",return_value={"id":456,"name":"A"}):
            connection.request("GET",callback,headers={"Cookie":browser.split(";")[0]})
            result = connection.getresponse()
            self.assertEqual(result.status,303)
            self.assertEqual(result.getheader("Location"),"/#players")
            cookies = [value for key,value in result.getheaders() if key.lower()=="set-cookie"]
            session = next(value for value in cookies if value.startswith("streaky_session="))
            self.assertIn("Secure",session)
            result.read()
        connection.request("GET","/api/account",headers={"Cookie":session.split(";")[0]})
        self.assertEqual(json.loads(connection.getresponse().read())["name"],"A")

    def test_phone_approval_can_only_be_claimed_once_by_the_desktop(self):
        server = site.create_server(("127.0.0.1",0),self.players,TestTelegram(),self.login)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        desktop, phone = (HTTPConnection("127.0.0.1",server.server_port,timeout=3) for _ in range(2))
        self.addCleanup(desktop.close)
        self.addCleanup(phone.close)

        def post(path, payload):
            desktop.request("POST",path,body=json.dumps(payload),headers={"Content-Type":"application/json"})
            return desktop.getresponse()

        pair = json.loads(post("/api/login/qr",{}).read())
        self.assertIn(b"<svg",base64.b64decode(pair["qr"]))
        credentials = {k:pair[k] for k in ("ticket","verifier")}
        claim = "/api/login/qr/claim"
        self.assertEqual(json.loads(post(claim,credentials).read()), {"ready":False})
        phone.request("GET","/auth/telegram/qr?"+urlencode({"ticket":pair["ticket"]}))
        response = phone.getresponse()
        self.assertEqual(response.status,200)
        self.assertIn(pair["match"].encode(),response.read())
        phone.request("POST","/auth/telegram/qr",body=urlencode({"ticket":pair["ticket"]}),
                      headers={"Content-Type":"application/x-www-form-urlencoded","Origin":"https://example.test"})
        response = phone.getresponse()
        self.assertEqual(response.status,303)
        state = parse_qs(urlsplit(response.getheader("Location")).query)["state"][0]
        cookie = response.getheader("Set-Cookie").split(";")[0]
        response.read()
        with patch.object(self.login,"exchange",return_value={"id":456,"name":"A"}):
            phone.request("GET","/auth/telegram/callback?"+urlencode({"state":state,"code":"sample"}),headers={"Cookie":cookie})
            response = phone.getresponse()
            self.assertEqual(response.getheader("Location"),"/auth/telegram/qr/done")
            self.assertFalse(any(value.startswith("streaky_session=") for key,value in response.getheaders() if key.lower()=="set-cookie"))
            response.read()
        rejected = post(claim,{**credentials,"verifier":"0"*43})
        self.assertEqual(rejected.status,410)
        rejected.read()
        response = post(claim,credentials)
        session = response.getheader("Set-Cookie")
        self.assertIn("Secure",session)
        self.assertEqual(json.loads(response.read()), {"ready":True})
        desktop.request("GET","/api/account",headers={"Cookie":session.split(";")[0]})
        self.assertEqual(json.loads(desktop.getresponse().read())["name"],"A")
        repeated = post(claim,credentials)
        self.assertEqual(repeated.status,410)
        repeated.read()
        expired_pair = json.loads(post("/api/login/qr",{}).read())
        with patch("streaky.city_login_qr.time.time",return_value=time.time()+301):
            expired = post(claim,expired_pair)
            self.assertEqual(expired.status,410)
            expired.read()
