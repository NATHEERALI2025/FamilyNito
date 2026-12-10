import json
import subprocess
import unittest
from types import SimpleNamespace

from control import PhoneHandler, WifiPresence


PHONE = "02:00:00:00:00:11"
TABLET = "02:00:00:00:00:AA"
UNASSOCIATED = "02:00:00:00:00:13"
OTHER_AP = "02:00:00:00:00:14"
TIME = 1796320000


def point(name, network=("lan",), mode="ap"):
    return {"ifname": name, "config": {"mode": mode, "network": list(network), "key": "not exported"}}


def radio(*points, up=True, pending=False, disabled=False):
    return {"up": up, "pending": pending, "disabled": disabled, "interfaces": list(points)}


class WirelessFixture:
    def __init__(self):
        self.monotonic = 200
        self.epoch = TIME
        self.topology = {
            "radio0": radio(point("phy0-ap0"), point("phy0-ap1", ("guest",))),
            "radio1": radio(point("phy1-ap0"), point("phy1-sta0", mode="sta")),
            "radio2": radio(point("phy2-ap0"), up=False, disabled=True),
        }
        self.reports = {
            "phy0-ap0": {PHONE: {"assoc": True}, UNASSOCIATED: {"auth": True, "assoc": False}},
            "phy1-ap0": {PHONE: {"assoc": True}, TABLET: {"assoc": True, "signal": -40}},
            "phy0-ap1": {OTHER_AP: {"assoc": True}},
        }
        self.visits = []
        self.failure = None
        self.change_during_scan = None
        self.watch = WifiPresence(self.run, lambda: self.monotonic, lambda: self.epoch)

    def run(self, *args):
        self.visits.append(args)
        route = args[-2:]
        if route == ("network.wireless", "status"):
            return json.dumps(self.topology)
        hostapd, method = route
        if not hostapd.startswith("hostapd.") or method != "get_clients":
            raise AssertionError(args)
        interface = hostapd.split(".", 1)[1]
        if interface == self.failure:
            raise subprocess.CalledProcessError(1, args, stderr="command failed")
        if self.change_during_scan:
            mutate = self.change_during_scan
            self.change_during_scan = None
            mutate()
        return json.dumps({"clients": self.reports[interface]})

    def wait(self, seconds):
        self.monotonic += seconds
        self.epoch += seconds


class WifiPresenceTests(unittest.TestCase):
    def test_aggregates_associated_stations_on_all_lan_access_points(self):
        f = WirelessFixture()
        f.watch.refresh()
        self.assertEqual(f.watch.status(), {
            "version": 1, "configured": True, "ready": True, "capturedAt": TIME * 1000,
            "associatedMacs": [PHONE, TABLET.lower()],
        })
        commands = [entry[-2:] for entry in f.visits]
        self.assertEqual(commands, [
            ("network.wireless", "status"), ("hostapd.phy0-ap0", "get_clients"),
            ("hostapd.phy1-ap0", "get_clients"), ("network.wireless", "status"),
        ])
        f.wait(2)
        f.watch.refresh()
        self.assertEqual(len(f.visits), 4)
        self.assertEqual(f.watch.status()["capturedAt"], TIME * 1000)
        f.wait(10)
        self.assertEqual(f.watch.status()["associatedMacs"], [])
        self.assertFalse(f.watch.status()["ready"])
        self.assertIsNone(f.watch.status()["capturedAt"])

    def test_fails_to_unknown_after_partial_or_unverified_association(self):
        f = WirelessFixture()
        f.watch.refresh()
        self.assertTrue(f.watch.status()["ready"])
        f.wait(5)
        f.failure = "phy1-ap0"
        f.watch.refresh()
        self.assertTrue(f.watch.status()["configured"])
        self.assertFalse(f.watch.status()["ready"])
        self.assertEqual(f.watch.status()["associatedMacs"], [])
        f.wait(5)
        f.failure = None
        f.reports["phy1-ap0"][TABLET]["assoc"] = 1
        f.watch.refresh()
        self.assertFalse(f.watch.status()["ready"])

    def test_roaming_is_deduplicated_and_topology_changes_are_unverified(self):
        f = WirelessFixture()
        f.change_during_scan = lambda: setattr(f, "topology", {"radio1": f.topology["radio1"]})
        f.watch.refresh()
        self.assertFalse(f.watch.status()["ready"])
        f.wait(5)
        f.watch.refresh()
        self.assertEqual(f.watch.status()["associatedMacs"], [PHONE, TABLET.lower()])

    def test_configured_down_ap_and_guest_only_are_unknown_but_verified_empty_is_valid(self):
        f = WirelessFixture()
        f.topology = {"radio0": radio(point("phy0-ap1", ("guest",))),
                      "radio1": radio(point("phy1-ap0"), up=False)}
        f.watch.refresh()
        self.assertTrue(f.watch.status()["configured"])
        self.assertFalse(f.watch.status()["ready"])
        self.assertFalse(any(args[-1] == "get_clients" for args in f.visits))
        f.wait(5)
        f.topology = {"radio0": f.topology["radio0"]}
        f.watch.refresh()
        self.assertFalse(f.watch.status()["configured"])
        f.wait(5)
        f.topology = {"radio1": radio(point("phy1-ap0"))}
        f.reports["phy1-ap0"] = {}
        f.watch.refresh()
        self.assertTrue(f.watch.status()["ready"])
        self.assertEqual(f.watch.status()["associatedMacs"], [])

    def test_station_metadata_is_only_in_admin_response(self):
        handler = PhoneHandler.__new__(PhoneHandler)
        snapshot = {"wifiPresence": {"version": 1, "associatedMacs": [PHONE]}}
        handler.server = SimpleNamespace(controller=SimpleNamespace(state=lambda: snapshot, phone_digest=None))
        self.assertEqual(handler.state_payload(False)["wifiPresence"], snapshot["wifiPresence"])
        self.assertNotIn("wifiPresence", handler.state_payload(True))


if __name__ == "__main__":
    unittest.main()
