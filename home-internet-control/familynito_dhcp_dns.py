"""Point the router's DHCP DNS at the FamilyNito computer, and put it back.

The router keeps broadcasting Wi-Fi as before; only the DNS server it hands to
devices changes. The router itself stays the secondary DNS so devices still
reach the internet if the FamilyNito computer is switched off unexpectedly.
"""

import ipaddress
import time

from huawei_b315 import HuaweiError


def summary(settings):
    return {
        "routerAddress": str(settings.dhcp_ip_address or "")[:15],
        "manual": settings.dns_status is False,
        "primary": str(settings.primary_dns or "")[:15],
        "secondary": str(settings.secondary_dns or "")[:15],
    }


def lan_of(settings):
    try:
        return ipaddress.ip_network(f"{settings.dhcp_ip_address}/{settings.dhcp_lan_netmask}", strict=False)
    except ValueError as error:
        raise HuaweiError("صيغة إعدادات DHCP في هذا الراوتر غير مدعومة.") from error


def validate(change, settings):
    if not isinstance(change, dict) or not change:
        raise ValueError("Invalid DNS change")
    if set(change) == {"automatic"} and change["automatic"] is True:
        return
    if set(change) != {"primary", "secondary"}:
        raise ValueError("Invalid DNS change")
    lan = lan_of(settings)
    for key in ("primary", "secondary"):
        try:
            address = ipaddress.ip_address(change[key])
        except (TypeError, ValueError) as error:
            raise ValueError("Invalid DNS address") from error
        if address.version != 4 or address not in lan:
            raise ValueError("DNS address outside the home network")


class DhcpDns:
    def __init__(self, router, sleep=time.sleep):
        self.router = router
        self.sleep = sleep

    def settings(self):
        try:
            return self.router.dhcp().settings()
        except HuaweiError:
            raise
        except Exception as error:
            raise HuaweiError("تعذرت قراءة إعدادات DHCP من الراوتر.") from error

    def read(self):
        return summary(self.settings())

    def apply(self, change):
        settings = self.settings()
        validate(change, settings)
        if change.get("automatic"):
            settings.dns_status = True
        else:
            settings.dns_status = False
            settings.primary_dns = change["primary"]
            settings.secondary_dns = change["secondary"]
        try:
            self.router.dhcp().set_settings(settings)
        except Exception as error:
            raise HuaweiError("رفض الراوتر تغيير DNS في إعدادات DHCP.") from error
        for delay in (1, 2, 3, 5):
            self.sleep(delay)
            try:
                result = self.read()
            except Exception:
                continue
            if change.get("automatic"):
                if not result["manual"]:
                    return result
            elif result["manual"] and result["primary"] == change["primary"]:
                return result
        raise HuaweiError("لم يؤكد الراوتر تغيير DNS. افتح صفحة إدارته وتحقق من إعدادات DHCP.")
