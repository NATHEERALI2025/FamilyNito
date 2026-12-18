"""Private loopback worker for FamilyNito and a supported Huawei router."""

from contextlib import suppress
import hashlib
from http.server import ThreadingHTTPServer
import ipaddress
import json
import logging
from pathlib import Path
import re
import sys
import threading
import time

from control import MAC, PhoneHandler
from familynito_router_check import ADAPTERS, valid_address, valid_text
from huawei_b315 import H138Router, RouterIdentityError, RouterLoginError, normalize_mac
from huawei_connector import HuaweiController
from familynito_wifi import WifiSettings
from familynito_dhcp_dns import DhcpDns


FIELDS = {"address", "model", "localAddress", "protectedMac", "username", "password", "token", "stateDirectory"}
MAX_INPUT = 8192
MAX_ACTION = 256
MAX_WIFI_ACTION = 512
MAX_DEVICES = 4096
AUTH_TOKEN = re.compile(r"[A-Za-z0-9_-]{32,128}")
DEVICE_ROUTE = re.compile(r"/api/devices/(" + MAC.pattern + r")")


def host_presence(row):
    active = str(row.get("Active")).strip().lower()
    wifi = str(row.get("WlanActive")).strip().lower()
    wireless = str(row.get("InterfaceType", "")).strip().lower()
    if active in {"true", "1"} or wifi in {"true", "1"}:
        return "connected"
    if active in {"false", "0"} or (wireless in {"wireless", "wlan", "wi-fi", "wifi"} and wifi in {"false", "0"}):
        return "offline"
    return None


def host_type_hint(row):
    for field in ("DeviceType", "DeviceCategory", "TerminalType"):
        value = row.get(field)
        if isinstance(value, str) and value.strip() and not value.strip().isdigit():
            return value.strip()[:80]
    return None


def host_identification(row):
    def hints(fields):
        return [row[field].strip()[:80] for field in fields
                if isinstance(row.get(field), str) and row[field].strip()]

    address_fields = {"ipaddress", "ipv4", "ipv4address", "ipv4addresses", "ipaddresses", "hostipaddress"}
    addresses = []
    for key, value in row.items():
        if key.lower() not in address_fields:
            continue
        entries = value[:8] if isinstance(value, list) else [value]
        for address in entries:
            if isinstance(address, dict):
                address = next((item for field, item in address.items() if field.lower() in {"address", "ipaddress", "ipv4address"}), None)
            if not isinstance(address, str):
                continue
            try:
                ip = ipaddress.IPv4Address(address.strip())
            except ipaddress.AddressValueError:
                continue
            if ip.is_unspecified or ip.is_multicast or ip.is_loopback or ip.is_link_local:
                continue
            normalized = str(ip)
            if normalized not in addresses and len(addresses) < 8:
                addresses.append(normalized)

    return {
        "deviceHostname": str(row.get("HostName") or row.get("ActualName") or "")[:80],
        "typeHints": hints(("DeviceType", "DeviceCategory", "TerminalType")),
        "modelHints": hints(("DeviceModel", "ModelName", "ProductName", "Model")),
        "osHints": hints(("DeviceOS", "OSType", "OSName", "OperatingSystem")),
        "addresses": addresses,
    }


class ManagedH138Router(H138Router):
    def snapshot(self):
        _, mode, entries, _ = self.filters()
        rows = self.host_rows()
        wifi = self.wifi_rows(rows)
        wifi_targets = frozenset(wifi)
        devices = self.wifi_snapshot(wifi, mode, entries)
        for mac in wifi_targets:
            devices[mac]["presence"] = "connected"
        for row in rows:
            presence = host_presence(row)
            if not presence:
                continue
            mac = normalize_mac(row.get("MACAddress") or row.get("MacAddress"))
            if not mac or mac == "00:00:00:00:00:00" or int(mac[:2], 16) & 1:
                continue
            hint = host_type_hint(row)
            if mac in wifi_targets:
                if presence == "connected":
                    devices[mac].update(host_identification(row))
                    if hint:
                        devices[mac].setdefault("typeHint", hint)
                continue
            if presence == "offline" and mac in devices:
                devices[mac].setdefault("presence", "offline")
                continue
            devices[mac] = {
                "hostname": str(row.get("ActualName") or row.get("HostName") or "")[:80],
                "routerBlocked": None,
                "canControl": False,
                "presence": presence,
                "inventoryOnly": presence == "offline",
                **host_identification(row),
            }
            if hint:
                devices[mac]["typeHint"] = hint
        return devices


MANAGED_ADAPTERS = {**ADAPTERS, H138Router.model_id: ManagedH138Router}


def read_config(stream):
    line = stream.readline(MAX_INPUT + 1)
    if len(line) > MAX_INPUT or not line.endswith(b"\n"):
        raise ValueError("Invalid startup input")
    settings = json.loads(line.decode("utf-8"))
    if not isinstance(settings, dict) or set(settings) != FIELDS:
        raise ValueError("Invalid startup input")

    address, selected, local = (settings[key] for key in ("address", "model", "localAddress"))
    user, password, mac, token, directory = (settings[key] for key in
                                            ("username", "password", "protectedMac", "token", "stateDirectory"))
    protected = normalize_mac(mac) if isinstance(mac, str) else None
    if (not valid_address(address) or not valid_address(local) or address == local
            or not isinstance(selected, str) or selected not in ADAPTERS
            or not valid_text(user, 64) or not user.strip() or not valid_text(password, 256)
            or not protected or protected == "00:00:00:00:00:00" or int(protected[:2], 16) & 1
            or not isinstance(token, str) or not AUTH_TOKEN.fullmatch(token)
            or not valid_text(directory, 1024) or directory.startswith(("\\\\", "//"))
            or not Path(directory).is_absolute()):
        raise ValueError("Invalid startup input")
    return {**settings, "protectedMac": protected, "stateDirectory": Path(directory)}


class WorkerHandler(PhoneHandler):
    server_version = "FamilyNitoHuawei"

    def do_GET(self):
        if self.path == "/api/wifi":
            if self.authorized(False):
                self.wifi(None)
        elif self.path == "/api/dhcp-dns":
            if self.authorized(False):
                self.dhcp_dns(None)
        elif self.path != "/api/state":
            self.respond(404)
        elif self.authorized(False):
            self.json(200, self.server.controller.state())

    def wifi(self, change):
        controller = self.server.controller
        try:
            with controller.lock:
                settings = WifiSettings(controller.backend)
                result = settings.read() if change is None else settings.apply(change)
        except ValueError:
            self.respond(400)
            return
        except OSError as error:
            self.json(200, {"ok": False, "message": str(error)[:200]})
            return
        self.json(200, {"ok": True, "wifi": result})

    def dhcp_dns(self, change):
        controller = self.server.controller
        try:
            with controller.lock:
                dns = DhcpDns(controller.backend)
                result = dns.read() if change is None else dns.apply(change)
        except ValueError:
            self.respond(400)
            return
        except OSError as error:
            self.json(200, {"ok": False, "message": str(error)[:200]})
            return
        self.json(200, {"ok": True, "dns": result})

    def do_POST(self):
        if self.path in ("/api/wifi", "/api/dhcp-dns"):
            if not self.authorized(False):
                return
            if (self.headers.get("Origin") != f"http://{self.server.authority}"
                    or self.headers.get("X-Home-Internet") != "1"
                    or self.headers.get_content_type() != "application/json"):
                self.respond(403)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_WIFI_ACTION:
                    raise ValueError("Invalid action")
                body = self.rfile.read(size)
                if len(body) != size:
                    raise ValueError("Incomplete action")
                change = json.loads(body.decode("utf-8"))
            except (ValueError, OSError):
                self.respond(400)
                return
            if self.path == "/api/wifi":
                self.wifi(change)
            else:
                self.dhcp_dns(change)
            return
        match = DEVICE_ROUTE.fullmatch(self.path)
        if not match:
            self.respond(404)
            return
        if not self.authorized(False):
            return
        if (self.headers.get("Origin") != f"http://{self.server.authority}"
                or self.headers.get("X-Home-Internet") != "1"
                or self.headers.get_content_type() != "application/json"):
            self.respond(403)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= MAX_ACTION:
                raise ValueError("Invalid action")
            body = self.rfile.read(size)
            if len(body) != size:
                raise ValueError("Incomplete action")
            action = json.loads(body.decode("utf-8"))
            if not isinstance(action, dict) or set(action) != {"paused"} or type(action["paused"]) is not bool:
                raise ValueError("Invalid action")
        except (ValueError, OSError):
            self.respond(400)
            return
        try:
            self.server.controller.update(match[1], action)
        except PermissionError:
            self.respond(409)
            return
        except (OSError, ValueError):
            self.respond(503)
            return
        self.json(200, self.server.controller.state())


class WorkerServer(ThreadingHTTPServer):
    daemon_threads = False

    def handle_error(self, request, client_address):
        # Never emit request or vendor errors from the worker process.
        pass


def open_server(controller, token):
    server = WorkerServer(("127.0.0.1", 0), WorkerHandler)
    server.controller = controller
    server.authority = f"127.0.0.1:{server.server_address[1]}"
    server.key_digest = hashlib.sha256(token.encode("ascii")).hexdigest()
    return server


def refresh_until_closed(controller, closed):
    while not closed.wait(10):
        with controller.lock:
            try:
                controller.refresh(controller.policies)
            except Exception:
                controller.ready = False


def close_session(router):
    close = getattr(router, "close", None)
    if callable(close):
        with suppress(Exception):
            close()
        return
    for name in ("connection", "session"):
        resource = getattr(router, name, None)
        if resource is not None:
            with suppress(Exception):
                resource.close()


def serve(stream, output, adapters=None):
    def send(result):
        print(json.dumps(result, ensure_ascii=True), file=output, flush=True)

    try:
        settings = read_config(stream)
    except (ValueError, OSError):
        send({"ok": False, "code": "invalidInput"})
        return 1

    selected = settings["model"]
    router = None
    ready = False
    try:
        adapter_type = (MANAGED_ADAPTERS if adapters is None else adapters)[selected]
        router = adapter_type(settings["address"], settings["username"], settings["password"], settings["protectedMac"],
                              local_address=settings["localAddress"])
        router.network = ipaddress.ip_interface("127.0.0.1/32")
        devices = router.snapshot()
        if not isinstance(devices, dict) or len(devices) > MAX_DEVICES:
            raise ValueError("Invalid router device inventory")
        directory = settings["stateDirectory"]
        directory.mkdir(parents=True, exist_ok=True)
        controller = HuaweiController(router, directory / "devices.json", False)
        controller.devices, controller.ready = devices, True
        if isinstance(router, ManagedH138Router):
            controller.inventory_captured_at = int(time.time() * 1000)
        closed = threading.Event()
        with open_server(controller, settings["token"]) as server:
            listener = threading.Thread(target=server.serve_forever, daemon=True)
            refresher = threading.Thread(target=refresh_until_closed, args=(controller, closed), daemon=True)
            listener.start()
            try:
                refresher.start()
                send({"ok": True, "port": server.server_address[1], "model": selected})
                ready = True
                while stream.read(4096):
                    pass
            finally:
                closed.set()
                server.shutdown()
                listener.join()
                if refresher.ident is not None:
                    refresher.join()
        return 0
    except RouterIdentityError:
        code = "identityMismatch"
    except RouterLoginError as error:
        code = "loginFailed" if error.router_code in {108001, 108002, 108006} else "unavailable"
    except Exception:
        code = "unavailable"
    finally:
        close_session(router)
    if not ready:
        send({"ok": False, "code": code})
    return 1


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    if len(sys.argv) != 1:
        print('{"ok":false,"code":"invalidInput"}', flush=True)
        sys.exit(1)
    sys.exit(serve(sys.stdin.buffer, sys.stdout))
