import base64
from copy import deepcopy
import hashlib
from io import BytesIO
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import threading
from types import SimpleNamespace
import unittest
from xml.etree import ElementTree

from familynito_router_check import verify
from huawei_b315 import H138Router, HuaweiB315, HuaweiError, RouterLoginError
from huawei_connector import HuaweiController, connector_server, read_router_credentials, stop_when_setup_closes


CHILD = "02:00:00:00:00:11"
OTHER = "02:00:00:00:00:12"
PROTECTED = "02:00:00:00:00:13"


class TestWlan:
    def __init__(self, *, positional=False, mode="2"):
        self.rows = [
            {"Index": "0", "WifiMacFilterStatus": mode, "WifiMacFilterMac0": OTHER, "WifiMacFilterMac1": ""},
            {"Index": "1", "WifiMacFilterStatus": "0", "WifiMacFilterMac0": "", "WifiMacFilterMac1": ""},
        ]
        if positional:
            for row in self.rows:
                del row["Index"]
        self.writes = []
        self.apply = True

    def multi_basic_settings(self):
        return {"Ssids": {"Ssid": [
            {**row, "WifiSsid": name} for row, name in zip(self.rows, ("Primary", "Guest"))
        ]}}

    def multi_macfilter_settings(self):
        return {"Ssids": {"Ssid": deepcopy(self.rows)}}

    def set_multi_macfilter_settings(self, entries):
        self.writes.append(deepcopy(entries))
        if self.apply:
            for position, entry in enumerate(entries):
                self.rows[int(entry.get("Index", position))].update(entry)

    def host_list(self):
        return {"Hosts": {"Host": [
            {"MacAddress": CHILD, "HostName": "جهاز الاختبار", "AssociatedSsid": "Primary"},
            {"MacAddress": PROTECTED, "HostName": "الكمبيوتر", "AssociatedSsid": "Primary"},
            {"MacAddress": "02:00:00:00:00:15", "HostName": "ضيف", "AssociatedSsid": "Guest"},
        ]}}


def device_adapter(wlan):
    backend = HuaweiB315("192.168.8.1", "fixture", "fixture", PROTECTED)
    backend.network = ipaddress.ip_interface("127.0.0.1/32")
    backend.wlan = lambda: wlan
    return backend


class HuaweiFilterTests(unittest.TestCase):
    def test_pause_resume_preserves_an_existing_block_and_other_ssids(self):
        for positional in (False, True):
            with self.subTest(positional=positional):
                router = TestWlan(positional=positional)
                backend = device_adapter(router)
                original = deepcopy(router.rows)
                self.assertFalse(backend.snapshot()[PROTECTED]["canControl"])
                self.assertNotIn("02:00:00:00:00:15", backend.snapshot())
                backend.set_paused(CHILD, True)
                self.assertTrue(backend.snapshot()[CHILD]["routerBlocked"])
                self.assertEqual(len(router.writes[-1]), 2 if positional else 1)
                self.assertTrue(backend.snapshot()[OTHER]["routerBlocked"])
                backend.set_paused(CHILD, False)
                self.assertFalse(backend.snapshot()[CHILD]["routerBlocked"])
                self.assertEqual(router.rows[1], original[1])
                self.assertEqual(router.rows[0]["WifiMacFilterMac0"], OTHER)

    def test_unsafe_modes_and_connector_are_rejected_without_write(self):
        for mode in ("0", "1"):
            router = TestWlan(mode=mode)
            backend = device_adapter(router)
            with self.assertRaises(HuaweiError):
                backend.set_paused(CHILD, True)
            with self.assertRaises(HuaweiError):
                backend.set_paused(PROTECTED, True)
            self.assertEqual(router.writes, [])

    def test_failed_readback_is_not_reported_as_success(self):
        router = TestWlan()
        router.apply = False
        backend = device_adapter(router)
        with self.assertRaises(HuaweiError):
            backend.set_paused(CHILD, True)
        self.assertFalse(backend.snapshot()[CHILD]["routerBlocked"])

    def test_empty_deny_list_can_be_enabled_and_restored(self):
        router = TestWlan(mode="0")
        router.rows[0]["WifiMacFilterMac0"] = ""
        backend = device_adapter(router)
        backend.set_paused(CHILD, True)
        self.assertEqual(router.rows[0]["WifiMacFilterStatus"], "2")
        backend.set_paused(CHILD, False)
        self.assertEqual(router.rows[0]["WifiMacFilterStatus"], "0")


class H138FilterTests(unittest.TestCase):
    def adapter(self, mode, blacklist):
        self.payload = {"enable": "0" if mode == "0" else "1", "wifimacfilterstatus": mode,
                        "Ssids": {"Ssid": [{"Index": "0", "wifimacblacklist": blacklist, "wifimacwhitelist": ""},
                                           {"Index": "1", "wifimacblacklist": "", "wifimacwhitelist": ""}]}}
        self.writes = []
        hosts = [
            {"MACAddress": CHILD, "ActualName": "هاتف", "InterfaceType": "Wireless", "Active": True},
            {"MACAddress": PROTECTED, "InterfaceType": "Wireless", "WlanActive": True},
            {"MACAddress": "02:00:00:00:00:15", "InterfaceType": "Ethernet", "Active": True},
        ]
        wlan = SimpleNamespace(multi_macfilter_settings_ex=lambda: deepcopy(self.payload),
                               wifi_feature_switch=lambda: {"wifimaxmacfilternum": "8"},
                               set_multi_macfilter_settings=self.save)
        backend = H138Router("192.168.1.1", "fixture", "fixture", PROTECTED)
        backend.client = SimpleNamespace(wlan=wlan, system=SimpleNamespace(hostinfo=lambda: deepcopy(hosts)))
        return backend

    def test_expired_router_session_logs_in_again_and_retries_once(self):
        backend = H138Router("192.168.1.1", "fixture", "fixture", PROTECTED)
        fresh = [{"MACAddress": CHILD, "InterfaceType": "Wireless", "Active": True}]
        logins = []

        def expired():
            raise RuntimeError("125003 login required")

        backend.client = SimpleNamespace(wlan=None, system=SimpleNamespace(hostinfo=expired))

        def login():
            if backend.client is None:
                logins.append(1)
                backend.client = SimpleNamespace(wlan=None, system=SimpleNamespace(hostinfo=lambda: deepcopy(fresh)))
            return backend.client.wlan

        backend.wlan = login
        self.assertEqual(list(backend.wifi_hosts()), [CHILD])
        self.assertEqual(logins, [1])
        backend.client = SimpleNamespace(wlan=None, system=SimpleNamespace(hostinfo=expired))
        backend.wlan = lambda: (setattr(backend, "client", backend.client or SimpleNamespace(wlan=None, system=SimpleNamespace(hostinfo=expired))), None)[1]
        with self.assertRaises(HuaweiError):
            backend.host_rows()

    def save(self, rows):
        self.writes.append(deepcopy(rows))
        item, = rows
        assert item["Index"] == "0"
        self.payload["enable"] = "1"
        self.payload["wifimacfilterstatus"] = item["WifiMacFilterStatus"]
        self.payload["Ssids"]["Ssid"][0]["wifimacblacklist"] = {
            key: value for key, value in item.items() if key not in {"Index", "WifiMacFilterStatus"} and value
        }

    def test_pause_resume_preserves_existing_sparse_entries(self):
        original = {"WifiMacFilterMac3": OTHER, "wifihostname3": "Other"}
        backend = self.adapter("2", original)
        self.assertFalse(backend.snapshot()[PROTECTED]["canControl"])
        self.assertNotIn("02:00:00:00:00:15", backend.snapshot())
        backend.set_paused(CHILD, True)
        self.assertTrue(backend.snapshot()[CHILD]["routerBlocked"])
        self.assertEqual(self.writes[-1][0]["WifiMacFilterMac0"], CHILD.upper())
        backend.set_paused(CHILD, False)
        self.assertFalse(backend.snapshot()[CHILD]["routerBlocked"])
        self.assertEqual(self.payload["Ssids"]["Ssid"][0]["wifimacblacklist"], original)

    def test_empty_filter_enables_and_returns_to_empty_deny_mode(self):
        backend = self.adapter("0", "")
        backend.set_paused(CHILD, True)
        backend.set_paused(CHILD, False)
        self.assertEqual(self.payload["enable"], "1")
        self.assertEqual(self.payload["Ssids"]["Ssid"][0]["wifimacblacklist"], {})

    def test_whitelist_and_protected_computer_do_not_write(self):
        backend = self.adapter("1", "")
        for mac in (CHILD, PROTECTED):
            with self.assertRaises(HuaweiError):
                backend.set_paused(mac, True)
        self.assertEqual(self.writes, [])


class HuaweiSessionTests(unittest.TestCase):
    def test_familynito_verifies_credentials_reads_inventory_and_closes_the_session(self):
        try:
            import huawei_lte_api  # noqa: F401
        except ImportError:
            self.skipTest("The bundled Huawei client is needed for the protocol fixture.")
        state = {"model": "B315s-936", "login": [], "auth": False, "logout": 0}
        fixture_pass = "router-fixture-only"

        class Fixture(BaseHTTPRequestHandler):
            def log_message(self, *args):
                return

            def reply(self, body, content_type="application/xml"):
                data = body.encode()
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                if self.path == "/":
                    self.reply('<html><head><meta name="csrf_token" content="fixture-token"></head></html>')
                elif self.path == "/api/device/basic_information":
                    self.reply(f'<response><devicename>{state["model"]}</devicename></response>')
                elif self.path == "/api/user/state-login":
                    self.reply("<response><State>-1</State><password_type>0</password_type></response>")
                elif self.path == "/api/wlan/multi-macfilter-settings" and state["auth"]:
                    self.reply("<response><Ssids><Ssid><WifiMacFilterStatus>0</WifiMacFilterStatus>"
                               "<WifiMacFilterMac0></WifiMacFilterMac0></Ssid></Ssids></response>")
                elif self.path == "/api/wlan/host-list" and state["auth"]:
                    self.reply(f"<response><Hosts><Host><MacAddress>{CHILD}</MacAddress>"
                               "<HostName>Fixture</HostName></Host></Hosts></response>")
                elif self.path == "/api/wlan/multi-macfilter-settings-ex" and state["auth"]:
                    self.reply("<response><enable>0</enable><wifimacfilterstatus>0</wifimacfilterstatus>"
                               "<Ssids><Ssid><Index>0</Index><wifimacblacklist></wifimacblacklist></Ssid></Ssids></response>")
                elif self.path == "/api/wlan/wifi-feature-switch" and state["auth"]:
                    self.reply("<response><wifimaxmacfilternum>10</wifimaxmacfilternum></response>")
                elif self.path == "/api/system/HostInfo" and state["auth"]:
                    self.reply(json.dumps([{"MACAddress": CHILD, "Active": True, "InterfaceType": "Wireless"}]),
                               "application/json")
                else:
                    self.send_error(404)

            def do_POST(self):
                if self.path == "/api/user/login":
                    body = ElementTree.fromstring(self.rfile.read(int(self.headers["Content-Length"])))
                    username = body.findtext("Username")
                    password = base64.b64decode(body.findtext("Password")).decode()
                    state["login"].append(username)
                    state["auth"] = (username, password) == ("test-admin", fixture_pass)
                    self.reply("<response>OK</response>" if state["auth"] else "<error><code>108002</code></error>")
                elif self.path == "/api/user/logout":
                    state["auth"] = False
                    state["logout"] += 1
                    self.reply("<response>OK</response>")
                else:
                    self.send_error(404)

        with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()

            def local_fixture(router_type):
                def build(*args, **kwargs):
                    kwargs["local_address"] = "127.0.0.1"
                    router = router_type(*args, **kwargs)
                    router.host = f"127.0.0.1:{server.server_address[1]}"
                    return router
                return build

            adapters = {"B315s-936": local_fixture(HuaweiB315), "H138-380": local_fixture(H138Router)}
            fields = {"address": "192.168.8.1", "localAddress": "192.168.8.2", "model": "B315s-936",
                      "username": "test-admin", "password": fixture_pass}
            try:
                result = verify(fields, adapters)
                self.assertEqual({k: v for k, v in result.items() if k != "steps"}, {"ok": True, "model": "B315s-936", "deviceCount": 1})
                self.assertIn("login:ok", result["steps"])
                self.assertNotIn(fixture_pass, " ".join(result["steps"]))
                self.assertEqual(state["logout"], 1)
                failed = verify({**fields, "password": "incorrect"}, adapters)
                self.assertEqual({k: v for k, v in failed.items() if k != "steps"}, {"ok": False, "code": "loginFailed"})
                state["model"] = "H138-380"
                self.assertEqual({k: v for k, v in verify(fields, adapters).items() if k != "steps"}, {"ok": False, "code": "identityMismatch"})
                self.assertEqual(state["login"], ["test-admin", "test-admin"])
                self.assertEqual({k: v for k, v in verify({**fields, "model": "H138-380"}, adapters).items() if k != "steps"},
                                 {"ok": True, "model": "H138-380", "deviceCount": 1})
                self.assertEqual(state["logout"], 2)
            finally:
                server.shutdown()
                thread.join()

    def test_setup_credentials_travel_over_stdin_and_leave_the_pipe_open(self):
        credentials = {"username": "admin", "password": '  كلمة "مرور" :  '}
        payload = base64.b64encode(json.dumps(credentials, ensure_ascii=False).encode("utf-8"))
        stream = BytesIO(payload + b"\r\n" + b"later")
        self.assertEqual(read_router_credentials(stream), (credentials["username"], credentials["password"]))
        self.assertEqual(stream.read(), b"later")

    def test_invalid_setup_pipe_input_does_not_echo_credentials(self):
        invalid = base64.b64encode(b'{"username":"admin","password":false}')
        for line in (b"secret invalid data\n", invalid + b"\n", b"A" * 4096 + b"\n"):
            with self.subTest(length=len(line)):
                with self.assertRaisesRegex(ValueError, "^Invalid credential input$"):
                    read_router_credentials(BytesIO(line))

    def test_closing_setup_pipe_requests_connector_shutdown(self):
        calls = []
        stop_when_setup_closes(BytesIO(), SimpleNamespace(shutdown=lambda: calls.append("stopped")))
        self.assertEqual(calls, ["stopped"])

    def test_login_error_exposes_router_code_without_transport_details(self):
        failure = OSError("private request content")
        failure.code = 108006
        error = RouterLoginError("H138-380", failure)
        self.assertIn("108006", str(error))
        self.assertIn("كلمة المرور", str(error))
        self.assertNotIn(str(failure), str(error))

    def test_h138_reads_raw_host_list_with_bundled_client(self):
        try:
            from huawei_lte_api.Client import Client
        except ImportError:
            self.skipTest("The bundled Huawei client is needed for the protocol fixture.")

        pages = {
            "/": ("text/html", '<meta name="csrf_token" content="fixture-token">'),
            "/api/system/HostInfo": ("application/json", json.dumps([
                {"MACAddress": CHILD, "ActualName": "HONOR", "IpAddress": "192.168.1.152",
                 "Active": True, "InterfaceType": "Wireless"},
                {"MACAddress": OTHER, "Active": False, "InterfaceType": "Wireless"},
            ])),
        }

        class HostFixture(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                mime, body = pages[self.path]
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.end_headers()
                self.wfile.write(body.encode())

        with ThreadingHTTPServer(("127.0.0.1", 0), HostFixture) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            try:
                backend = H138Router("127.0.0.1", "fixture", "fixture", PROTECTED)
                with backend.connection_type()(f"http://127.0.0.1:{server.server_port}/", timeout=3) as conn:
                    backend.client = Client(conn)
                    self.assertEqual(backend.wifi_hosts(), {
                        CHILD: {"hostname": "HONOR", "addresses": ["192.168.1.152"]},
                    })
            finally:
                server.shutdown()
                thread.join()

    def test_pinned_huawei_client_reads_legacy_xml_and_writes_selected_slot(self):
        try:
            import huawei_lte_api  # noqa: F401
        except ImportError:
            self.skipTest("The bundled Huawei client is needed for the protocol fixture.")
        login_requests = []
        filter_posts = []
        current = {"WifiMacFilterStatus": "2", "WifiMacFilterMac0": OTHER, "WifiMacFilterMac1": ""}

        class Fixture(BaseHTTPRequestHandler):
            def log_message(self, *args):
                return

            def reply(self, body, mime="application/xml"):
                payload = body.encode()
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def do_GET(self):
                if self.path == "/":
                    self.reply('<html><head><meta name="csrf_token" content="fixture-token"></head></html>', "text/html")
                elif self.path == "/api/device/basic_information":
                    self.reply("<response><devicename>B315s-936</devicename></response>")
                elif self.path == "/api/user/state-login":
                    self.reply("<response><State>-1</State><password_type>0</password_type></response>")
                elif self.path == "/api/wlan/multi-macfilter-settings":
                    fields = "".join(f"<{key}>{value}</{key}>" for key, value in current.items())
                    self.reply(f"<response><Ssids><Ssid>{fields}</Ssid></Ssids></response>")
                elif self.path == "/api/wlan/host-list":
                    self.reply(
                        f"<response><Hosts><Host><MacAddress>{CHILD}</MacAddress>"
                        "<HostName>Child</HostName><AssociatedSsid>Primary</AssociatedSsid></Host></Hosts></response>"
                    )
                else:
                    self.send_error(404)

            def do_POST(self):
                body = ElementTree.fromstring(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path == "/api/user/login":
                    login_requests.append(body.findtext("Username"))
                elif self.path == "/api/wlan/multi-macfilter-settings":
                    entries = {child.tag: child.text or "" for child in body.find("Ssids/Ssid")}
                    current.update(entries)
                    filter_posts.append(entries)
                else:
                    self.send_error(404)
                    return
                self.reply("<response>OK</response>")

        with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            backend = HuaweiB315("127.0.0.1", "fixture", "fixture", PROTECTED)
            backend.host = f"127.0.0.1:{server.server_address[1]}"
            try:
                self.assertIn(CHILD, backend.snapshot())
                backend.set_paused(CHILD, True)
                backend.set_paused(CHILD, False)
                self.assertEqual(login_requests, ["fixture"])
                self.assertEqual(len(filter_posts), 2)
                self.assertNotIn("Index", filter_posts[0])
                self.assertEqual(filter_posts[0]["WifiMacFilterMac0"], OTHER)
                self.assertEqual(filter_posts[0]["WifiMacFilterMac1"], CHILD.upper())
                self.assertFalse(filter_posts[1]["WifiMacFilterMac1"])
            finally:
                if backend.session:
                    backend.session.close()
                server.shutdown()
                thread.join()


class PublicPhoneTests(unittest.TestCase):
    def test_local_admin_launch_is_single_use_and_does_not_authorize_phone(self):
        controller = HuaweiController(device_adapter(TestWlan()), None, False)
        with connector_server(controller, 0, "127.0.0.1", "http", "", admin_launch=True) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            connection = HTTPConnection(*server.server_address, timeout=4)
            launch_path = f"/open-admin?key={server.launch_key}"

            def request(path, cookie=None, host="127.0.0.1"):
                headers = {"Host": host}
                if cookie:
                    headers["Cookie"] = cookie
                connection.request("GET", path, headers=headers)
                reply = connection.getresponse()
                reply.read()
                return reply

            try:
                self.assertEqual(request("/api/state").status, 401)
                self.assertEqual(request(launch_path, host="unrelated.local").status, 403)
                self.assertEqual(request("/open-admin?key=invalid").status, 403)
                launch = request(launch_path)
                self.assertEqual(launch.status, 303)
                self.assertEqual(launch.getheader("Location"), "/")
                header = launch.getheader("Set-Cookie")
                self.assertIn("HttpOnly", header)
                self.assertIn("SameSite=Strict", header)
                cookie = header.split(";", 1)[0]
                self.assertEqual(request(launch_path).status, 403)
                self.assertEqual(request("/api/state", cookie).status, 200)
                self.assertEqual(request("/phone/api/state", cookie).status, 401)
                self.assertEqual(request(launch_path, cookie).status, 303)
            finally:
                connection.close()
                server.shutdown()
                worker.join()

    def test_phone_is_scoped_and_verifies_huawei_actions(self):
        router = TestWlan()
        controller = HuaweiController(device_adapter(router), None, False)
        controller.refresh(controller.policies)
        password = "phone-secret"
        controller.phone_digest = hashlib.sha256(password.encode()).hexdigest()
        host = "parents.example.com"
        with connector_server(controller, 0, host, "https", "", phone_only=True) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            connection = HTTPConnection(*server.server_address, timeout=4)
            auth = base64.b64encode(f"phone:{password}".encode()).decode()

            def request(method, path, data=None, origin=f"https://{host}", authority=host, authorized=True):
                headers = {"Host": authority}
                if authorized:
                    headers["Authorization"] = f"Basic {auth}"
                if data is not None:
                    headers.update({"Content-Type": "application/json", "Origin": origin, "X-Home-Internet": "1"})
                connection.request(method, path, json.dumps(data) if data is not None else None, headers)
                reply = connection.getresponse()
                return reply.status, reply.read()

            try:
                self.assertEqual(request("GET", "/")[0], 403)
                self.assertEqual(request("GET", "/phone/api/state", authorized=False)[0], 401)
                self.assertEqual(request("GET", "/phone/api/state", authority="someone.example.com")[0], 403)
                self.assertEqual(request("GET", "/phone/app.js")[0], 200)
                self.assertEqual(request("POST", "/phone/api/phone-access", {"grant": True})[0], 403)
                endpoint = f"/phone/api/devices/{CHILD}"
                self.assertEqual(request("POST", endpoint, {"paused": True}, origin="https://elsewhere.example")[0], 403)
                status, body = request("POST", endpoint, {"paused": True})
                self.assertEqual(status, 200)
                devices = {d["mac"]: d for d in json.loads(body)["devices"]}
                self.assertTrue(devices[CHILD]["paused"])
                self.assertEqual(devices[CHILD]["name"], "جهاز الاختبار")
                self.assertTrue(devices[OTHER]["paused"])
                status, body = request("POST", endpoint, {"paused": False})
                self.assertEqual(status, 200)
                devices = {d["mac"]: d for d in json.loads(body)["devices"]}
                self.assertFalse(devices[CHILD]["paused"])
                self.assertTrue(devices[OTHER]["paused"])
            finally:
                connection.close()
                server.shutdown()
                worker.join()


if __name__ == "__main__":
    unittest.main()
