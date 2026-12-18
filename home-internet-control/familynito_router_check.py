"""Validate a recognized router session and count readable devices."""

from contextlib import suppress
import ipaddress
import json
import logging
import sys

from huawei_ax3 import HuaweiAX3Router
from huawei_b315 import B535Router, H138Router, HuaweiB315, HuaweiLteRouter, RouterIdentityError, RouterLoginError


ADAPTERS = {"B315s-936": HuaweiB315, "H138-380": H138Router, B535Router.model_id: B535Router, HuaweiLteRouter.model_id: HuaweiLteRouter, HuaweiAX3Router.model_id: HuaweiAX3Router}
LOCAL_NETWORKS = tuple(map(ipaddress.IPv4Network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
FIELDS = {"address", "model", "localAddress", "username", "password"}
MAX_INPUT = 4096


def valid_address(value):
    if not isinstance(value, str):
        return False
    try:
        address = ipaddress.IPv4Address(value)
    except ValueError:
        return False
    return any(address in network for network in LOCAL_NETWORKS)


def valid_text(value, length):
    return isinstance(value, str) and 0 < len(value) <= length and all(
        ord(character) >= 32 and character != "\x7f" for character in value)


def verify(payload, adapters=None):
    if not isinstance(payload, dict) or set(payload) != FIELDS:
        return {"ok": False, "code": "invalidInput"}
    address, selected, local = (payload[key] for key in ("address", "model", "localAddress"))
    user, password = payload["username"], payload["password"]
    if (not valid_address(address) or not valid_address(local) or address == local
            or not isinstance(selected, str) or selected not in ADAPTERS
            or not valid_text(user, 64) or not user.strip() or not valid_text(password, 256)):
        return {"ok": False, "code": "invalidInput"}
    adapter_type = (ADAPTERS if adapters is None else adapters)[selected]
    # This worker only reads a snapshot, so it does not target any physical device.
    router = adapter_type(address, user, password, "02:00:00:00:00:01", local_address=local)
    def result(data):
        report = getattr(router, "report", None)
        if callable(report):
            with suppress(Exception):
                data["steps"] = report()[:24]
        return data

    try:
        devices = router.snapshot()
        if not isinstance(devices, dict) or len(devices) > 4096:
            return result({"ok": False, "code": "unavailable"})
        return result({"ok": True, "model": selected, "deviceCount": len(devices)})
    except RouterIdentityError:
        return result({"ok": False, "code": "identityMismatch"})
    except RouterLoginError as error:
        code = "loginFailed" if error.router_code in {108001, 108002, 108006} else "unavailable"
        return result({"ok": False, "code": code})
    except Exception:
        return result({"ok": False, "code": "unavailable"})
    finally:
        close = getattr(router, "close", None)
        if callable(close):
            with suppress(Exception):
                close()
        connection = getattr(router, "connection", None)
        session = getattr(router, "session", None)
        if connection:
            with suppress(Exception):
                connection.close()
        if session:
            with suppress(Exception):
                session.close()


def main():
    # The vendor client has debug messages containing credentials. Keep worker output machine-only.
    logging.disable(logging.CRITICAL)
    line = sys.stdin.buffer.readline(MAX_INPUT + 1)
    try:
        result = verify(json.loads(line)) if len(line) <= MAX_INPUT else {"ok": False, "code": "invalidInput"}
    except (ValueError, UnicodeError):
        result = {"ok": False, "code": "invalidInput"}
    except Exception:
        result = {"ok": False, "code": "unavailable"}
    print(json.dumps(result, ensure_ascii=True), flush=True)


if __name__ == "__main__":
    main()
