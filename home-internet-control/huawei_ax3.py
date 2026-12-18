"""Connector for Huawei HarmonyOS/HiLink Wi-Fi routers (WiFi AX3 WS7100 and relatives).

These routers use a different web API from the Huawei LTE/5G CPE models:
SCRAM-style login (api/system/user_login_nonce + user_login_proof) and JSON
endpoints under /api. Internet access per device is controlled with the router's
own Wi-Fi access control blocklist (api/ntwk/wlanfilterenhance), the same list
the owner sees under "Wi-Fi Access Control" on the router page.

Protocol details follow the MIT-licensed huawei_mesh_router project
(Copyright (c) 2022 Vladimir Makeev).
"""

import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import time

from huawei_b315 import HuaweiError, RouterIdentityError, RouterLoginError, normalize_mac

FAMILY_TOKENS = ("WS7100", "WS7200", "WS7206", "WS5200", "WS5800", "WS8100", "WS8800", "AX3", "AX2", "MESH", "Q2")
BLOCKLIST = 0
ALLOWLIST = 1


class AX3LoginError(RouterLoginError):
    """Login refusal; wrong passwords map to the same code family the service already reports."""

    def __init__(self, code, step, category=None):
        HuaweiError.__init__(self, "تعذر تسجيل الدخول إلى الراوتر. تحقق من كلمة مرور الإدارة.")
        self.step = step
        self.category = category
        busy = category in {"Too_Many_user", "csrf", "csrf_error"}
        wrong = category == "user_pass_err" or (step == "proof" and code is not None and not busy)
        self.router_code = 108002 if wrong else code


def client_proof(password, salt, iterations, first_nonce, server_nonce):
    salted = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), int(iterations), 32)
    message = f"{first_nonce},{server_nonce},{server_nonce}".encode("utf-8")
    client_key = hmac.new(b"Client Key", salted, hashlib.sha256).digest()
    stored_key = hashlib.sha256(client_key).digest()
    signature = hmac.new(message, stored_key, hashlib.sha256).digest()
    return bytes(a ^ b for a, b in zip(client_key, signature)).hex()


class HuaweiAX3Router:
    model_id = "WS7100 V2"
    model = "Huawei WiFi AX3 (WS7100 V2)"

    def __init__(self, address, username, password, protected_mac, ssid_index=0, ssid_name="", local_address=None):
        self.host = str(ipaddress.IPv4Address(address))
        self.protected_mac = normalize_mac(protected_mac)
        if not self.protected_mac or self.protected_mac == "00:00:00:00:00:00":
            raise ValueError("لم يتم التعرف على عنوان شبكة الكمبيوتر الذي يشغّل البرنامج.")
        # هذه الراوترات تستخدم دائمًا اسم المستخدم admin؛ المالك يكتب كلمة المرور فقط.
        self.username = "admin"
        self.password = password
        self.local_address = local_address
        self.session = None
        self.connection = None
        self.csrf = None
        self.login_retry_at = 0.0
        self.diagnostics = []

    # ---------- النقل ----------
    def _new_session(self):
        import requests

        session = requests.Session()
        session.trust_env = False
        if self.local_address:
            local_address = self.local_address

            class BoundAdapter(requests.adapters.HTTPAdapter):
                def init_poolmanager(self, connections, maxsize, block=False, **options):
                    super().init_poolmanager(connections, maxsize, block, source_address=(local_address, 0), **options)

            session.mount("http://", BoundAdapter())
        return session

    def _url(self, path):
        return f"http://{self.host}/{path}"

    def _note(self, step):
        if len(self.diagnostics) < 24:
            self.diagnostics.append(str(step)[:60])

    def _update_csrf(self, data):
        if isinstance(data, dict) and data.get("csrf_param") and data.get("csrf_token"):
            self.csrf = {"csrf_param": data["csrf_param"], "csrf_token": data["csrf_token"]}

    @staticmethod
    def _json(response):
        text = response.content[:2_000_000].decode("utf-8", errors="ignore").strip()
        return json.loads(text) if text else None

    @staticmethod
    def _error_of(data):
        if isinstance(data, dict):
            if data.get("err") not in (None, 0):
                return data.get("err"), data.get("errorCategory")
            if data.get("errcode") not in (None, 0):
                return data.get("errcode"), "csrf" if data.get("csrf") == "Menu.csrf_err" else None
        return None

    def _init_csrf(self):
        response = self.session.get(self._url("html/index.html"), timeout=5, allow_redirects=False)
        self._note(f"index:{response.status_code}")
        if response.status_code != 200:
            raise HuaweiError("صفحة الراوتر لم تستجب. تحقق من العنوان.")
        page = response.text[:400_000]
        param = re.search(r'<meta name="csrf_param" content="([^"]+)"', page)
        token = re.search(r'<meta name="csrf_token" content="([^"]+)"', page)
        if not param or not token:
            self._note("csrf:missing")
            raise RouterIdentityError("هذا العنوان لا يبدو صفحة راوتر هواوي من عائلة AX3.")
        self.csrf = {"csrf_param": param[1], "csrf_token": token[1]}
        self._note("csrf:ok")

    def login(self):
        if time.monotonic() < self.login_retry_at:
            raise HuaweiError("تعذر تسجيل الدخول إلى الراوتر، أعد الربط إذا تغيّرت كلمة المرور.")
        self.login_retry_at = time.monotonic() + 15
        if self.session:
            self.session.close()
        self.session = self._new_session()
        self._init_csrf()
        first_nonce = secrets.token_hex(32)
        response = self.session.post(self._url("api/system/user_login_nonce"), timeout=6, data=json.dumps(
            {"csrf": self.csrf, "data": {"username": self.username, "firstnonce": first_nonce}}))
        self._note(f"nonce:{response.status_code}")
        data = self._json(response) if response.status_code == 200 else None
        self._update_csrf(data)
        error = self._error_of(data)
        if response.status_code != 200 or error or not isinstance(data, dict) or "servernonce" not in data:
            self._note(f"nonce-err:{error[0] if error else 'format'}")
            raise AX3LoginError(error[0] if error else None, "nonce", error[1] if error else None)
        proof = client_proof(self.password, data["salt"], data["iterations"], first_nonce, data["servernonce"])
        response = self.session.post(self._url("api/system/user_login_proof"), timeout=6, data=json.dumps(
            {"csrf": self.csrf, "data": {"clientproof": proof, "finalnonce": data["servernonce"]}}))
        self._note(f"proof:{response.status_code}")
        result = self._json(response) if response.status_code == 200 else None
        self._update_csrf(result)
        error = self._error_of(result)
        if response.status_code != 200 or error:
            category = (error[1] if error else "") or ""
            self._note(f"proof-err:{error[0] if error else response.status_code}:{category}"[:60])
            raise AX3LoginError(error[0] if error else None, "proof", category or None)
        self.login_retry_at = 0.0
        self.connection = True
        self._note("login:ok")

    def _ensure(self):
        if not self.connection:
            self.login()

    def get(self, path, retry=True):
        self._ensure()
        response = self.session.get(self._url(path), timeout=6, allow_redirects=False)
        data = self._json(response) if response.status_code == 200 else None
        if response.status_code in (401, 403, 404) or data is None or self._error_of(data):
            if retry:
                self.connection = None
                return self.get(path, retry=False)
            self._note(f"get-fail:{path.split('?')[0][-24:]}:{response.status_code}")
            raise HuaweiError("تعذرت قراءة بيانات الراوتر.")
        self._update_csrf(data)
        return data

    def post(self, path, payload, retry=True):
        self._ensure()
        response = self.session.post(self._url(path), timeout=8, data=json.dumps({"data": payload, "csrf": self.csrf}))
        data = self._json(response) if response.status_code == 200 else None
        self._update_csrf(data)
        error = self._error_of(data)
        if response.status_code != 200 or error:
            if retry and (response.status_code in (401, 403, 404) or (error and error[1] == "csrf")):
                self.connection = None
                return self.post(path, payload, retry=False)
            self._note(f"post-fail:{path[-24:]}:{error[0] if error else response.status_code}")
            raise HuaweiError("الراوتر لم يقبل الطلب.")
        return data

    # ---------- الهوية والأجهزة ----------
    def check_model(self):
        info = self.get("api/system/deviceinfo")
        fields = " ".join(str(info.get(key, "")) for key in ("FriendlyName", "ProductClass", "DeviceName", "ModelName",
                                                               "custinfo", "HardwareVersion") if isinstance(info, dict))
        self._note(f"device:{re.sub(r'[^A-Za-z0-9 ._-]', '', fields)[:40]}")
        if not any(token in fields.upper() for token in FAMILY_TOKENS):
            raise RouterIdentityError("الراوتر لا يعرّف نفسه كأحد راوترات هواوي AX3 أو المشابهة.")
        return info

    def host_rows(self):
        rows = self.get("api/system/HostInfo")
        if not isinstance(rows, list):
            raise HuaweiError("صيغة قائمة الأجهزة في هذا الإصدار غير مدعومة.")
        self._note(f"hosts:{len(rows)}")
        return rows

    def filter_states(self):
        states = self.get("api/ntwk/wlanfilterenhance")
        if not isinstance(states, list) or not states:
            raise HuaweiError("تعذرت قراءة قائمة التحكم بالوصول من الراوتر.")
        return states

    @staticmethod
    def blocked_of(states):
        blocked = set()
        for state in states:
            if state.get("MACAddressControlEnabled") is True and int(state.get("MacFilterPolicy", BLOCKLIST)) == BLOCKLIST:
                for entry in state.get("BMACAddresses") or []:
                    mac = normalize_mac(entry.get("MACAddress"))
                    if mac:
                        blocked.add(mac)
        return blocked

    @staticmethod
    def allowlist_active(states):
        return any(state.get("MACAddressControlEnabled") is True and int(state.get("MacFilterPolicy", BLOCKLIST)) == ALLOWLIST
                   for state in states)

    def snapshot(self):
        if not self.connection:
            self.login()
            self.check_model()
        rows = self.host_rows()
        states = self.filter_states()
        blocked = self.blocked_of(states)
        allowlist = self.allowlist_active(states)
        devices = {}
        for row in rows:
            mac = normalize_mac(row.get("MACAddress"))
            if not mac or mac == "00:00:00:00:00:00" or int(mac[:2], 16) & 1:
                continue
            if row.get("HiLinkDevice") is True and str(row.get("VendorClassID", "")).lower().startswith("router"):
                continue
            active = row.get("Active") is True or str(row.get("Active")).lower() in {"true", "1"}
            address = row.get("IPAddress") or row.get("IpAddress")
            devices[mac] = {
                "hostname": str(row.get("ActualName") or row.get("HostName") or "")[:80],
                "addresses": [str(address)] if address else [],
                "routerBlocked": mac in blocked,
                "canControl": mac != self.protected_mac and not allowlist,
                "presence": "connected" if active else "offline",
                "deviceHostname": str(row.get("HostName") or "")[:80],
            }
        for mac in blocked:
            devices.setdefault(mac, {"hostname": "", "addresses": [], "routerBlocked": True,
                                     "canControl": mac != self.protected_mac, "presence": "offline"})
        return devices

    def wifi_hosts(self):
        return {mac: item for mac, item in self.snapshot().items() if item.get("presence") == "connected"}

    def set_paused(self, mac, pause):
        mac = normalize_mac(mac)
        if mac == self.protected_mac:
            raise HuaweiError("هذا الجهاز يشغّل خدمة التحكم.")
        states = self.filter_states()
        if self.allowlist_active(states):
            raise HuaweiError("الراوتر على وضع «القائمة المسموحة». حوّله إلى «قائمة الحظر» من صفحة الراوتر.")
        if (mac in self.blocked_of(states)) == pause:
            return
        name = ""
        if pause:
            for row in self.host_rows():
                if normalize_mac(row.get("MACAddress")) == mac:
                    name = str(row.get("ActualName") or row.get("HostName") or "")[:60]
        command = {}
        for state in states:
            band = state.get("FrequencyBand")
            key = "config2g" if band == "2.4GHz" else "config5g" if band == "5GHz" else None
            if not key:
                continue
            blacklist = [entry for entry in (state.get("BMACAddresses") or [])
                         if normalize_mac(entry.get("MACAddress")) != mac]
            if pause:
                blacklist.append({"MACAddress": mac.upper(), "HostName": name or mac.upper()})
            command[key] = {
                "MACAddressControlEnabled": True if pause or blacklist else bool(state.get("MACAddressControlEnabled")),
                "WMacFilters": state.get("WMACAddresses") or [],
                "ID": state.get("ID"),
                "MacFilterPolicy": BLOCKLIST,
                "BMacFilters": blacklist,
                "FrequencyBand": band,
            }
        if not command:
            raise HuaweiError("صيغة قائمة التحكم بالوصول غير مدعومة.")
        self.post("api/ntwk/wlanfilterenhance", command)
        if (mac in self.blocked_of(self.filter_states())) != pause:
            raise HuaweiError("تعذر تأكيد الحالة الجديدة من الراوتر. حدّث القائمة قبل إعادة المحاولة.")

    def wlan(self):
        raise HuaweiError("إعدادات الواي فاي من البرنامج غير متاحة بعد لهذا الموديل. استخدم صفحة الراوتر.")

    def dhcp(self):
        raise HuaweiError("تغيير DNS من البرنامج غير متاح بعد لهذا الموديل. استخدم صفحة الراوتر.")

    def report(self):
        """Safe diagnostic steps: status codes and counts only, never credentials or tokens."""
        return [step for step in self.diagnostics if re.fullmatch(r"[A-Za-z0-9:._ -]{1,60}", step)]

    def close(self):
        if self.session:
            try:
                self.session.post(self._url("api/system/user_logout"), timeout=3, data=json.dumps({"csrf": self.csrf}))
            except Exception:
                pass
            self.session.close()
            self.session = None
        self.connection = None
