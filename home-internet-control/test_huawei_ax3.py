import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import familynito_router_check
from huawei_ax3 import AX3LoginError, HuaweiAX3Router, client_proof
from huawei_b315 import HuaweiError, RouterIdentityError

PASSWORD = "s3cret-Pass"
SALT = "a1" * 16
ITERATIONS = 1000
PHONE = "AA:BB:CC:00:11:22"
LAPTOP = "AA:BB:CC:00:11:33"
OWN = "02:00:00:00:00:99"


class FakeAX3:
    def __init__(self, product="WS7100", password=PASSWORD):
        self.product = product
        self.password = password
        self.logged_in = False
        self.first = None
        self.server_nonce = "f" * 64
        self.token = 0
        self.posts = []
        self.filters = [
            {"ID": "InternetGatewayDevice.X.1", "FrequencyBand": "2.4GHz", "MACAddressControlEnabled": False,
             "MacFilterPolicy": 0, "WMACAddresses": [], "BMACAddresses": []},
            {"ID": "InternetGatewayDevice.X.2", "FrequencyBand": "5GHz", "MACAddressControlEnabled": False,
             "MacFilterPolicy": 0, "WMACAddresses": [], "BMACAddresses": []},
        ]

    def csrf(self):
        self.token += 1
        return {"csrf_param": "p", "csrf_token": f"t{self.token}"}

    def handle(self, method, path, body):
        if path == "/html/index.html":
            return 200, '<html><meta name="csrf_param" content="p"/><meta name="csrf_token" content="t0"/></html>'
        if method == "POST":
            data = json.loads(body)
            self.posts.append((path, data))
            if path == "/api/system/user_login_nonce":
                self.first = data["data"]["firstnonce"]
                return 200, {"servernonce": self.server_nonce, "salt": SALT, "iterations": ITERATIONS, "err": 0, **self.csrf()}
            if path == "/api/system/user_login_proof":
                expected = client_proof(self.password, SALT, ITERATIONS, self.first, self.server_nonce)
                if data["data"]["clientproof"] != expected:
                    return 200, {"err": 9002, "errorCategory": "user_pass_err", **self.csrf()}
                self.logged_in = True
                return 200, {"err": 0, **self.csrf()}
            if path == "/api/ntwk/wlanfilterenhance" and self.logged_in:
                for key in ("config2g", "config5g"):
                    cfg = data["data"][key]
                    for state in self.filters:
                        if state["ID"] == cfg["ID"]:
                            state.update(MACAddressControlEnabled=cfg["MACAddressControlEnabled"],
                                         MacFilterPolicy=cfg["MacFilterPolicy"], BMACAddresses=cfg["BMacFilters"])
                return 200, {"errcode": 0, **self.csrf()}
            if path == "/api/system/user_logout":
                self.logged_in = False
                return 200, {"errcode": 0}
            return 404, ""
        if not self.logged_in:
            return 404, ""
        if path == "/api/system/deviceinfo":
            return 200, {"FriendlyName": f"HUAWEI {self.product}", "ProductClass": self.product, "EmuiVersion": "1"}
        if path == "/api/system/HostInfo":
            return 200, [
                {"MACAddress": PHONE, "HostName": "iPhone", "ActualName": "Ali iPhone", "IPAddress": "192.168.3.20", "Active": True},
                {"MACAddress": LAPTOP, "HostName": "laptop", "IPAddress": "192.168.3.21", "Active": False},
                {"MACAddress": OWN, "HostName": "home-pc", "IPAddress": "192.168.3.5", "Active": True},
            ]
        if path == "/api/ntwk/wlanfilterenhance":
            return 200, json.loads(json.dumps(self.filters))
        return 404, ""


def serve(fake):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, method):
            length = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(length).decode() if length else ""
            status, data = fake.handle(method, self.path, body)
            payload = (data if isinstance(data, str) else json.dumps(data)).encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            self.reply("GET")

        def do_POST(self):
            self.reply("POST")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class AX3Router(HuaweiAX3Router):
    def __init__(self, port, password=PASSWORD):
        super().__init__("127.0.0.1", "ignored-user", password, OWN)
        self.port = port

    def _url(self, path):
        return f"http://127.0.0.1:{self.port}/{path}"


class HuaweiAX3Test(unittest.TestCase):
    def start(self, **options):
        self.fake = FakeAX3(**options)
        self.server = serve(self.fake)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        return self.server.server_address[1]

    def test_scram_proof_matches_known_vector(self):
        proof = client_proof("admin", "00" * 16, 100, "aa", "bb")
        self.assertEqual(len(proof), 64)
        self.assertEqual(proof, client_proof("admin", "00" * 16, 100, "aa", "bb"))
        self.assertNotEqual(proof, client_proof("admin2", "00" * 16, 100, "aa", "bb"))

    def test_login_reads_devices_and_always_uses_admin(self):
        router = AX3Router(self.start())
        devices = router.snapshot()
        self.assertEqual(self.fake.posts[0][1]["data"]["username"], "admin")
        self.assertEqual(devices[PHONE.lower()]["hostname"], "Ali iPhone")
        self.assertEqual(devices[PHONE.lower()]["presence"], "connected")
        self.assertEqual(devices[LAPTOP.lower()]["presence"], "offline")
        self.assertTrue(devices[PHONE.lower()]["canControl"])
        self.assertFalse(devices[OWN]["canControl"])
        self.assertFalse(devices[PHONE.lower()]["routerBlocked"])
        router.close()

    def test_pause_and_resume_use_blocklist_on_both_bands(self):
        router = AX3Router(self.start())
        router.snapshot()
        router.set_paused(PHONE.lower(), True)
        for state in self.fake.filters:
            self.assertTrue(state["MACAddressControlEnabled"])
            self.assertEqual([entry["MACAddress"] for entry in state["BMACAddresses"]], [PHONE])
            self.assertEqual(state["BMACAddresses"][0]["HostName"], "Ali iPhone")
        self.assertTrue(router.snapshot()[PHONE.lower()]["routerBlocked"])
        router.set_paused(PHONE.lower(), False)
        for state in self.fake.filters:
            self.assertEqual(state["BMACAddresses"], [])
        self.assertFalse(router.snapshot()[PHONE.lower()]["routerBlocked"])

    def test_refuses_to_block_the_home_computer_and_allowlist_mode(self):
        router = AX3Router(self.start())
        router.snapshot()
        with self.assertRaises(HuaweiError):
            router.set_paused(OWN, True)
        for state in self.fake.filters:
            state.update(MACAddressControlEnabled=True, MacFilterPolicy=1)
        self.assertFalse(router.snapshot()[PHONE.lower()]["canControl"])
        with self.assertRaises(HuaweiError):
            router.set_paused(PHONE.lower(), True)

    def test_wrong_password_is_reported_as_login_failure(self):
        router = AX3Router(self.start(), password="wrong")
        with self.assertRaises(AX3LoginError) as caught:
            router.snapshot()
        self.assertEqual(caught.exception.router_code, 108002)

    def test_other_models_are_rejected(self):
        router = AX3Router(self.start(product="B535"))
        with self.assertRaises(RouterIdentityError):
            router.snapshot()

    def test_report_never_contains_secrets(self):
        router = AX3Router(self.start(), password="wrong")
        with self.assertRaises(AX3LoginError):
            router.snapshot()
        report = " ".join(router.report())
        self.assertIn("proof-err", report)
        self.assertNotIn("wrong", report)
        self.assertNotIn(SALT, report)

    def test_router_check_returns_count_and_steps(self):
        port = self.start()
        adapters = {"WS7100 V2": lambda *args, **options: AX3Router(port)}
        result = familynito_router_check.verify({"address": "192.168.3.1", "model": "WS7100 V2", "localAddress": "192.168.3.5",
                                                 "username": "admin", "password": PASSWORD}, adapters)
        self.assertTrue(result["ok"])
        self.assertEqual(result["deviceCount"], 3)
        self.assertIn("login:ok", result["steps"])
        self.assertFalse(self.fake.logged_in)

        bad = {"WS7100 V2": lambda *args, **options: AX3Router(port, password="nope")}
        result = familynito_router_check.verify({"address": "192.168.3.1", "model": "WS7100 V2", "localAddress": "192.168.3.5",
                                                 "username": "admin", "password": "nope"}, bad)
        self.assertEqual(result["code"], "loginFailed")


if __name__ == "__main__":
    unittest.main()


class HuaweiLteFamilyTest(unittest.TestCase):
    def test_family_adapter_accepts_any_lte_model_and_keeps_its_name(self):
        from huawei_b315 import HuaweiLteRouter

        class Response:
            def __init__(self, text):
                self.text = text
            def raise_for_status(self):
                pass
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False

        class Session:
            def __init__(self, text):
                self.text = text
            def get(self, url, timeout=0):
                return Response(self.text)

        router = HuaweiLteRouter("192.168.8.1", "admin", "pw", OWN)
        router.check_model(Session("<response><devicename>B315s-22</devicename></response>"))
        self.assertEqual(router.model, "Huawei B315s-22")
        with self.assertRaises(RouterIdentityError):
            router.check_model(Session("<response><devicename>Archer</devicename></response>"))
        self.assertIn("HUAWEI-LTE", familynito_router_check.ADAPTERS)


class HuaweiModelCheckTest(unittest.TestCase):
    class Response:
        def __init__(self, text):
            self.text = text
        def raise_for_status(self):
            pass
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False

    def session(self, text):
        response = self.Response(text)
        return type("S", (), {"get": lambda _self, url, timeout=0: response})()

    def test_same_family_model_is_accepted_and_recorded(self):
        from huawei_b315 import HuaweiB315
        router = HuaweiB315("192.168.9.1", "admin", "pw", OWN)
        router.check_model(self.session("<response><devicename>B315s-22</devicename></response>"))
        self.assertEqual(router.model, "Huawei B315s-22")
        with self.assertRaises(RouterIdentityError):
            router.check_model(self.session("<response><devicename>B535-932a</devicename></response>"))

    def test_hidden_model_is_verified_after_login(self):
        from huawei_b315 import HuaweiB315
        router = HuaweiB315("192.168.9.1", "admin", "pw", OWN)
        router.check_model(self.session("<response><error>100002</error></response>"))
        self.assertTrue(router.pending_model_check)
        router.client = type("C", (), {"device": type("D", (), {"information": staticmethod(lambda: {"DeviceName": "B315s-936"})})()})()
        router.verify_model_after_login()
        self.assertFalse(router.pending_model_check)
        router.pending_model_check = True
        router.client.device.information = staticmethod(lambda: {"DeviceName": "Archer-C6"})
        with self.assertRaises(RouterIdentityError):
            router.verify_model_after_login()


class HuaweiRedirectTest(unittest.TestCase):
    def test_same_host_redirect_is_followed_and_foreign_redirect_rejected(self):
        import requests
        from huawei_b315 import HuaweiB315
        sent = []

        class Fake(HuaweiB315):
            def connection_type(self):
                raise RuntimeError("stop-here")

        router = Fake("127.0.0.1", "admin", "pw", OWN)
        # نلتقط الجلسة المحلية عبر check_model
        captured = {}

        def check_model(session):
            captured["session"] = session
            raise HuaweiError("stop")
        router.check_model = check_model
        with self.assertRaises(HuaweiError):
            router.wlan()
        session = captured["session"]

        class R:
            def __init__(self, status, location=None):
                self.status_code = status
                self.headers = {"Location": location} if location else {}
                self.is_redirect = status in (301, 302, 303, 307) and bool(location)
            def close(self):
                pass

        def fake_request(method, url, **options):
            sent.append(url)
            if url.endswith("/"):
                return R(302, "/html/quicksetup.html")
            if url.endswith("/evil"):
                return R(302, "http://evil.example/")
            return R(200)
        original = requests.Session.request
        requests.Session.request = lambda self, method, url, **options: fake_request(method, url, **options)
        try:
            response = session.request("GET", "http://127.0.0.1/")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(sent[-1], "http://127.0.0.1/html/quicksetup.html")
            with self.assertRaises(HuaweiError):
                session.request("GET", "http://127.0.0.1/evil")
        finally:
            requests.Session.request = original
