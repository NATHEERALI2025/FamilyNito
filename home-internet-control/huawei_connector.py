"""Windows connector and browser-only public phone endpoint for Huawei."""

import argparse
import base64
import binascii
import getpass
import hashlib
import hmac
from http.cookies import CookieError, SimpleCookie
import ipaddress
import json
import logging
from pathlib import Path
import re
import secrets
import sys
import threading
import time
from http.server import ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from control import Controller, PhoneHandler, save_json, validate_policy
from huawei_b315 import H138Router, HuaweiB315, HuaweiError


PRIVATE_NETWORKS = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
PUBLIC_HOST = re.compile(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
LOG = logging.getLogger("mawaeed.huawei")


class HuaweiController(Controller):
    def refresh(self, policies):
        try:
            self.devices = self.backend.snapshot()
            self.ready = True
            if hasattr(self, "inventory_captured_at"):
                self.inventory_captured_at = int(time.time() * 1000)
        except HuaweiError as error:
            if self.ready:
                LOG.warning("%s", error)
            self.ready = False

    def worker(self):
        while True:
            time.sleep(10)
            with self.lock:
                self.refresh(self.policies)

    def update(self, mac, data):
        with self.lock:
            if mac not in self.devices and mac not in self.policies:
                raise PermissionError("هذا الجهاز غير موجود في نتائج الراوتر.")
            if set(data) == {"paused"} and type(data["paused"]) is bool:
                if mac in self.devices and self.devices[mac].get("canControl") is not True:
                    raise PermissionError("هذا الجهاز غير متاح للتحكم من هذا الموصل.")
                name = self.devices.get(mac, {}).get("hostname", "")
                try:
                    self.backend.set_paused(mac, data["paused"])
                    self.refresh(self.policies)
                except HuaweiError as error:
                    self.refresh(self.policies)
                    raise PermissionError(str(error)) from error
                if not self.ready:
                    raise PermissionError("لم نستطع تحديث الحالة من الراوتر بعد تنفيذ الأمر.")
                if data["paused"] and name and not self.policies.get(mac, {}).get("name"):
                    self.remember_name(mac, name[:60])
                return
            if set(data) != {"name"} and set(data) != {"name", "periods"}:
                raise PermissionError("هذا الراوتر يدعم القطع والإعادة اليدويين.")
            if data.get("periods"):
                raise PermissionError("الجدولة غير متاحة في ربط هواوي.")
            self.remember_name(mac, data["name"])

    def remember_name(self, mac, name):
        policy = validate_policy({"name": name, "paused": False, "periods": []})
        updated = {**self.policies, mac: policy}
        if self.path:
            save_json(self.path, updated)
        self.policies = updated


class LocalAdminHandler(PhoneHandler):
    cookie_name = "mawaeed_local_admin"

    def valid_local_session(self):
        if self.headers.get("Host") != self.server.authority or self.client_address[0] != "127.0.0.1":
            return False
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
        except CookieError:
            return False
        session = cookies.get(self.cookie_name)
        return bool(session and session.value.isascii() and hmac.compare_digest(session.value, self.server.admin_session))

    def authorized(self, phone):
        return (not phone and self.valid_local_session()) or super().authorized(phone)

    def do_GET(self):
        target = urlsplit(self.path)
        if target.path != "/open-admin":
            return super().do_GET()
        if self.headers.get("Host") != self.server.authority or self.client_address[0] != "127.0.0.1":
            return self.respond(403)
        keys = parse_qs(target.query).get("key", [])
        if self.valid_local_session():
            return self.redirect_admin()
        with self.server.launch_lock:
            if (len(keys) != 1 or not keys[0].isascii() or not self.server.launch_key
                    or time.monotonic() >= self.server.launch_deadline
                    or not hmac.compare_digest(keys[0], self.server.launch_key)):
                return self.respond(403, "انتهى رابط الفتح. أعد الربط من صفحة الإعداد.".encode())
            self.server.launch_key = None
        self.redirect_admin(set_cookie=True)

    def redirect_admin(self, set_cookie=False):
        self.send_response(303)
        self.send_header("Location", "/")
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        if set_cookie:
            self.send_header("Set-Cookie", f"{self.cookie_name}={self.server.admin_session}; Path=/; HttpOnly; SameSite=Strict")
        self.end_headers()


def connector_server(state, port, host, scheme, digest, phone_only=False, phone_url=None, admin_launch=False):
    local_admin = admin_launch and not phone_only
    handler = LocalAdminHandler if local_admin else PhoneHandler
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    server.daemon_threads = False
    server.authority = host
    server.scheme = scheme
    server.controller = state
    server.key_digest = digest
    server.phone_only = phone_only
    if not phone_only:
        server.phone_url = phone_url
    if local_admin:
        server.admin_session = secrets.token_urlsafe(32)
        server.launch_key = secrets.token_urlsafe(32)
        server.launch_deadline = time.monotonic() + 600
        server.launch_lock = threading.Lock()
    return server


def read_router_credentials(stream):
    encoded = stream.readline(4097)
    if not encoded.endswith(b"\n") or len(encoded) > 4096:
        raise ValueError("Invalid credential input")
    try:
        payload = json.loads(base64.b64decode(encoded.rstrip(b"\r\n"), validate=True).decode("utf-8"))
    except (binascii.Error, ValueError):
        raise ValueError("Invalid credential input") from None
    if not isinstance(payload, dict) or set(payload) != {"username", "password"}:
        raise ValueError("Invalid credential input")
    username, password = payload["username"], payload["password"]
    if (not isinstance(username, str) or not 1 <= len(username) <= 64
            or not isinstance(password, str) or not 1 <= len(password) <= 256):
        raise ValueError("Invalid credential input")
    if any(ord(char) < 32 or ord(char) == 127 for char in username + password):
        raise ValueError("Invalid credential input")
    return username, password


def stop_when_setup_closes(stream, server):
    try:
        stream.read(1)
    finally:
        server.shutdown()


def main():
    parser = argparse.ArgumentParser()
    backends = {backend.model_id: backend for backend in (HuaweiB315, H138Router)}
    parser.add_argument("--router", required=True)
    parser.add_argument("--model", choices=backends, default=HuaweiB315.model_id)
    parser.add_argument("--protected-mac", required=True)
    parser.add_argument("--state-dir", required=True, type=Path)
    parser.add_argument("--public-host", default="")
    parser.add_argument("--ssid-index", default=0, type=int, choices=range(4))
    parser.add_argument("--ssid-name", default="")
    parser.add_argument("--job-state", type=Path)
    parser.add_argument("--credentials-stdin", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    host = args.public_host.lower()
    if host and (not PUBLIC_HOST.fullmatch(host) or host.endswith(".local")):
        parser.error("Enter a hostname such as control.example.com.")
    if not any(ipaddress.IPv4Address(args.router) in network for network in PRIVATE_NETWORKS):
        parser.error("Use the local router address.")
    if args.credentials_stdin:
        try:
            username, password = read_router_credentials(sys.stdin.buffer)
        except ValueError:
            parser.error("Invalid router credential input.")
    else:
        username = input("Router username [admin]: ").strip() or "admin"
        password_options = {"echo_char": "*"} if sys.version_info >= (3, 14) else {}
        password = getpass.getpass("Router administrator password: ", **password_options)
    if not password:
        parser.error("The router password is required.")
    backend = backends[args.model](args.router, username, password, args.protected_mac, args.ssid_index, args.ssid_name)
    backend.network = ipaddress.ip_interface("127.0.0.1/32")
    state = HuaweiController(backend, args.state_dir / "devices.json", False)
    try:
        state.devices = backend.snapshot()
        state.ready = True
    except HuaweiError as error:
        if args.job_state:
            save_json(args.job_state, {"phase": "huaweiFailed", "detail": str(error)})
            print("Router setup failed. Check the Mawaeed Al Net setup page for details.", file=sys.stderr)
        else:
            print(error, file=sys.stderr)
        return 1
    admin_path = args.state_dir / "admin.json"
    if admin_path.exists():
        digest = json.loads(admin_path.read_text())["digest"]
    else:
        admin_password = secrets.token_urlsafe(18)
        digest = hashlib.sha256(admin_password.encode()).hexdigest()
        save_json(admin_path, {"digest": digest})
        if not args.credentials_stdin:
            print(f"Mawaeed Al Net username: admin\nMawaeed Al Net password: {admin_password}", flush=True)
    local_host = "127.0.0.1:8767"
    phone_url = f"https://{host}/phone/" if host else None
    with connector_server(state, 8767, local_host, "http", digest, phone_url=phone_url,
                          admin_launch=bool(args.job_state)) as local:
        if host:
            public = connector_server(state, 8768, host, "https", digest, phone_only=True)
            threading.Thread(target=public.serve_forever, daemon=True).start()
            print(f"Tunnel origin: http://127.0.0.1:8768/\nPhone page: {phone_url}", flush=True)
        threading.Thread(target=state.worker, daemon=True).start()
        url = f"http://{local_host}/"
        if args.job_state:
            launch_url = f"{url}open-admin?key={local.launch_key}"
            save_json(args.job_state, {"phase": "huaweiReady", "routerUrl": url, "phoneUrl": phone_url,
                                       "launchUrl": launch_url})
        if args.credentials_stdin:
            threading.Thread(target=stop_when_setup_closes, args=(sys.stdin.buffer, local), daemon=True).start()
        else:
            print(f"Open {url} and keep this window running.", flush=True)
        try:
            local.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if host:
                public.shutdown()
                public.server_close()
    if args.job_state:
        save_json(args.job_state, {"phase": "huaweiStopped"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
