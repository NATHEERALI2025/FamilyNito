import json
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

from familynito_content import (
    ContentFilter, TABLE, clean_entries, dns_configuration, firewall_script,
    resolver_domains, revision, set_name, plan_revision,
)


OWNER = "02:00:00:00:00:12"
CHILD = "02:00:00:00:00:11"
LAN = "br-lan"
WANS = ["wan", "wan6"]
DEVICES = {CHILD: {"addresses": ["192.168.1.53", "fd42::5"]}}


def row(**changes):
    return {"mac": CHILD, "allowDomains": [], "blockDomains": [], "restrictDns": False,
            "blockAll": False, "allowlistOnly": False, **changes}


class KernelFixture:
    def __init__(self):
        self.marker = None
        self.applies = []
        self.fail_next = False

    def run(self, *args, content=None):
        if args == ("dnsmasq", "--version"):
            return "Compile time options: IPv6 nftset"
        if args == ("nft", "-t", "-j", "list", "table", "inet", TABLE):
            if self.marker is None:
                raise subprocess.CalledProcessError(1, args)
            return json.dumps({"nftables": [{"rule": {"comment": self.marker}}]})
        if args == ("nft", "-c", "-f", "-"):
            return ""
        if args == ("nft", "-f", "-"):
            if self.fail_next:
                self.fail_next = False
                raise subprocess.CalledProcessError(1, args)
            self.applies.append(content)
            self.marker = re.search(r'comment "(fn-[0-9a-f]+)"', content).group(1)
            return ""
        raise AssertionError(args)


def mock_resolver(content):
    content.start_resolver = Mock()
    content.resolver = Mock()
    content.resolver.poll.return_value = None


class ContentTests(unittest.TestCase):
    def test_forward_and_dns_rules_apply_to_one_mac_and_both_ip_families(self):
        policy = row(blockAll=True, allowlistOnly=True, allowDomains=["school.example.org"],
                     blockDomains=["video.example.net"], restrictDns=True)
        script = firewall_script([policy], LAN, WANS, DEVICES, None)
        self.assertIn(f'ether saddr {{ {CHILD} }} meta l4proto {{ tcp, udp }} th dport 53 redirect to :5354', script)
        self.assertIn(f"ether saddr {CHILD} meta l4proto {{ tcp, udp }} th dport 853 counter drop", script)
        self.assertNotIn(OWNER, script)
        for family, checked in ((4, "ip"), (6, "ip6")):
            blocked, allowed = set_name("video.example.net", family), set_name("school.example.org", family)
            self.assertIn(f"type ipv{family}_addr", script)
            self.assertIn(f"{checked} daddr @{blocked} counter drop", script)
            self.assertIn(f"{checked} daddr @{allowed} counter accept", script)
            self.assertLess(script.index(f"{checked} daddr @{blocked}"), script.index(f"{checked} daddr @{allowed}"))
        self.assertIn("ip daddr { 192.168.1.53 } counter drop", script)
        self.assertIn("ip6 daddr { fd42::5 } counter drop", script)
        dns = dns_configuration(resolver_domains([policy]), LAN)
        self.assertIn("server=127.0.0.1#53", dns)
        self.assertIn(f"nftset=/school.example.org/4#inet#{TABLE}#", dns)

    def test_full_profiles_scope_exceptions_and_drops_to_all_routed_paths(self):
        egress = f'iifname "{LAN}" oifname != "{LAN}" ether saddr {CHILD}'
        ingress = f'iifname != "{LAN}" oifname "{LAN}"'
        for option in ("blockAll", "allowlistOnly"):
            with self.subTest(option=option):
                policy = row(allowDomains=["safe.example.com", "school.example.org"],
                             essentialDomains=["safe.example.com"], blockDomains=["example.com"],
                             restrictDns=True, **{option: True})
                script = firewall_script([policy], LAN, WANS, DEVICES, None)
                self.assertIn(f"{egress} meta l4proto {{ tcp, udp }} th dport 853 counter drop", script)
                self.assertIn(f"{egress} counter drop", script)
                self.assertNotIn('"wan"', script)
                for version, family, address in ((4, "ip", "192.168.1.53"), (6, "ip6", "fd42::5")):
                    destination = f"{ingress} {family} daddr {{ {address} }}"
                    self.assertIn(f"{destination} counter drop", script)
                    for domain, verdict in (("safe.example.com", "accept"), ("school.example.org", "accept"), ("example.com", "drop")):
                        domain_set = set_name(domain, version)
                        self.assertIn(f"{egress} {family} daddr @{domain_set} counter {verdict}", script)
                        self.assertIn(f"{destination} {family} saddr @{domain_set} counter {verdict}", script)

    def test_partial_content_rules_retain_wan_scope(self):
        policy = row(blockDomains=["video.example.net"], restrictDns=True)
        script = firewall_script([policy], LAN, WANS, DEVICES, None)
        egress = f'iifname "{LAN}" oifname {{ "wan", "wan6" }} ether saddr {CHILD}'
        ingress = f'iifname {{ "wan", "wan6" }} oifname "{LAN}"'
        self.assertNotIn('!=', script)
        self.assertIn(f"{egress} ip daddr @{set_name('video.example.net', 4)} counter drop", script)
        self.assertIn(f"{ingress} ip6 daddr {{ fd42::5 }} ip6 saddr @{set_name('video.example.net', 6)} counter drop", script)
        self.assertNotIn(f"{egress} counter drop", script)

    def test_unsafe_values_are_rejected_and_normalized_revision_matches_bridge(self):
        with self.assertRaises(ValueError):
            clean_entries({"policies": [row(blockDomains=["video.example.net/4#overwrite"])]})
        with self.assertRaises(ValueError):
            clean_entries({"policies": [row(), row()]})
        with self.assertRaises(ValueError):
            firewall_script([row()], 'br-lan" accept', WANS, DEVICES, None)
        with self.assertRaises(ValueError):
            firewall_script([row()], LAN, [], DEVICES, None)
        clean = clean_entries({"policies": [row(allowDomains=["school.example.org", "school.example.org"])]})
        self.assertEqual(clean[0]["allowDomains"], ["school.example.org"])
        self.assertEqual(revision([]), "cd59036f92de48974d69907bc470ba06f9a27cbf83dea3582fc895678fca4164")

    def test_apply_rejects_protected_devices_and_reports_readback_after_restore(self):
        fixture = KernelFixture()
        with tempfile.TemporaryDirectory() as state_dir, patch("familynito_content.shutil.which", return_value="dnsmasq"):
            path = Path(state_dir) / "content.json"
            persist = lambda filename, body: filename.write_text(json.dumps(body), encoding="utf-8")
            content = ContentFilter({"protectedMacs": [OWNER]}, path, fixture.run, persist)
            mock_resolver(content)
            content.sync(LAN, WANS, DEVICES)
            self.assertTrue(content.status()["ready"])
            with self.assertRaises(PermissionError):
                content.update({"policies": [row(mac=OWNER, blockAll=True)]})
            with self.assertRaises(PermissionError):
                content.update({"policies": [row(mac="02:00:00:00:00:66", blockAll=True)]})
            policy = row(blockAll=True)
            content.update({"policies": [policy]})
            self.assertEqual(content.status()["revision"], revision([policy]))
            self.assertEqual(json.loads(path.read_text()), {"policies": [policy]})
            content.sync(LAN, WANS, {})
            self.assertEqual(content.status()["revision"], revision([policy]))
            fixture.fail_next = True
            with self.assertRaises(OSError):
                content.update({"policies": []})
            self.assertEqual(content.status()["revision"], revision([policy]))
            fixture.marker = None
            self.assertEqual(content.status()["ready"], False)
            self.assertIsNone(content.status()["revision"])

    def test_resolver_failure_prevents_reporting_policy_as_applied(self):
        fixture = KernelFixture()
        with tempfile.TemporaryDirectory() as state_dir, patch("familynito_content.shutil.which", return_value="dnsmasq"):
            path = Path(state_dir) / "content.json"
            content = ContentFilter({"protectedMacs": [OWNER]}, path, fixture.run, Mock())
            mock_resolver(content)
            content.sync(LAN, WANS, DEVICES)
            content.start_resolver.side_effect = [RuntimeError("resolver probe failed"), None]
            with self.assertRaises(OSError):
                content.update({"policies": [row(blockDomains=["video.example.net"])]})
            self.assertEqual(content.status()["revision"], revision([]))

    def test_timed_allowance_reverts_on_router_without_controller_and_survives_restart(self):
        fixture = KernelFixture()
        now = [1_800_000_000]
        with tempfile.TemporaryDirectory() as state_dir, patch("familynito_content.shutil.which", return_value="dnsmasq"):
            path = Path(state_dir) / "content.json"
            persist = lambda filename, body: filename.write_text(json.dumps(body), encoding="utf-8")
            config = {"protectedMacs": [OWNER]}
            content = ContentFilter(config, path, fixture.run, persist, clock=lambda: now[0])
            mock_resolver(content)
            content.sync(LAN, WANS, DEVICES)
            fallback = row(blockAll=True)
            plan = {"policies": [], "expirations": [{"mac": CHILD, "fallback": fallback,
                    "startsAt": now[0] * 1000, "expiresAt": (now[0] + 60) * 1000}]}
            content.update({"policies": [fallback]})
            content.update(plan)
            self.assertEqual(content.status()["revision"], revision([]))
            self.assertEqual(content.status()["planRevision"], plan_revision(plan))
            self.assertEqual(json.loads(path.read_text()), plan)
            now[0] += 60
            # Simulate the router process restarting while the computer is unavailable.
            restarted = ContentFilter(config, path, fixture.run, persist, clock=lambda: now[0])
            mock_resolver(restarted)
            restarted.sync(LAN, WANS, DEVICES)
            self.assertEqual(restarted.status()["revision"], revision([fallback]))
            self.assertEqual(json.loads(path.read_text()), {"policies": [fallback]})
            now[0] -= 30
            restarted.sync(LAN, WANS, DEVICES)
            self.assertEqual(restarted.status()["revision"], revision([fallback]))

    def test_narrow_essential_override_precedes_deny_and_education_allow_follows_it(self):
        policy = row(allowlistOnly=True, allowDomains=["safe.example.com", "school.example.org"],
                     essentialDomains=["safe.example.com"],
                     blockDomains=["example.com", "video.school.example.org"])
        script = firewall_script([policy], LAN, WANS, DEVICES, None)
        for version, family in ((4, "ip"), (6, "ip6")):
            safety = f"{family} daddr @{set_name('safe.example.com', version)} counter accept"
            parent = f"{family} daddr @{set_name('example.com', version)} counter drop"
            denied = f"{family} daddr @{set_name('video.school.example.org', version)} counter drop"
            school = f"{family} daddr @{set_name('school.example.org', version)} counter accept"
            self.assertLess(script.index(safety), script.index(parent))
            self.assertLess(script.index(denied), script.index(school))


if __name__ == "__main__":
    unittest.main()
