import base64
from datetime import datetime
import hashlib
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import ipaddress
import json
from pathlib import Path
import tempfile
import threading
import unittest

from control import Controller, Demo, PhoneHandler, blocked, nft_script, validate_policy


class ScheduleTests(unittest.TestCase):
    def test_week_wrap_and_exclusive_end(self):
        policy = validate_policy({
            "name": "جوال المدرسة", "paused": False,
            "periods": [{"days": [6], "start": "22:00", "end": "07:00"}],
        })
        for instant, expected in (
            ("2026-11-29T21:59", False), ("2026-11-29T22:00", True),
            ("2026-11-30T06:59", True), ("2026-11-30T07:00", False),
            ("2026-11-30T22:00", False),
        ):
            self.assertEqual(blocked(policy, datetime.fromisoformat(instant)), expected)

    def test_daytime_and_manual_pause(self):
        policy = validate_policy({
            "name": "", "paused": False,
            "periods": [{"days": [0], "start": "15:00", "end": "16:00"}],
        })
        self.assertTrue(blocked(policy, datetime(2026, 11, 30, 15)))
        self.assertFalse(blocked(policy, datetime(2026, 11, 30, 16)))
        self.assertTrue(blocked({**policy, "paused": True}, datetime(2026, 11, 30, 16)))

    def test_rejects_equal_times(self):
        with self.assertRaises(ValueError):
            validate_policy({
                "name": "", "paused": False,
                "periods": [{"days": [4], "start": "15:00", "end": "15:00"}],
            })

    def test_temporary_access_expires_and_manual_pause_wins(self):
        now = datetime(2026, 11, 30, 15)
        expiry = int(now.timestamp()) + 60
        policy = validate_policy({
            "name": "", "paused": False, "allowedUntil": expiry,
            "periods": [{"days": [0], "start": "14:00", "end": "16:00"}],
        })
        self.assertFalse(blocked(policy, now))
        self.assertTrue(blocked({**policy, "paused": True}, now))
        self.assertTrue(blocked(policy, datetime(2026, 11, 30, 15, 1)))


class RouterTests(unittest.TestCase):
    def test_partial_updates_and_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "devices.json"
            mac = "02:00:00:00:00:11"
            original = Controller(Demo(), path, False)
            original.refresh(original.policies)
            original.update(mac, {"name": "جوال"})
            original.update(mac, {"paused": True})
            restored = Controller(Demo(), path, False)
            restored.refresh(restored.policies)
            self.assertEqual(restored.policies[mac]["name"], "جوال")
            self.assertTrue(restored.policies[mac]["paused"])

    def test_full_pause_guards_all_routes_to_and_from_lan_for_ipv4_and_ipv6(self):
        script = nft_script("br-lan", ["02:00:00:00:00:11"], [
            ipaddress.ip_address("192.168.1.21"), ipaddress.ip_address("2001:db8::21"),
        ])
        self.assertIn('hook forward priority -10; policy accept;', script)
        self.assertIn('iifname "br-lan" oifname != "br-lan" ether saddr { 02:00:00:00:00:11 } counter drop', script)
        self.assertIn('iifname != "br-lan" oifname "br-lan" ip daddr { 192.168.1.21 } counter drop', script)
        self.assertIn('iifname != "br-lan" oifname "br-lan" ip6 daddr { 2001:db8::21 } counter drop', script)
        self.assertEqual(script.count("counter drop"), 3)
        self.assertNotIn("drop", nft_script("br-lan", [], []))


class PhoneTests(unittest.TestCase):
    def test_save_resume_and_reject_cross_origin(self):
        backend = Demo()
        controller = Controller(backend, None, True)
        controller.refresh(controller.policies)
        with ThreadingHTTPServer(("127.0.0.1", 0), PhoneHandler) as server:
            host, port = server.server_address
            server.authority = f"{host}:{port}"
            server.scheme = "http"
            server.controller = controller
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            connection = HTTPConnection(host, port, timeout=4)
            try:
                connection.request("GET", "/")
                response = connection.getresponse()
                self.assertEqual(response.status, 200)
                self.assertIn(b'lang="ar" dir="rtl"', response.read())
                connection.request("GET", "/api/state")
                state = json.loads(connection.getresponse().read())
                self.assertEqual(len(state["devices"]), 3)

                def update(data, origin):
                    connection.request("POST", "/api/devices/02:00:00:00:00:13", json.dumps(data), {
                        "Content-Type": "application/json", "X-Home-Internet": "1", "Origin": origin,
                    })
                    result = connection.getresponse()
                    return result.status, json.loads(result.read())

                origin = f"http://{server.authority}"
                self.assertEqual(update({"paused": True}, "http://other.local")[0], 403)
                self.assertEqual(update({"periods": [{"days": []}]}, origin)[0], 400)
                period = {"days": [6], "start": "22:00", "end": "07:00"}
                code, result = update({"name": "جوال", "paused": True, "periods": [period]}, origin)
                self.assertEqual(code, 200)
                self.assertTrue(result["devices"][-1]["blocked"])
                code, result = update({"paused": False}, origin)
                self.assertEqual(code, 200)
                self.assertEqual(result["devices"][-1]["name"], "جوال")
                self.assertFalse(result["devices"][-1]["paused"])
                self.assertEqual(result["devices"][-1]["periods"], [period])

                def login(user, password):
                    token = base64.b64encode(f"{user}:{password}".encode()).decode()
                    return {"Authorization": f"Basic {token}"}

                def call(method, path, headers, body=None):
                    if body is not None:
                        headers = {
                            **headers, "Content-Type": "application/json",
                            "X-Home-Internet": "1", "Origin": origin,
                        }
                        body = json.dumps(body)
                    connection.request(method, path, body, headers)
                    answer = connection.getresponse()
                    return answer.status, answer.read()

                controller.demo = False
                server.key_digest = hashlib.sha256(b"test-admin").hexdigest()
                server.owner_phone_url = f"https://{server.authority}/"
                admin = login("admin", "test-admin")
                self.assertEqual(call("GET", "/phone/", {})[0], 401)
                code, raw = call("GET", "/api/state", admin)
                self.assertEqual(code, 200)
                self.assertEqual(json.loads(raw)["ownerPhoneUrl"], server.owner_phone_url)
                code, raw = call("POST", "/api/phone-access", admin, {"grant": True})
                self.assertEqual(code, 200)
                phone = login("phone", json.loads(raw)["password"])
                self.assertEqual(call("GET", "/phone/", phone)[0], 200)
                code, raw = call("GET", "/phone/api/state", phone)
                self.assertEqual(code, 200)
                self.assertNotIn("ownerPhoneUrl", json.loads(raw))
                self.assertEqual(call("GET", "/api/state", phone)[0], 401)
                self.assertEqual(call("GET", "/phone/api/state", admin)[0], 401)
                self.assertEqual(call("POST", "/api/familynito/content", phone, {"policies": []})[0], 401)
                self.assertEqual(call("POST", "/phone/api/familynito/content", phone, {"policies": []})[0], 403)
                self.assertEqual(call("POST", "/api/familynito/content", admin, {"policies": []})[0], 409)
                self.assertEqual(call("POST", "/phone/api/phone-access", phone, {"grant": False})[0], 403)
                device_path = "/phone/api/devices/02:00:00:00:00:13"
                self.assertEqual(call("POST", device_path, phone, {"name": "x"})[0], 403)
                self.assertEqual(call("POST", device_path, phone, {"paused": True})[0], 200)
                code, raw = call("POST", device_path, phone, {"allowHour": True})
                self.assertEqual(code, 200)
                allowed = json.loads(raw)["devices"][-1]
                self.assertFalse(allowed["blocked"])
                self.assertGreater(allowed["allowedUntil"], 0)
                self.assertEqual(call("POST", "/api/phone-access", admin, {"grant": False})[0], 200)
                self.assertEqual(call("GET", "/phone/api/state", phone)[0], 401)
            finally:
                connection.close()
                server.shutdown()
                worker.join()


if __name__ == "__main__":
    unittest.main()
