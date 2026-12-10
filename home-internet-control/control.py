import argparse
import base64
import hashlib
import hmac
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import secrets
import signal
import ssl
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent
MAC = re.compile(r"[0-9a-f]{2}(?::[0-9a-f]{2}){5}")
INTERFACE = re.compile(r"[a-zA-Z0-9_.-]{1,15}")
CLOCK = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")
TABLE = "home_internet_control"
PORT = 8443
WIFI_SCAN_INTERVAL = 5
WIFI_SCAN_MAX_AGE = 12
WIFI_SCAN_LIMIT = 16
WIFI_STATION_LIMIT = 1024
LOG = logging.getLogger("home-internet")


def command(*args, content=None):
    return subprocess.run(
        args, input=content, text=True, encoding="utf-8", errors="replace",
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=5, check=True,
    ).stdout


def save_json(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def clock_now():
    return datetime.now().astimezone()


def blocked(policy, now):
    if policy["paused"]:
        return True
    if policy.get("allowedUntil", 0) > now.timestamp():
        return False
    day = now.weekday()
    clock = now.strftime("%H:%M")
    for period in policy["periods"]:
        days, start, end = period["days"], period["start"], period["end"]
        if start < end and day in days and start <= clock < end:
            return True
        if start > end and (day in days and clock >= start or (day - 1) % 7 in days and clock < end):
            return True
    return False


def validate_policy(data):
    name, paused, periods = data.get("name"), data.get("paused"), data.get("periods")
    if not isinstance(name, str) or len(name.strip()) > 60 or type(paused) is not bool:
        raise ValueError("تحقق من اسم الجهاز وحالته.")
    if not isinstance(periods, list) or len(periods) > 16:
        raise ValueError("يمكن إضافة 16 فترة لكل جهاز.")
    cleaned = []
    for period in periods:
        if not isinstance(period, dict):
            raise ValueError("تعذر قراءة الفترة.")
        days, start, end = period.get("days"), period.get("start"), period.get("end")
        if (not isinstance(days, list) or not days or len(days) > 7
                or any(type(day) is not int or day not in range(7) for day in days)
                or not isinstance(start, str) or not CLOCK.fullmatch(start)
                or not isinstance(end, str) or not CLOCK.fullmatch(end) or start == end):
            raise ValueError("اختر يومًا واحدًا على الأقل ووقتَي بداية ونهاية مختلفين.")
        cleaned.append({"days": sorted(set(days)), "start": start, "end": end})
    allowed_until = data.get("allowedUntil", 0)
    if type(allowed_until) is not int or allowed_until < 0:
        raise ValueError("مدة السماح غير صالحة.")
    return {"name": name.strip(), "paused": paused, "periods": cleaned, "allowedUntil": allowed_until}


def checked_interface(name):
    if not isinstance(name, str) or not INTERFACE.fullmatch(name):
        raise ValueError("Unsupported OpenWrt interface name")
    return name


def interface_status(name):
    return json.loads(command("ubus", "call", f"network.interface.{name}", "status"))


def lan_access_points(radios):
    if not isinstance(radios, dict):
        raise ValueError("Wireless topology is unavailable")
    access_points = set()
    configured = False
    complete = True
    for radio in radios.values():
        if not isinstance(radio, dict):
            raise ValueError("Wireless radio layout is unverified")
        if radio.get("disabled") is True:
            continue
        if not isinstance(radio.get("interfaces"), list):
            raise ValueError("Wireless radio layout is unverified")
        for interface in radio["interfaces"]:
            config = interface.get("config") if isinstance(interface, dict) else None
            if not isinstance(config, dict):
                raise ValueError("Wireless interface configuration is unverified")
            if config.get("mode") != "ap" or config.get("disabled") in (True, 1, "1"):
                continue
            networks = config.get("network", [])
            if isinstance(networks, str):
                networks = networks.split()
            if not isinstance(networks, list) or not all(isinstance(name, str) for name in networks):
                raise ValueError("Wireless interface network is unverified")
            if "lan" not in networks:
                continue
            configured = True
            if (set(networks) != {"lan"} or radio.get("up") is not True or radio.get("pending") is not False
                    or not isinstance(interface.get("ifname"), str)
                    or not INTERFACE.fullmatch(interface["ifname"]) or interface["ifname"] in access_points):
                complete = False
                continue
            access_points.add(interface["ifname"])
    return configured, complete, tuple(sorted(access_points))


def associated_clients(payload):
    clients = payload.get("clients") if isinstance(payload, dict) else None
    if not isinstance(clients, dict) or len(clients) > WIFI_STATION_LIMIT:
        raise ValueError("Station list is unverified")
    associated = set()
    for key, station in clients.items():
        mac = key.lower() if isinstance(key, str) else ""
        if (not MAC.fullmatch(mac) or mac == "00:00:00:00:00:00" or int(mac[:2], 16) & 1
                or not isinstance(station, dict) or type(station.get("assoc")) is not bool):
            raise ValueError("Station association is unverified")
        if station["assoc"]:
            associated.add(mac)
    return associated


class WifiPresence:
    def __init__(self, run, monotonic=time.monotonic, clock=time.time):
        self.run = run
        self.monotonic = monotonic
        self.clock = clock
        self.next_scan = float("-inf")
        self.observed_at = float("-inf")
        self.captured_at = None
        self.configured = False
        self.associations = None

    def access_points(self):
        return lan_access_points(json.loads(self.run("ubus", "-t", "2", "call", "network.wireless", "status")))

    def refresh(self):
        started = self.monotonic()
        if started < self.next_scan:
            return
        self.next_scan = started + WIFI_SCAN_INTERVAL
        captured_at = int(self.clock() * 1000)
        self.associations = None
        try:
            configured, complete, access_points = self.access_points()
            self.configured = configured
            if not configured or not complete or not access_points or len(access_points) > WIFI_SCAN_LIMIT:
                return
            associated = set()
            for interface in access_points:
                if self.monotonic() - started >= WIFI_SCAN_MAX_AGE / 2:
                    return
                payload = self.run("ubus", "-t", "2", "call", f"hostapd.{interface}", "get_clients")
                associated.update(associated_clients(json.loads(payload)))
                if len(associated) > WIFI_STATION_LIMIT:
                    return
            if self.access_points() != (configured, complete, access_points):
                return
            if self.monotonic() - started >= WIFI_SCAN_MAX_AGE / 2:
                return
            self.observed_at = started
            self.captured_at = captured_at
            self.associations = sorted(associated)
        except (OSError, ValueError, subprocess.SubprocessError):
            # No station info from an incomplete scan reaches the admin API.
            return

    def status(self):
        ready = self.associations is not None and self.monotonic() - self.observed_at < WIFI_SCAN_MAX_AGE
        return {
            "version": 1, "configured": self.configured, "ready": ready,
            "associatedMacs": list(self.associations) if ready else [],
            "capturedAt": self.captured_at if ready else None,
        }


def nft_script(lan, macs, addresses):
    lines = [
        f"add table inet {TABLE}",
        f"delete table inet {TABLE}",
        f"add table inet {TABLE}",
        f"add chain inet {TABLE} guard {{ type filter hook forward priority -10; policy accept; }}",
    ]
    if not macs:
        return "\n".join(lines) + "\n"
    devices = ", ".join(macs)
    lines.append(f'add rule inet {TABLE} guard iifname "{lan}" oifname != "{lan}" ether saddr {{ {devices} }} counter drop')
    for version, family in ((4, "ip"), (6, "ip6")):
        destinations = ", ".join(str(address) for address in addresses if address.version == version)
        if destinations:
            lines.append(
                f'add rule inet {TABLE} guard iifname != "{lan}" oifname "{lan}" '
                f'{family} daddr {{ {destinations} }} counter drop'
            )
    return "\n".join(lines) + "\n"


class OpenWrt:
    def __init__(self, state_dir=None):
        status = interface_status("lan")
        self.lan = checked_interface(status["l3_device"])
        address = status["ipv4-address"][0]
        self.network = ipaddress.ip_interface(f'{address["address"]}/{address["mask"]}')
        self.host = str(self.network.ip)
        board = json.loads(command("ubus", "call", "system", "board"))
        self.model = board.get("model", "OpenWrt")
        self.last_script = None
        self.checked_at = float("-inf")
        self.content = None
        self.wifi = WifiPresence(command)
        if state_dir is not None:
            config = state_dir / "familynito-content.json"
            if config.exists():
                try:
                    from familynito_content import ContentFilter
                    self.content = ContentFilter(
                        json.loads(config.read_text(encoding="utf-8")),
                        state_dir / "familynito-content-policies.json", command, save_json,
                    )
                except (ImportError, OSError, ValueError) as error:
                    LOG.error("FamilyNito content configuration is unavailable: %s", error)

    def devices(self):
        devices, owners = {}, {}

        def add(mac, ip, name=""):
            if not MAC.fullmatch(mac):
                return
            try:
                address = ipaddress.ip_address(ip)
            except ValueError:
                return
            if address.is_multicast or address.is_unspecified or address.is_link_local:
                return
            if address.version == 4 and (address not in self.network.network or ip == self.host):
                return
            device = devices.setdefault(mac, {"hostname": "", "addresses": []})
            if name and name != "*":
                device["hostname"] = name[:80]
            owners[str(address)] = mac

        lease_file = Path("/tmp/dhcp.leases")
        if lease_file.exists():
            for line in lease_file.read_text(encoding="utf-8", errors="replace").splitlines():
                parts = line.split()
                if len(parts) >= 4 and parts[0].isdigit() and (int(parts[0]) == 0 or int(parts[0]) > time.time()):
                    add(parts[1].lower(), parts[2], parts[3])
        for line in command("ip", "neigh", "show", "dev", self.lan).splitlines():
            fields = line.split()
            if "lladdr" in fields and fields[-1] not in {"FAILED", "INCOMPLETE"}:
                add(fields[fields.index("lladdr") + 1].lower(), fields[0])
        for address, mac in owners.items():
            devices[mac]["addresses"].append(address)
        return {mac: device for mac, device in devices.items() if device["addresses"]}

    def sync(self, macs, devices):
        interfaces = json.loads(command("ubus", "call", "network.interface", "dump"))["interface"]
        wans = sorted({
            checked_interface(interface["l3_device"]) for interface in interfaces
            if interface["interface"] in {"wan", "wan6", "wan_6"} and interface.get("up")
            and interface.get("l3_device") and interface["l3_device"] != self.lan
        })
        addresses = sorted(
            {ipaddress.ip_address(ip) for mac in macs for ip in devices.get(mac, {}).get("addresses", [])},
            key=lambda address: (address.version, int(address)),
        )
        script = nft_script(self.lan, macs, addresses)
        expired = time.monotonic() - self.checked_at >= 25
        if expired:
            rules = json.loads(command("nft", "-j", "list", "table", "inet", "fw4"))
            if any("flowtable" in item for item in rules["nftables"]):
                raise RuntimeError("Disable software and hardware flow offloading before using this service")
            self.checked_at = time.monotonic()
            try:
                command("nft", "list", "table", "inet", TABLE)
            except subprocess.CalledProcessError:
                self.last_script = None
        if script != self.last_script:
            command("nft", "-f", "-", content=script)
            self.last_script = script
        if self.content:
            self.content.sync(self.lan, wans, devices)
        return bool(wans)


class Demo:
    host = "127.0.0.1"
    network = ipaddress.ip_interface("127.0.0.1/32")
    model = "راوتر تجريبي"

    def devices(self):
        return {
            "02:00:00:00:00:11": {"hostname": "iPad", "addresses": ["192.168.1.21"]},
            "02:00:00:00:00:12": {"hostname": "PlayStation", "addresses": ["192.168.1.32"]},
            "02:00:00:00:00:13": {"hostname": "Galaxy", "addresses": ["192.168.1.44"]},
        }

    def sync(self, macs, devices):
        return True


class Controller:
    def __init__(self, backend, path, demo):
        self.backend, self.path, self.demo = backend, path, demo
        self.lock = threading.Lock()
        self.phone_path = path.with_name("phone.json") if path else None
        phone = json.loads(self.phone_path.read_text()) if self.phone_path and self.phone_path.exists() else {}
        self.phone_digest = phone.get("digest")
        data = json.loads(path.read_text(encoding="utf-8")) if path and path.exists() else {}
        self.policies = {
            mac: validate_policy(policy) for mac, policy in data.items() if MAC.fullmatch(mac)
        }
        if demo:
            self.policies = {
                "02:00:00:00:00:11": {
                    "name": "آيباد خالد", "paused": False,
                    "periods": [{"days": [0, 1, 2, 3, 6], "start": "22:00", "end": "07:00"}],
                },
                "02:00:00:00:00:12": {"name": "بلايستيشن الصالة", "paused": True, "periods": []},
            }
        self.devices = {}
        self.ready = False

    def refresh(self, policies):
        wifi = getattr(self.backend, "wifi", None)
        if wifi:
            wifi.refresh()
        try:
            self.devices = self.backend.devices()
            now = clock_now()
            content = getattr(self.backend, "content", None)
            macs = sorted(mac for mac, policy in policies.items()
                          if blocked(policy, now) and not (content and mac in content.protected))
            self.ready = self.backend.sync(macs, self.devices)
        except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as error:
            if self.ready or not getattr(self, "reported_error", False):
                LOG.error("Router update failed: %s", getattr(error, "stderr", None) or error)
                self.reported_error = True
            self.ready = False
            return
        self.reported_error = False

    def worker(self):
        while True:
            with self.lock:
                self.refresh(self.policies)
            time.sleep(3)

    def state(self):
        with self.lock:
            now = clock_now()
            devices = []
            for mac in sorted(self.devices.keys() | self.policies.keys()):
                device = self.devices.get(mac, {"hostname": "", "addresses": []})
                policy = self.policies.get(mac, {"name": "", "paused": False, "periods": []})
                manual_only = getattr(self.backend, "manual_only", False)
                actual_block = device.get("routerBlocked", False) if manual_only else blocked(policy, now)
                content = getattr(self.backend, "content", None)
                devices.append({
                    "mac": mac, **device, **policy, "blocked": actual_block,
                    "paused": actual_block if manual_only else policy["paused"],
                    "canControl": device.get("canControl", False) if manual_only else not (content and mac in content.protected),
                    "scheduled": blocked({**policy, "paused": False, "allowedUntil": 0}, now),
                    "listed": mac in self.devices and device.get("inventoryOnly") is not True,
                })
            result = {
                "devices": devices, "ready": self.ready, "demo": self.demo,
                "manualOnly": getattr(self.backend, "manual_only", False),
                "router": {"model": self.backend.model, "host": self.backend.host},
                "clock": now.isoformat(timespec="minutes"),
            }
            if self.ready and hasattr(self, "inventory_captured_at"):
                result["inventoryCapturedAt"] = self.inventory_captured_at
            content = getattr(self.backend, "content", None)
            if content:
                result["content"] = content.status()
                if not self.ready:
                    result["content"] = {"version": 1, "ready": False, "revision": None}
            wifi = getattr(self.backend, "wifi", None)
            if not self.demo and wifi:
                result["wifiPresence"] = wifi.status()
            return result

    def update(self, mac, data):
        with self.lock:
            content = getattr(self.backend, "content", None)
            if content and mac in content.protected:
                raise PermissionError("جهاز الإدارة مستثنى من القطع.")
            if mac not in self.devices and mac not in self.policies:
                raise ValueError("الجهاز غير موجود في قائمة الراوتر.")
            current = self.policies.get(mac, {"name": "", "paused": False, "periods": []})
            if data.get("allowHour") is True:
                data = {"paused": False, "allowedUntil": int(time.time()) + 3600}
            elif data.get("paused") is True:
                data = {**data, "allowedUntil": 0}
            policy = validate_policy({**current, **data})
            updated = {**self.policies, mac: policy}
            if self.path:
                save_json(self.path, updated)
            self.policies = updated
            self.refresh(updated)

    def update_content(self, data):
        with self.lock:
            content = getattr(self.backend, "content", None)
            if self.demo or not self.ready or not content:
                raise PermissionError("فلترة FamilyNito تحتاج موصل OpenWrt مهيأ.")
            content.update(data)

    def phone_access(self, grant):
        with self.lock:
            password = secrets.token_urlsafe(18) if grant else None
            digest = hashlib.sha256(password.encode()).hexdigest() if password else None
            if self.phone_path:
                save_json(self.phone_path, {"digest": digest})
            self.phone_digest = digest
            return {"enabled": grant, "username": "phone", "password": password}


class PhoneHandler(BaseHTTPRequestHandler):
    server_version = "HomeInternet"

    def setup(self):
        self.request.settimeout(8)
        super().setup()

    def log_message(self, *args):
        return

    def respond(self, status, body=b"", kind="text/plain; charset=utf-8", challenge=None):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        if challenge:
            self.send_header("WWW-Authenticate", f'Basic realm="{challenge}", charset="UTF-8"')
        self.end_headers()
        self.wfile.write(body)

    def json(self, status, body):
        self.respond(status, json.dumps(body, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def authorized(self, phone):
        if (getattr(self.server, "phone_only", False) and not phone
                or self.headers.get("Host") != self.server.authority
                or ipaddress.ip_address(self.client_address[0]) not in self.server.controller.backend.network.network):
            self.respond(403)
            return False
        if self.server.controller.demo:
            return True
        expected_user = b"phone" if phone else b"admin"
        digest = self.server.controller.phone_digest if phone else self.server.key_digest
        try:
            auth = self.headers.get("Authorization", "")
            token = auth[6:] if auth.startswith("Basic ") else ""
            credentials = base64.b64decode(token, validate=True)
            username, password = credentials.split(b":", 1)
            if username == expected_user and digest and hmac.compare_digest(hashlib.sha256(password).hexdigest(), digest):
                return True
        except ValueError:
            pass
        self.respond(401, challenge="Home Internet Phone" if phone else "Home Internet Admin")
        return False

    def route(self):
        path = urlsplit(self.path).path
        phone = path.startswith("/phone/")
        return phone, path.removeprefix("/phone") if phone else path

    def state_payload(self, phone):
        payload = {**self.server.controller.state(), "phone": phone}
        if phone:
            payload.pop("content", None)
            payload.pop("wifiPresence", None)
        if not phone:
            payload["phoneEnabled"] = bool(self.server.controller.phone_digest)
            if hasattr(self.server, "phone_url"):
                payload["phoneUrl"] = self.server.phone_url
            if hasattr(self.server, "owner_phone_url"):
                payload["ownerPhoneUrl"] = self.server.owner_phone_url
        return payload

    def do_GET(self):
        phone, path = self.route()
        if not self.authorized(phone):
            return
        if path == "/api/state":
            self.json(200, self.state_payload(phone))
            return
        assets = {
            "/": ("index.html", "text/html; charset=utf-8"),
            "/style.css": ("style.css", "text/css; charset=utf-8"),
            "/app.js": ("app.js", "text/javascript; charset=utf-8"),
        }
        if path not in assets:
            self.respond(404)
            return
        file, mime = assets[path]
        self.respond(200, (ROOT / "web" / file).read_bytes(), mime)

    def do_POST(self):
        phone, path = self.route()
        if not self.authorized(phone):
            return
        origin = f"{self.server.scheme}://{self.server.authority}"
        if (self.headers.get("Origin") != origin or self.headers.get("X-Home-Internet") != "1"
                or self.headers.get_content_type() != "application/json"):
            self.json(403, {"error": "افتح صفحة الإدارة من رابطها المحلي."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            max_size = 262144 if path == "/api/familynito/content" else 16384
            if not 0 < length <= max_size:
                raise ValueError("حجم الطلب غير صالح.")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict) or not data:
                raise ValueError("بيانات الجهاز غير صالحة.")
            if path == "/api/familynito/content":
                if phone:
                    self.respond(403)
                    return
                self.server.controller.update_content(data)
                self.json(200, self.state_payload(False))
                return
            if path == "/api/phone-access":
                if phone:
                    self.respond(403)
                    return
                if set(data) != {"grant"} or type(data["grant"]) is not bool:
                    raise ValueError("طلب صلاحية الجوال غير صالح.")
                self.json(200, self.server.controller.phone_access(data["grant"]))
                return
            match = re.fullmatch(r"/api/devices/(" + MAC.pattern + r")", path)
            if not match:
                self.respond(404)
                return
            if phone and set(data) not in ({"paused"}, {"allowHour"}):
                self.json(403, {"error": "صلاحية الجوال تتيح إيقاف الإنترنت وإعادته فقط."})
                return
            if ("allowHour" in data and (set(data) != {"allowHour"} or data["allowHour"] is not True)
                    or set(data) - {"name", "paused", "periods", "allowHour"}):
                raise ValueError("بيانات الجهاز غير صالحة.")
            self.server.controller.update(match[1], data)
        except PermissionError as error:
            self.json(409, {"error": str(error)})
            return
        except (ValueError, UnicodeError):
            self.json(400, {"error": "تحقق من الاسم والأيام والأوقات المحددة."})
            return
        except OSError:
            self.json(500, {"error": "تعذر حفظ الإعدادات على الراوتر."})
            return
        self.json(200, self.state_payload(phone))


def run():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("setup", "serve", "demo"))
    parser.add_argument("--state-dir", type=Path, default=Path("/etc/home-internet"))
    parser.add_argument("--port", type=int)
    options = parser.parse_args()
    folder = options.state_dir
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if options.mode == "setup":
        if (folder / "admin.json").exists():
            parser.error("Admin credentials already exist.")
        password = secrets.token_urlsafe(18)
        save_json(folder / "admin.json", {"digest": hashlib.sha256(password.encode()).hexdigest()})
        print(f"Username: admin\nPassword: {password}")
        return
    demo = options.mode == "demo"
    if not demo and Path("/etc/TZ").is_file():
        os.environ["TZ"] = Path("/etc/TZ").read_text().strip()
        time.tzset()
    backend = Demo() if demo else OpenWrt(folder)
    port = options.port or (8765 if demo else PORT)
    state = Controller(backend, None if demo else folder / "devices.json", demo)
    server = ThreadingHTTPServer((backend.host, port), PhoneHandler)
    server.controller = state
    server.authority = f"{backend.host}:{port}"
    server.scheme = "http" if demo else "https"
    if not demo:
        server.owner_phone_url = f"https://{server.authority}/"
        server.key_digest = json.loads((folder / "admin.json").read_text())["digest"]
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(folder / "server.crt", folder / "server.key")
        server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    state.refresh(state.policies)
    threading.Thread(target=state.worker, daemon=True).start()
    LOG.info("Open %s://%s/", server.scheme, server.authority)
    def stop_service(signum, frame):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop_service)
    try:
        server.serve_forever()
    finally:
        if getattr(backend, "content", None):
            with state.lock:
                backend.content.close()


if __name__ == "__main__":
    run()
