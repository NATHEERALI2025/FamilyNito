import base64
from email.message import Message
from io import BytesIO, StringIO
import ipaddress
import json
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from familynito_huawei_service import ManagedH138Router, MAX_INPUT, WorkerHandler, host_identification, read_config, serve
from huawei_b315 import HuaweiError, RouterIdentityError, RouterLoginError
from huawei_connector import HuaweiController


PROTECTED = "02:00:00:00:00:10"
CHILD = "02:00:00:00:00:11"
TOKEN = "fixture-token-" + "0" * 32


def config(directory, **changes):
    return {
        "address": "192.168.8.1", "model": "H138-380", "localAddress": "192.168.8.2",
        "protectedMac": PROTECTED, "username": "fixture-admin", "password": "fixture-password",
        "token": TOKEN, "stateDirectory": str(directory), **changes,
    }


def pipe(settings):
    return BytesIO(json.dumps(settings).encode("utf-8") + b"\n")


class FakeRouter:
    model = "H138-380"
    manual_only = True
    host = "192.168.8.1"
    network = ipaddress.ip_interface("127.0.0.1/32")

    def __init__(self):
        self.connection = Mock()
        self.session = Mock()
        self.paused = False

    def snapshot(self):
        return {CHILD: {"hostname": "Fixture", "routerBlocked": self.paused, "canControl": True}}

    def set_paused(self, mac, paused):
        if mac == PROTECTED:
            raise HuaweiError("protected-device details")
        self.paused = paused


class WorkerTests(unittest.TestCase):
    def test_host_inventory_accepts_named_ipv4_variants_without_using_ipv6_or_invalid_values(self):
        self.assertEqual(host_identification({"IpAddress": "192.168.1.12"})["addresses"], ["192.168.1.12"])
        self.assertEqual(host_identification({"IPAddress": "192.168.1.13", "IPv4Address": "192.168.1.13"})["addresses"],
                         ["192.168.1.13"])
        self.assertEqual(host_identification({"IPv4": {"address": "192.168.1.14"},
                                              "IPv4Addresses": ["::1", "127.0.0.1", "0.0.0.0", "not-an-address"]})["addresses"],
                         ["192.168.1.14"])

    def test_h138_inventory_lists_other_active_clients_without_enabling_control(self):
        wired = "02:00:00:00:00:12"
        alternate = "02:00:00:00:00:13"
        blocked = "02:00:00:00:00:14"
        offline = "02:00:00:00:00:15"
        router = ManagedH138Router("192.168.1.1", "fixture", "fixture", PROTECTED)
        router.filters = Mock(return_value=({}, "2", {blocked: (0, "Previously blocked")}, [1]))
        router.host_rows = Mock(return_value=[
            {"MACAddress": CHILD, "ActualName": "Wi-Fi", "InterfaceType": "Wireless", "Active": True, "DeviceType": "Tablet"},
            {"MACAddress": PROTECTED, "InterfaceType": "Wireless", "WlanActive": True},
            {"MACAddress": wired, "ActualName": "Wired", "InterfaceType": "LAN", "Active": True},
            {"MacAddress": alternate, "HostName": "Other Wi-Fi", "InterfaceType": "Wi-Fi", "Active": "1"},
            {"MACAddress": offline, "InterfaceType": "LAN", "Active": "0", "DeviceType": "3", "DeviceCategory": "Printer"},
            {"MACAddress": "02:00:00:00:00:16", "InterfaceType": "LAN", "WlanActive": False},
            {"MACAddress": "ff:ff:ff:ff:ff:ff", "InterfaceType": "LAN", "Active": True},
        ])
        controller = HuaweiController(router, None, False)
        controller.inventory_captured_at = 0
        controller.refresh({})
        router.host_rows.assert_called_once()
        devices = {row["mac"]: row for row in controller.state()["devices"]}
        self.assertEqual(set(devices), {CHILD, PROTECTED, wired, alternate, blocked, offline})
        self.assertEqual(devices[CHILD]["presence"], "connected")
        self.assertEqual(devices[CHILD]["typeHint"], "Tablet")
        self.assertEqual(devices[offline]["presence"], "offline")
        self.assertEqual(devices[offline]["typeHint"], "Printer")
        self.assertFalse(devices[offline]["listed"])
        self.assertNotIn("presence", devices[blocked])
        self.assertGreater(controller.inventory_captured_at, 0)
        self.assertEqual(controller.state()["inventoryCapturedAt"], controller.inventory_captured_at)
        self.assertTrue(devices[CHILD]["canControl"])
        self.assertFalse(devices[PROTECTED]["canControl"])
        self.assertTrue(devices[blocked]["blocked"])
        self.assertEqual(set(router.wifi_hosts()), {CHILD, PROTECTED})
        with patch.object(router, "set_paused") as change:
            for mac in (wired, alternate, offline):
                self.assertEqual(devices[mac]["listed"], mac != offline)
                self.assertIsNone(devices[mac]["blocked"])
                self.assertFalse(devices[mac]["canControl"])
                for paused in (True, False):
                    with self.assertRaises(PermissionError):
                        controller.update(mac, {"paused": paused})
            change.assert_not_called()

    def test_startup_input_is_strict_utf8_single_bounded_line(self):
        address = Path.cwd()
        valid = config(address, protectedMac="02-00-00-00-00-10")
        self.assertEqual(read_config(pipe(valid))["protectedMac"], PROTECTED)
        failures = [
            BytesIO(b"[\xff]\n"), BytesIO(b"{" + b" " * MAX_INPUT + b"}\n"),
            BytesIO(json.dumps(valid).encode()), pipe({**valid, "address": "8.8.8.8"}),
            pipe({**valid, "localAddress": valid["address"]}), pipe({**valid, "protectedMac": "01:00:00:00:00:01"}),
            pipe({**valid, "token": "unsafe-short-token"}), pipe({**valid, "stateDirectory": "relative"}),
        ]
        for data in failures:
            output = StringIO()
            adapters = {valid["model"]: Mock()}
            self.assertEqual(serve(data, output, adapters), 1)
            self.assertEqual(json.loads(output.getvalue()), {"ok": False, "code": "invalidInput"})
            adapters[valid["model"]].assert_not_called()

    def test_startup_reports_only_safe_codes_and_closes_vendor_handles(self):
        errors = [
            (RouterIdentityError("secret detail"), "identityMismatch"),
            (RouterLoginError("H138-380", SimpleNamespace(code=108002)), "loginFailed"),
            (HuaweiError("secret detail"), "unavailable"),
        ]
        for failure, expected in errors:
            router = FakeRouter()
            router.snapshot = Mock(side_effect=failure)
            output = StringIO()
            self.assertEqual(serve(pipe(config(Path.cwd())), output, {"H138-380": Mock(return_value=router)}), 1)
            self.assertEqual(output.getvalue().count("\n"), 1)
            self.assertEqual(json.loads(output.getvalue()), {"ok": False, "code": expected})
            router.connection.close.assert_called_once()
            router.session.close.assert_called_once()

    def test_confirmed_worker_uses_bound_address_and_stops_on_pipe_eof(self):
        router = FakeRouter()
        backend = Mock(return_value=router)
        output = StringIO()
        server = Mock()
        server.server_address = ("127.0.0.1", 56234)
        server.__enter__ = Mock(return_value=server)
        server.__exit__ = Mock()
        with tempfile.TemporaryDirectory() as directory, patch(
                "familynito_huawei_service.open_server", return_value=server) as start:
            self.assertEqual(serve(pipe(config(directory)), output, {"H138-380": backend}), 0)
            backend.assert_called_once_with("192.168.8.1", "fixture-admin", "fixture-password", PROTECTED,
                                            local_address="192.168.8.2")
            controller, token = start.call_args.args
            self.assertEqual(controller.path, Path(directory) / "devices.json")
            self.assertEqual(token, TOKEN)
            self.assertTrue(controller.ready)
            self.assertEqual(controller.state()["devices"][0]["mac"], CHILD)
        self.assertEqual(output.getvalue().count("\n"), 1)
        self.assertEqual(json.loads(output.getvalue()), {"ok": True, "model": "H138-380", "port": 56234})
        server.shutdown.assert_called_once()
        router.connection.close.assert_called_once()
        router.session.close.assert_called_once()

    def test_handler_accepts_only_admin_state_and_origin_checked_boolean_pause(self):
        from hashlib import sha256

        router = FakeRouter()
        controller = HuaweiController(router, None, False)
        controller.devices, controller.ready = router.snapshot(), True
        server = SimpleNamespace(authority="127.0.0.1:56234", controller=controller,
                                 key_digest=sha256(TOKEN.encode("ascii")).hexdigest())
        admin = "Basic " + base64.b64encode(f"admin:{TOKEN}".encode()).decode()

        def request(method, url, payload=None, *, auth=admin, origin="http://127.0.0.1:56234", host=None):
            handler = object.__new__(WorkerHandler)
            handler.path, handler.server = url, server
            handler.client_address = ("127.0.0.1", 50121)
            handler.headers = Message()
            handler.headers["Host"] = host or server.authority
            handler.headers["Origin"] = origin
            handler.headers["Authorization"] = auth
            handler.headers["X-Home-Internet"] = "1"
            handler.headers["Content-Type"] = "application/json"
            body = json.dumps(payload).encode()
            handler.rfile = BytesIO(body)
            handler.headers["Content-Length"] = str(len(body))
            handler.respond, handler.json = Mock(), Mock()
            getattr(handler, "do_" + method)()
            response = handler.json if handler.json.called else handler.respond
            return response.call_args.args

        action = f"/api/devices/{CHILD}"
        self.assertEqual(request("GET", "/")[0], 404)
        self.assertEqual(request("GET", "/phone/api/state")[0], 404)
        self.assertEqual(request("POST", "/api/phone-access", {"grant": True})[0], 404)
        self.assertEqual(request("GET", "/api/state", auth="")[0], 401)
        self.assertEqual(request("GET", "/api/state", host="other.invalid")[0], 403)
        self.assertEqual(request("POST", action, {"paused": True}, origin="http://other.invalid")[0], 403)
        self.assertEqual(request("POST", action, {"name": "alias"})[0], 400)
        self.assertEqual(request("POST", action, {"paused": 1})[0], 400)
        self.assertFalse(router.paused)
        status, state = request("POST", action, {"paused": True})
        self.assertEqual(status, 200)
        self.assertTrue(state["devices"][0]["blocked"])
        self.assertTrue(state["manualOnly"])
        self.assertEqual(request("GET", "/api/state")[0], 200)


if __name__ == "__main__":
    unittest.main()
