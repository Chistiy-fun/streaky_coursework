"""Regression checks for tunnel selection before changing the bot menu."""
import importlib.util
import io
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

SITE = Path(__file__).resolve().parents[1]/"city"
spec = importlib.util.spec_from_file_location("telegram_launch",SITE/"telegram_launch.py")
launch = importlib.util.module_from_spec(spec)
with patch.object(sys,"path",[str(SITE),*sys.path]):
    spec.loader.exec_module(launch)


class TunnelTests(unittest.TestCase):
    def test_slow_then_healthy(self):
        timeout = subprocess.CompletedProcess([],28,"","operation timed out")
        ready = subprocess.CompletedProcess([],0,'{"app":"streaky-san-estero"}',"")
        with patch.object(subprocess,"run",side_effect=[timeout,ready]) as probe, patch.object(launch.time,"sleep"):
            launch.wait_for_site("https://example.test")
        self.assertEqual(probe.call_count,2)

    def test_reject_wrong_response_even_with_http_200(self):
        response = subprocess.CompletedProcess([],0,"<html>Proxy</html>","")
        with patch.object(subprocess,"run",return_value=response), patch.object(launch.time,"sleep"), patch.object(launch.time,"monotonic",side_effect=[0,65]):
            with self.assertRaisesRegex(RuntimeError,"не вернул статус"):
                launch.wait_for_site("https://example.test")

    def test_unresolved_name_is_never_approved_by_forcing_an_ip(self):
        url = "https://example.trycloudflare.com"
        def run(cmd, **kwargs):
            if "--resolve" in cmd:
                return subprocess.CompletedProcess(cmd, 0, '{"app":"streaky-san-estero"}', "")
            if cmd[-1].startswith("https://dns.google/"):
                return subprocess.CompletedProcess(cmd, 0, '{"Answer":[{"type":1,"data":"1.1.1.1"}]}', "")
            return subprocess.CompletedProcess(cmd, 6, "", "Could not resolve host")

        with patch.object(subprocess, "run", side_effect=run) as calls, patch.object(
            launch.time, "monotonic", side_effect=[0, 65]
        ):
            with self.assertRaisesRegex(RuntimeError, "Could not resolve host"):
                launch.wait_for_site(url)
        self.assertEqual(calls.call_count, 1)
        self.assertEqual(calls.call_args.args[0][-1], url + "/api/miniapp/status")

    def test_delay_until_new_hostname_is_visible(self):
        missing = subprocess.CompletedProcess([],6,"","Could not resolve host")
        game = subprocess.CompletedProcess([],0,'{"app":"streaky-san-estero"}',"")
        with patch.object(subprocess,"run",side_effect=[missing]*3+[game]), patch.object(launch.time,"sleep") as pause:
            launch.wait_for_site("https://example.trycloudflare.com")
        self.assertEqual([call.args[0] for call in pause.call_args_list],[2,4,8])

    def test_ssh_announcements_and_errors(self):
        with patch.object(launch.shutil,"which",side_effect=lambda s:s):
            _,pattern,_ = list(launch.tunnel_commands(8000))[-1]
        for line,host in [("edge.lhr.life tunneled with tls termination","edge.lhr.life"),
                          ("https://edge.lhr.rocks","edge.lhr.rocks"),
                          ("edge.example.test tunneled with tls termination","edge.example.test")]:
            proc=MagicMock(stdout=io.StringIO("Login: https://admin.localhost.run\n"+line+"\n"))
            self.assertEqual(launch.tunnel_url(proc,pattern),"https://"+host)
        proc=MagicMock(stdout=io.StringIO("ssh: connect to host localhost.run port 22: Connection timed out\n"))
        with self.assertRaisesRegex(RuntimeError,"port 22: Connection timed out"):
            launch.tunnel_url(proc,pattern)

    def test_monitor_allows_recovery_then_reports_sustained_failure(self):
        tunnel = MagicMock()
        tunnel.wait.side_effect = subprocess.TimeoutExpired("tunnel", 30)
        reasons = ["503", "503", None, "1033", "1033", "1033"]
        with patch.object(launch, "site_error", side_effect=reasons) as probe:
            self.assertEqual(launch.monitor_tunnel(tunnel, "https://edge.test"), "1033")
        self.assertEqual(probe.call_count, len(reasons))

    def test_menu_tracks_only_verified_tunnels_and_restores_on_stop(self):
        first = "https://first.trycloudflare.com"
        second = "https://second.lhr.life"
        for provider, urls, readiness, health, expected in [
            (None, [first, second], [RuntimeError("DNS"), None], [KeyboardInterrupt()], [second]),
            (None, [first, second], [None, None], ["1033", KeyboardInterrupt()], [first, second]),
            ("localhost.run", [second], [None], [KeyboardInterrupt()], [second]),
        ]:
            with self.subTest(provider=provider, readiness=readiness):
                original = {"type": "commands"}
                menus = [original]
                def api_call(method, **kwargs):
                    if method == "getChatMenuButton":
                        return menus[-1]
                    if method == "getMe":
                        return {"username": "game"}
                    self.assertEqual(method, "setChatMenuButton")
                    menus.append(kwargs["menu_button"])

                processes = []
                for url in urls:
                    process = MagicMock(stdout=io.StringIO(url + "\n"))
                    process.__enter__.return_value = process
                    process.poll.return_value = None
                    processes.append(process)
                api = MagicMock()
                api.call.side_effect = api_call
                with patch.object(launch.shutil, "which", side_effect=lambda name: name), patch.object(
                    subprocess, "Popen", side_effect=processes
                ) as start, patch.object(launch, "wait_for_site", side_effect=readiness) as probe, patch.object(
                    launch, "monitor_tunnel", side_effect=health
                ), self.assertRaises(KeyboardInterrupt):
                    launch.connect_game(8000, api, provider)
                self.assertEqual([m["web_app"]["url"] for m in menus[1:-1]], expected)
                self.assertEqual(menus[-1], original)
                self.assertEqual([c.args[0] for c in probe.call_args_list], urls)
                for process in processes:
                    process.terminate.assert_called_once()
                if provider == "localhost.run":
                    self.assertEqual(start.call_args.args[0][0], "ssh")
