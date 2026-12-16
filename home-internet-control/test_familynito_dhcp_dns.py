import unittest
from dataclasses import dataclass

from familynito_dhcp_dns import DhcpDns, validate
from huawei_b315 import HuaweiError


@dataclass
class Settings:
    dhcp_ip_address: str = "192.168.1.1"
    dhcp_lan_netmask: str = "255.255.255.0"
    dns_status: bool = True
    primary_dns: str = ""
    secondary_dns: str = ""


class FakeDhcp:
    def __init__(self, accept=True):
        self.current, self.accept, self.posted = Settings(), accept, None

    def settings(self):
        return Settings(**vars(self.current))

    def set_settings(self, settings):
        self.posted = settings
        if self.accept:
            self.current = Settings(**vars(settings))


class FakeRouter:
    def __init__(self, dhcp):
        self._dhcp = dhcp

    def dhcp(self):
        return self._dhcp


class DhcpDnsTests(unittest.TestCase):
    def test_points_dns_at_computer_then_back_to_automatic(self):
        dhcp = FakeDhcp()
        dns = DhcpDns(FakeRouter(dhcp), sleep=lambda _: None)
        self.assertEqual(dns.read(), {"routerAddress": "192.168.1.1", "manual": False, "primary": "", "secondary": ""})
        result = dns.apply({"primary": "192.168.1.141", "secondary": "192.168.1.1"})
        self.assertEqual(result, {"routerAddress": "192.168.1.1", "manual": True, "primary": "192.168.1.141", "secondary": "192.168.1.1"})
        self.assertEqual(dhcp.current.dhcp_lan_netmask, "255.255.255.0")
        self.assertIs(dns.apply({"automatic": True})["manual"], False)

    def test_rejects_addresses_outside_home_network_and_unconfirmed_changes(self):
        with self.assertRaises(ValueError):
            validate({"primary": "8.8.8.8", "secondary": "192.168.1.1"}, Settings())
        with self.assertRaises(ValueError):
            validate({"primary": "192.168.1.141"}, Settings())
        with self.assertRaises(HuaweiError):
            DhcpDns(FakeRouter(FakeDhcp(accept=False)), sleep=lambda _: None).apply({"primary": "192.168.1.141", "secondary": "192.168.1.1"})


if __name__ == "__main__":
    unittest.main()
