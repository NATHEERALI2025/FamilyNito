"""Optional DNS-to-nftables policy backend for the OpenWrt LAN."""

import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import struct
import subprocess
import time


TABLE = "familynito_content"
DNS_PORT = 5354
MAX_DEVICES = 128
MAX_DOMAINS = 240
MAX_DOMAIN_ASSIGNMENTS = 1024
MAC = re.compile(r"[0-9a-f]{2}(?::[0-9a-f]{2}){5}")
DNS_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
INTERFACE = re.compile(r"[a-zA-Z0-9_.-]{1,15}")
POLICY_KEYS = {"mac", "blockAll", "allowlistOnly", "allowDomains", "blockDomains", "restrictDns"}
PROOF_NAME = "familynito-resolver.invalid"
MAX_ALLOWANCE_MS = 120 * 60 * 1000
CLOCK_SKEW_MS = 30_000


def valid_mac(value):
    return (isinstance(value, str) and MAC.fullmatch(value)
            and value != "00:00:00:00:00:00" and int(value[:2], 16) & 1 == 0)


def valid_domain(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 253:
        return False
    labels = value.split(".")
    return (len(labels) >= 2 and all(DNS_LABEL.fullmatch(label) for label in labels)
            and bool(re.search(r"[a-z]", labels[-1])))


def clean_entries(payload):
    if not isinstance(payload, dict) or set(payload) != {"policies"} or not isinstance(payload["policies"], list):
        raise ValueError("سياسة أجهزة FamilyNito غير صالحة.")
    if len(payload["policies"]) > MAX_DEVICES:
        raise ValueError("تجاوزت السياسة عدد الأجهزة المسموح.")
    result, seen, domains = [], set(), set()
    assignments = 0
    for row in payload["policies"]:
        if not isinstance(row, dict) or set(row) - {"essentialDomains"} != POLICY_KEYS:
            raise ValueError("حقول سياسة الجهاز غير صالحة.")
        mac = row["mac"]
        if not valid_mac(mac) or mac in seen:
            raise ValueError("معرّف الجهاز غير صالح أو مكرر.")
        seen.add(mac)
        if any(type(row[name]) is not bool for name in ("blockAll", "allowlistOnly", "restrictDns")):
            raise ValueError("مفتاح سياسة الجهاز غير صالح.")
        entry = dict(row)
        for name in ("allowDomains", "blockDomains"):
            value = row[name]
            if not isinstance(value, list) or len(value) > MAX_DOMAINS or not all(map(valid_domain, value)):
                raise ValueError("قائمة النطاقات غير صالحة.")
            entry[name] = sorted(set(value))
            assignments += len(entry[name])
            domains.update(value)
        essential = row.get("essentialDomains", [])
        if not isinstance(essential, list) or not all(map(valid_domain, essential)) or len(essential) > MAX_DOMAINS:
            raise ValueError("قائمة استثناءات النطاقات غير صالحة.")
        if not set(essential).issubset(entry["allowDomains"]):
            raise ValueError("استثناء ضروري غير مدرج ضمن النطاقات المسموح بها.")
        entry.pop("essentialDomains", None)
        if essential:
            entry["essentialDomains"] = sorted(set(essential))
        result.append(entry)
    if len(domains) > MAX_DOMAINS or assignments > MAX_DOMAIN_ASSIGNMENTS:
        raise ValueError("تجاوزت السياسة عدد النطاقات المسموح.")
    return sorted(result, key=lambda item: item["mac"])


def plan_revision(plan):
    canonical = json.dumps(plan, sort_keys=True, ensure_ascii=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("ascii")).hexdigest()


def revision(policies):
    return plan_revision({"policies": policies})


def clean_plan(payload):
    if not isinstance(payload, dict) or set(payload) - {"expirations"} != {"policies"}:
        raise ValueError("خطة FamilyNito غير صالحة.")
    policies = clean_entries({"policies": payload["policies"]})
    entries = payload.get("expirations", [])
    if not isinstance(entries, list) or len(entries) > MAX_DEVICES:
        raise ValueError("قائمة انتهاء السماح غير صالحة.")
    expirations = {}
    for row in entries:
        if not isinstance(row, dict) or set(row) != {"mac", "startsAt", "expiresAt", "fallback"}:
            raise ValueError("حقول انتهاء السماح غير صالحة.")
        mac, start, end = row["mac"], row["startsAt"], row["expiresAt"]
        if (not valid_mac(mac) or mac in expirations or type(start) is not int or type(end) is not int
                or not 0 < start < end <= 2**53 - 1 or end - start > MAX_ALLOWANCE_MS):
            raise ValueError("مدة انتهاء السماح غير صالحة.")
        fallback, = clean_entries({"policies": [row["fallback"]]})
        if fallback["mac"] != mac:
            raise ValueError("جهاز انتهاء السماح غير مطابق.")
        expirations[mac] = {**row, "fallback": fallback}
    plan = {"policies": policies}
    if expirations:
        plan["expirations"] = [expirations[mac] for mac in sorted(expirations)]
        all_rows = [*policies, *(row["fallback"] for row in expirations.values())]
        macs = {row["mac"] for row in all_rows}
        domains = {domain for row in all_rows for key in ("allowDomains", "blockDomains") for domain in row[key]}
        if len(macs) > MAX_DEVICES or len(domains) > MAX_DOMAINS:
            raise ValueError("تجاوزت خطة انتهاء السماح حدود الموصل.")
    return plan


def expire_plan(plan, now):
    rows = {row["mac"]: row for row in plan["policies"]}
    active = []
    for expiration in plan.get("expirations", []):
        if expiration["startsAt"] - CLOCK_SKEW_MS <= now < expiration["expiresAt"]:
            active.append(expiration)
        else:
            rows[expiration["mac"]] = expiration["fallback"]
    result = {"policies": sorted(rows.values(), key=lambda row: row["mac"])}
    if active:
        result["expirations"] = active
    return result


def resolver_domains(policies):
    return sorted({domain for policy in policies for name in ("allowDomains", "blockDomains") for domain in policy[name]})


def set_name(domain, version):
    return f"d{version}_{hashlib.sha256(domain.encode('ascii')).hexdigest()[:24]}"


def token_for(domains):
    return hashlib.sha256("\n".join(domains).encode("ascii")).digest()[:3]


def dns_configuration(domains, lan):
    token = token_for(domains)
    probe = str(ipaddress.IPv4Address(bytes([192]) + token))
    lines = [
        "port=" + str(DNS_PORT), "interface=" + lan, "bind-dynamic", "no-resolv",
        "no-hosts", "cache-size=0", "server=127.0.0.1#53",
        "pid-file=/var/run/familynito-dnsmasq.pid",
        "address=/" + PROOF_NAME + "/" + probe,
    ]
    for domain in domains:
        targets = ",".join(f"{family}#inet#{TABLE}#{set_name(domain, family)}" for family in (4, 6))
        lines.append(f"nftset=/{domain}/{targets}")
    return "\n".join(lines) + "\n"


def dns_probe(name, record_type, record_class, port):
    query_id = secrets.token_bytes(2)
    question = b"".join(bytes([len(label)]) + label.encode("ascii") for label in name.split("."))
    packet = query_id + struct.pack("!HHHHH", 0x0100, 1, 0, 0, 0) + question + b"\0"
    packet += struct.pack("!HH", record_type, record_class)
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as client:
            client.settimeout(0.18)
            client.connect(("127.0.0.1", port))
            client.send(packet)
            answer = client.recv(512)
        if len(answer) >= 12 and answer[:2] == query_id and answer[2] & 0x80:
            return answer
    except OSError:
        pass
    return None


def verify_resolver(domains):
    answer = dns_probe(PROOF_NAME, 1, 1, DNS_PORT)
    expected = bytes([192]) + token_for(domains)
    return answer is not None and answer[3] & 0x0f == 0 and answer[-4:] == expected


def table_rows(run):
    try:
        output = run("nft", "-t", "-j", "list", "table", "inet", TABLE)
    except subprocess.CalledProcessError:
        return None
    return json.loads(output)["nftables"]


def addresses_by_family(devices, mac):
    families = {4: set(), 6: set()}
    for raw in devices.get(mac, {}).get("addresses", []):
        parsed = ipaddress.ip_address(raw)
        families[parsed.version].add(parsed)
    return {family: sorted(values) for family, values in families.items()}


def firewall_script(policies, lan, wans, devices, previous):
    if not isinstance(lan, str) or not INTERFACE.fullmatch(lan) or not wans or any(
            not INTERFACE.fullmatch(item) for item in wans):
        raise ValueError("تعذر تحديد نطاق LAN وWAN لتنفيذ السياسة.")
    lines = []
    prefix = f"inet {TABLE}"
    if previous is None:
        lines.extend((
            f"add table {prefix}",
            f"add chain {prefix} guard {{ type filter hook forward priority -12; policy accept; }}",
            f"add chain {prefix} dns {{ type nat hook prerouting priority -101; policy accept; }}",
        ))
        previous = []
    else:
        lines.extend((f"flush chain {prefix} guard", f"flush chain {prefix} dns"))
    existing = {item["set"]["name"] for item in previous if "set" in item}
    domains = resolver_domains(policies)
    sets = {set_name(domain, family): family for domain in domains for family in (4, 6)}
    for name, family in sorted(sets.items()):
        if name not in existing:
            lines.append(
                f"add set {prefix} {name} {{ type ipv{family}_addr; flags timeout; timeout 1h; size 4096; }}")
    resolver_macs = [row["mac"] for row in policies if row["allowDomains"] or row["blockDomains"] or row["restrictDns"]]
    if resolver_macs:
        mac_list = ", ".join(resolver_macs)
        lines.append(
            f'add rule {prefix} dns iifname "{lan}" ether saddr {{ {mac_list} }} '
            f"meta l4proto {{ tcp, udp }} th dport 53 redirect to :{DNS_PORT}")
    wan = "{ " + ", ".join(f'"{name}"' for name in wans) + " }"
    for row in policies:
        mac = row["mac"]
        routed_restriction = row["blockAll"] or row["allowlistOnly"]
        outside = f'!= "{lan}"' if routed_restriction else wan
        outbound = f'iifname "{lan}" oifname {outside} ether saddr {mac}'
        inbound = f'iifname {outside} oifname "{lan}"'
        if row["restrictDns"]:
            lines.append(f"add rule {prefix} guard {outbound} meta l4proto {{ tcp, udp }} th dport 853 counter drop")
        addresses = addresses_by_family(devices, mac)
        for version, family in ((4, "ip"), (6, "ip6")):
            ips = ", ".join(str(ip) for ip in addresses[version])
            target = f"{inbound} {family} daddr {{ {ips} }}"
            for domain in row.get("essentialDomains", []):
                name = set_name(domain, version)
                lines.append(f"add rule {prefix} guard {outbound} {family} daddr @{name} counter accept")
                if ips:
                    lines.append(f"add rule {prefix} guard {target} {family} saddr @{name} counter accept")
            for domain in row["blockDomains"]:
                name = set_name(domain, version)
                lines.append(f"add rule {prefix} guard {outbound} {family} daddr @{name} counter drop")
                if ips:
                    lines.append(f"add rule {prefix} guard {target} {family} saddr @{name} counter drop")
            if routed_restriction:
                for domain in row["allowDomains"]:
                    if domain in row.get("essentialDomains", []):
                        continue
                    name = set_name(domain, version)
                    lines.append(f"add rule {prefix} guard {outbound} {family} daddr @{name} counter accept")
                    if ips:
                        lines.append(f"add rule {prefix} guard {target} {family} saddr @{name} counter accept")
        if routed_restriction:
            lines.append(f"add rule {prefix} guard {outbound} counter drop")
            for version, family in ((4, "ip"), (6, "ip6")):
                ips = ", ".join(str(ip) for ip in addresses[version])
                if ips:
                    lines.append(f"add rule {prefix} guard {inbound} {family} daddr {{ {ips} }} counter drop")
    marker = "fn-" + revision(policies)[:32]
    lines.append(f'add rule {prefix} guard counter comment "{marker}"')
    for name in sorted(existing - sets.keys()):
        if re.fullmatch(r"d[46]_[0-9a-f]{24}", name):
            lines.append(f"delete set {prefix} {name}")
    return "\n".join(lines) + "\n"


class ContentFilter:
    def __init__(self, config, policies_path, run, persist, clock=time.time):
        if not isinstance(config, dict) or set(config) != {"protectedMacs"} or not isinstance(config["protectedMacs"], list):
            raise ValueError("اضبط قائمة أجهزة الإدارة والطوارئ على الراوتر.")
        if not config["protectedMacs"] or not all(map(valid_mac, config["protectedMacs"])):
            raise ValueError("يلزم عنوان MAC صالح واحد على الأقل لحماية جهاز الإدارة.")
        self.protected = set(config["protectedMacs"])
        self.path = policies_path
        self.run = run
        self.persist = persist
        self.clock = clock
        self.plan = clean_plan(json.loads(self.path.read_text(encoding="utf-8"))) if self.path.exists() else {"policies": []}
        for key in ("policies", "expirations"):
            if key in self.plan:
                self.plan[key] = [row for row in self.plan[key] if row["mac"] not in self.protected]
        if not self.plan.get("expirations"):
            self.plan.pop("expirations", None)
        self.policies = self.plan["policies"]
        self.resolver = None
        self.resolver_key = None
        self.resolver_binary = None
        self.runtime_config = Path("/var/run/familynito-dnsmasq.conf")
        self.verified = False
        self.installed_key = None
        self.topology = None

    def check_prerequisites(self):
        if self.resolver_binary is not None:
            return
        binary = shutil.which("dnsmasq")
        if not binary or not re.search(r"(?<!\S)nftset(?!\S)", self.run(binary, "--version")):
            raise RuntimeError("يتطلب تنفيذ قواعد FamilyNito نسخة dnsmasq المزوّدة بـ nftset.")
        self.resolver_binary = binary

    def stop_resolver(self):
        if self.resolver is not None:
            self.resolver.terminate()
            try:
                self.resolver.wait(timeout=1)
            except subprocess.TimeoutExpired:
                self.resolver.kill()
                self.resolver.wait(timeout=1)
            self.resolver = None
        self.resolver_key = None

    def close(self):
        self.stop_resolver()
        if self.installed_key is not None:
            try:
                self.run("nft", "delete", "table", "inet", TABLE)
            except (OSError, subprocess.SubprocessError):
                pass

    def start_resolver(self, domains, lan):
        key = (tuple(domains), lan)
        if dns_probe("version.bind", 16, 3, 53) is None:
            raise RuntimeError("لم يستجب محلّل الراوتر الأساسي على المنفذ 53.")
        if self.resolver_key == key and self.resolver and self.resolver.poll() is None:
            if verify_resolver(domains):
                return
        self.stop_resolver()
        config = dns_configuration(domains, lan)
        fd = os.open(self.runtime_config, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w", encoding="ascii") as stream:
            stream.write(config)
        self.run(self.resolver_binary, "--test", f"--conf-file={self.runtime_config}")
        self.resolver = subprocess.Popen(
            [self.resolver_binary, "--keep-in-foreground", "--user=root", f"--conf-file={self.runtime_config}"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline and self.resolver.poll() is None:
            if verify_resolver(domains):
                self.resolver_key = key
                return
            time.sleep(0.05)
        self.stop_resolver()
        raise RuntimeError("لم يستجب محلّل FamilyNito المحلي.")

    def status(self):
        valid = self.verified and self.installed_key is not None
        if valid:
            try:
                marker = "fn-" + revision(self.policies)[:32]
                rows = table_rows(self.run) or []
                valid = any(item.get("rule", {}).get("comment") == marker for item in rows)
                if valid:
                    valid = self.resolver is not None and self.resolver.poll() is None
            except (OSError, KeyError, ValueError, subprocess.SubprocessError):
                valid = False
        return {"version": 1, "ready": valid, "revision": revision(self.policies) if valid else None,
                "autonomousExpiry": True, "planRevision": plan_revision(self.plan) if valid else None}

    def apply(self, policies, lan, wans, devices):
        self.check_prerequisites()
        previous = table_rows(self.run)
        script = firewall_script(policies, lan, wans, devices, previous)
        key = (revision(policies), lan, tuple(wans), tuple(
            (row["mac"], tuple(sorted(devices.get(row["mac"], {}).get("addresses", [])))) for row in policies))
        if self.installed_key == key and self.status()["ready"]:
            return
        self.run("nft", "-c", "-f", "-", content=script)
        self.start_resolver(resolver_domains(policies), lan)
        self.run("nft", "-f", "-", content=script)
        self.installed_key = key
        self.verified = True

    def sync(self, lan, wans, devices):
        self.topology = (lan, wans, devices)
        try:
            active = expire_plan(self.plan, int(self.clock() * 1000))
            self.apply(active["policies"], *self.topology)
            self.policies = active["policies"]
            if active != self.plan:
                self.persist(self.path, active)
                self.plan = active
        except (OSError, ValueError, RuntimeError, KeyError, subprocess.SubprocessError):
            self.verified = False

    def update(self, payload):
        plan = expire_plan(clean_plan(payload), int(self.clock() * 1000))
        rows = plan["policies"]
        if self.topology is None or not self.status()["ready"]:
            raise PermissionError("موصل فلترة OpenWrt لم يؤكد الجاهزية.")
        previous = expire_plan(self.plan, int(self.clock() * 1000))
        targets = [*rows, *plan.get("expirations", [])]
        registered = set(self.topology[2]) | {row["mac"] for row in self.policies + self.plan.get("expirations", [])}
        if any(row["mac"] not in registered or row["mac"] in self.protected for row in targets):
            raise PermissionError("أحد الأجهزة محمي أو لم يتعرّف إليه OpenWrt.")
        try:
            # The restrictive fallback must be durable before opening access.
            self.persist(self.path, plan)
            self.apply(rows, *self.topology)
            self.plan = plan
            self.policies = rows
            if not self.status()["ready"]:
                raise RuntimeError("تعذر تأكيد قواعد FamilyNito بعد حفظها.")
        except (OSError, ValueError, RuntimeError, KeyError, subprocess.SubprocessError) as error:
            self.verified = False
            self.plan = previous
            self.policies = previous["policies"]
            try:
                self.apply(self.policies, *self.topology)
                self.persist(self.path, previous)
            except (OSError, ValueError, RuntimeError, KeyError, subprocess.SubprocessError):
                self.verified = False
            raise OSError("تعذر تنفيذ قواعد FamilyNito والتحقق منها.") from error
