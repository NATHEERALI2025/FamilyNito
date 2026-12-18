"""Read and change the home Wi-Fi settings on a supported Huawei router.

Every change keeps all other fields of each network row exactly as the router
returned them, then reads the settings back to prove the router applied it.
"""

import re
import time

from huawei_b315 import HuaweiError

SECURITY = {
    # key: (WifiAuthmode, WifiWpaencryptionmodes)
    "wpa2": ("WPA2-PSK", "AES"),
    "wpa2wpa3": ("WPA2-PSK/WPA3-SAE", "AES"),
    "wpa3": ("WPA3-SAE", "AES"),
}
PASSWORD = re.compile(r"[\x20-\x7e]{8,63}")
# اسم الشبكة: 1–32 حرفًا مطبوعًا (الراوتر يقبل الأحرف اللاتينية والأرقام والرموز الشائعة)
SSID = re.compile(r"[\x20-\x7e]{1,32}")
MASKED = re.compile(r"^[*•]+$")
GUEST_FIELDS = ("wifiisguestnetwork", "WifiIsGuestNetwork")


def rows_of(payload):
    rows = (payload or {}).get("Ssids", {}).get("Ssid") if isinstance(payload, dict) else None
    if isinstance(rows, dict):
        rows = [rows]
    if not isinstance(rows, list) or not rows or any(not isinstance(row, dict) for row in rows):
        raise HuaweiError("صيغة إعدادات الواي فاي في هذا الراوتر غير مدعومة.")
    return rows


def is_guest(row):
    return any(str(row.get(field, "0")) == "1" for field in GUEST_FIELDS)


def main_rows(rows):
    """The family networks: enabled, non-guest SSIDs (2.4 and 5 GHz)."""
    selected = [row for row in rows if not is_guest(row) and str(row.get("WifiEnable", "1")) == "1"]
    return selected or [rows[0]]


def security_of(row):
    auth = str(row.get("WifiAuthmode", "")).upper()
    for key, (mode, _) in SECURITY.items():
        if auth == mode:
            return key
    if auth in {"OPEN", "SHARE", "WEP"}:
        return "open"
    return "other"


def hidden_of(row):
    # Huawei: WifiBroadcast 0 = the name is broadcast (visible), 1 = hidden.
    value = str(row.get("WifiBroadcast", ""))
    return None if value not in {"0", "1"} else value == "1"


def wpa3_supported(features):
    if not isinstance(features, dict):
        return False
    return any("wpa3" in str(key).lower() and str(value) == "1" for key, value in features.items())


def summary(rows, features):
    family = main_rows(rows)
    modes = ["wpa2"] + (["wpa2wpa3", "wpa3"] if wpa3_supported(features) or any(
        security_of(row) in {"wpa2wpa3", "wpa3"} for row in rows) else [])
    return {
        "networks": [{
            "index": str(row.get("Index", "")),
            "ssid": str(row.get("WifiSsid", ""))[:64],
            "security": security_of(row),
            "hidden": hidden_of(row),
        } for row in family],
        "securityModes": modes,
        "strongest": modes[-1],
        "guest": guest_summary(rows),
    }


def guest_rows(rows):
    return [row for row in rows if is_guest(row)]


def guest_summary(rows):
    guests = guest_rows(rows)
    if not guests:
        return {"supported": False}
    return {
        "supported": True,
        "enabled": any(str(row.get("WifiEnable", "0")) == "1" for row in guests),
        "ssid": str(guests[0].get("WifiSsid", ""))[:64],
        "security": security_of(guests[0]),
    }


def validate(change, modes):
    if not isinstance(change, dict) or not change or set(change) - {"hidden", "security", "password", "guest", "ssid"}:
        raise ValueError("Invalid Wi-Fi change")
    if "ssid" in change and (not isinstance(change["ssid"], str) or not SSID.fullmatch(change["ssid"])
                             or change["ssid"] != change["ssid"].strip()):
        raise ValueError("Invalid Wi-Fi change")
    if "guest" in change:
        guest = change["guest"]
        if (not isinstance(guest, dict) or not guest or set(guest) - {"enabled", "password"}
                or ("enabled" in guest and type(guest["enabled"]) is not bool)
                or ("password" in guest and (not isinstance(guest["password"], str) or not PASSWORD.fullmatch(guest["password"])))):
            raise ValueError("Invalid Wi-Fi change")
    if "hidden" in change and type(change["hidden"]) is not bool:
        raise ValueError("Invalid Wi-Fi change")
    if "security" in change and change["security"] not in modes:
        raise ValueError("Invalid Wi-Fi change")
    if "password" in change and (not isinstance(change["password"], str) or not PASSWORD.fullmatch(change["password"])):
        raise ValueError("Invalid Wi-Fi change")


def changed_rows(rows, change):
    targets = {id(row) for row in main_rows(rows)} if set(change) - {"guest"} else set()
    guests = {id(row) for row in guest_rows(rows)} if "guest" in change else set()
    updated = []
    for row in rows:
        new = dict(row)
        if id(row) in guests:
            guest = change["guest"]
            if "enabled" in guest:
                new["WifiEnable"] = "1" if guest["enabled"] else "0"
            if "password" in guest:
                new["WifiWpapsk"] = guest["password"]
                if security_of(row) in {"open", "other"}:
                    new["WifiAuthmode"], new["WifiWpaencryptionmodes"] = SECURITY["wpa2"]
        if id(row) in targets:
            if "hidden" in change:
                new["WifiBroadcast"] = "1" if change["hidden"] else "0"
            if "security" in change:
                new["WifiAuthmode"], new["WifiWpaencryptionmodes"] = SECURITY[change["security"]]
            if "password" in change:
                new["WifiWpapsk"] = change["password"]
            if "ssid" in change:
                new["WifiSsid"] = change["ssid"]
        updated.append(new)
    return updated


def applied(rows, change):
    if "guest" in change and "enabled" in change["guest"]:
        if guest_summary(rows).get("enabled") is not change["guest"]["enabled"]:
            return False
    family = main_rows(rows) if set(change) - {"guest"} else []
    for row in family:
        if "hidden" in change and hidden_of(row) is not change["hidden"]:
            return False
        if "security" in change and security_of(row) != change["security"]:
            return False
        if "ssid" in change and str(row.get("WifiSsid", "")) != change["ssid"]:
            return False
        if "password" in change:
            stored = row.get("WifiWpapsk")
            if isinstance(stored, str) and stored and not MASKED.fullmatch(stored) and stored != change["password"]:
                return False
    return True


class WifiSettings:
    def __init__(self, router, sleep=time.sleep):
        self.router = router
        self.sleep = sleep

    def read_rows(self):
        return rows_of(self.router.wlan().multi_basic_settings())

    def features(self):
        try:
            return self.router.wlan().wifi_feature_switch()
        except Exception:
            return {}

    def read(self):
        try:
            return summary(self.read_rows(), self.features())
        except HuaweiError:
            raise
        except Exception as error:
            raise HuaweiError("تعذرت قراءة إعدادات الواي فاي من الراوتر.") from error

    def apply(self, change):
        before = self.read()
        validate(change, before["securityModes"])
        if "guest" in change and not before["guest"]["supported"]:
            raise HuaweiError("هذا الراوتر لا يعرض شبكة ضيوف يمكن التحكم بها.")
        try:
            rows = self.read_rows()
            self.router.wlan().set_multi_basic_settings(changed_rows(rows, change))
        except HuaweiError:
            raise
        except Exception as error:
            raise HuaweiError("رفض الراوتر تغيير إعدادات الواي فاي.") from error
        # The router restarts Wi-Fi after saving; read back until it answers.
        for delay in (3, 4, 6, 8, 10):
            self.sleep(delay)
            try:
                rows = self.read_rows()
            except Exception:
                continue
            if applied(rows, change):
                return summary(rows, self.features())
        raise HuaweiError("لم يؤكد الراوتر تطبيق إعدادات الواي فاي.")
