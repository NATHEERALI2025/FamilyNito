import unittest

from familynito_wifi import WifiSettings, changed_rows, summary, validate
from huawei_b315 import HuaweiError


def row(index, ssid, auth="WPA2-PSK", broadcast="0", guest="0", psk="old-password"):
    return {"Index": index, "WifiEnable": "1", "WifiSsid": ssid, "WifiBroadcast": broadcast,
            "WifiAuthmode": auth, "WifiWpaencryptionmodes": "AES", "WifiWpapsk": psk,
            "wifiisguestnetwork": guest, "WifiMac": "AA", "Extra": "keep"}


class FakeWlan:
    def __init__(self, rows, features=None, accept=True):
        self.rows, self.features, self.accept, self.posted = rows, features or {}, accept, None

    def multi_basic_settings(self):
        return {"Ssids": {"Ssid": [dict(r) for r in self.rows]}}

    def wifi_feature_switch(self):
        return self.features

    def set_multi_basic_settings(self, rows):
        self.posted = rows
        if self.accept:
            self.rows = [dict(r) for r in rows]


class FakeRouter:
    def __init__(self, wlan):
        self._wlan = wlan

    def wlan(self):
        return self._wlan


class WifiTests(unittest.TestCase):
    def test_summary_lists_family_networks_and_hides_guest(self):
        rows = [row("0", "Home"), row("1", "Home-5G"), row("2", "Guest", guest="1")]
        result = summary(rows, {})
        self.assertEqual([n["ssid"] for n in result["networks"]], ["Home", "Home-5G"])
        self.assertEqual(result["securityModes"], ["wpa2"])
        self.assertIs(result["networks"][0]["hidden"], False)
        self.assertNotIn("old-password", repr(result))

    def test_guest_network_toggle_and_password_touch_only_guest_rows(self):
        rows = [row("0", "Home"), row("2", "Guest", guest="1", auth="OPEN")]
        rows[1]["WifiEnable"] = "0"
        self.assertEqual(summary(rows, {})["guest"], {"supported": True, "enabled": False, "ssid": "Guest", "security": "open"})
        out = changed_rows(rows, {"guest": {"enabled": True, "password": "guest-pass-9"}})
        self.assertEqual(out[0], rows[0])
        self.assertEqual(out[1]["WifiEnable"], "1")
        self.assertEqual(out[1]["WifiWpapsk"], "guest-pass-9")
        self.assertEqual(out[1]["WifiAuthmode"], "WPA2-PSK")
        with self.assertRaises(ValueError):
            validate({"guest": {"enabled": "yes"}}, ["wpa2"])
        wlan = FakeWlan(rows)
        result = WifiSettings(FakeRouter(wlan), sleep=lambda _: None).apply({"guest": {"enabled": True}})
        self.assertIs(result["guest"]["enabled"], True)
        self.assertEqual(summary([row("0", "Home")], {})["guest"], {"supported": False})
        with self.assertRaises(HuaweiError):
            WifiSettings(FakeRouter(FakeWlan([row("0", "Home")])), sleep=lambda _: None).apply({"guest": {"enabled": True}})

    def test_wpa3_offered_only_when_supported(self):
        self.assertEqual(summary([row("0", "Home")], {"wifiwpa3enable": "1"})["strongest"], "wpa3")

    def test_change_keeps_other_fields_and_guest_network(self):
        rows = [row("0", "Home"), row("2", "Guest", guest="1")]
        out = changed_rows(rows, {"hidden": True, "password": "new-password-1"})
        self.assertEqual(out[0]["WifiBroadcast"], "1")
        self.assertEqual(out[0]["WifiWpapsk"], "new-password-1")
        self.assertEqual(out[0]["Extra"], "keep")
        self.assertEqual(out[1], rows[1])

    def test_validation_rejects_short_password_and_unknown_mode(self):
        with self.assertRaises(ValueError):
            validate({"password": "short"}, ["wpa2"])
        with self.assertRaises(ValueError):
            validate({"security": "wpa3"}, ["wpa2"])
        for bad in ("", " Home", "x" * 33, "بيتنا"):
            with self.assertRaises(ValueError):
                validate({"ssid": bad}, ["wpa2"])
        validate({"ssid": "Bait-Nito 2026"}, ["wpa2"])

    def test_ssid_change_renames_family_networks_only(self):
        rows = [row("0", "Home"), row("1", "Home-5G"), row("2", "Guest", guest="1")]
        out = changed_rows(rows, {"ssid": "FamilyNito"})
        self.assertEqual([r["WifiSsid"] for r in out], ["FamilyNito", "FamilyNito", "Guest"])
        wlan = FakeWlan(rows)
        result = WifiSettings(FakeRouter(wlan), sleep=lambda s: None).apply({"ssid": "FamilyNito"})
        self.assertEqual(result["networks"][0]["ssid"], "FamilyNito")

    def test_apply_verifies_read_back(self):
        wlan = FakeWlan([row("0", "Home")])
        result = WifiSettings(FakeRouter(wlan), sleep=lambda s: None).apply({"hidden": True, "security": "wpa2"})
        self.assertIs(result["networks"][0]["hidden"], True)

    def test_apply_reports_router_ignoring_change(self):
        wlan = FakeWlan([row("0", "Home")], accept=False)
        with self.assertRaises(HuaweiError):
            WifiSettings(FakeRouter(wlan), sleep=lambda s: None).apply({"hidden": True})


if __name__ == "__main__":
    unittest.main()
