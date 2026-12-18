"""Manual Wi-Fi access control for the Huawei B315s-936."""

import ipaddress
import re
import contextlib
import time

from control import MAC


MODEL = "B315s-936"
SLOT = re.compile(r"WifiMacFilterMac([0-9]{1,2})")


class HuaweiError(OSError):
    """An operation that could not be confirmed on the router."""


class RouterIdentityError(HuaweiError):
    """The public identity did not confirm the selected hardware."""


class RouterLoginError(HuaweiError):
    """A safe, user-facing explanation of a failed login."""

    def __init__(self, model, error):
        code = getattr(error, "code", None)
        if code in {108001, 108002, 108006}:
            detail = "رفض المودم اسم المستخدم أو كلمة المرور. استخدم نفس بيانات صفحة إدارة المودم."
        elif code == 108003:
            detail = "توجد جلسة إدارة مفتوحة في المودم. سجّل الخروج من صفحة المودم وأعد الربط."
        elif code in {108007, 108010}:
            detail = "المودم يحدّ مؤقتًا من محاولات الدخول. انتظر زوال القيد قبل إعادة الربط."
        elif code == 115002:
            detail = "المودم يطلب تغيير كلمة مرور الإدارة من صفحته قبل الربط."
        elif code in {125001, 125002, 125003}:
            detail = "رفض المودم رمز جلسة الدخول. أعد بدء الربط من صفحة الإعداد."
        elif code == 0 and "server signature" in str(error):
            detail = "تعذر التحقق من توقيع المودم عند تسجيل الدخول."
        else:
            detail = f"تعذر إكمال تسجيل الدخول إلى {model}."
        self.router_code = code if type(code) is int and code > 0 else None
        if self.router_code:
            detail = f"{detail} (رمز المودم {self.router_code})"
        super().__init__(detail)


def normalize_mac(value):
    value = str(value or "").lower().replace("-", ":")
    return value if MAC.fullmatch(value) else None


def ssid_rows(payload):
    rows = payload.get("Ssids", {}).get("Ssid")
    if isinstance(rows, dict):
        rows = [rows]
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise HuaweiError("صيغة قائمة الحظر في هذا الإصدار غير مدعومة.")
    return rows


def select_ssid(rows, index):
    if all(row.get("Index") is None for row in rows):
        return rows[index] if 0 <= index < len(rows) else None
    matches = [row for row in rows if str(row.get("Index")) == str(index)]
    return matches[0] if len(matches) == 1 else None


def filter_row(payload, index):
    rows = ssid_rows(payload)
    row = select_ssid(rows, index)
    if row is None:
        raise HuaweiError("لم نجد شبكة الواي فاي المحددة في إعدادات الراوتر.")
    mode = str(row.get("WifiMacFilterStatus"))
    slots = sorted(int(match[1]) for key in row if (match := SLOT.fullmatch(key)))
    if mode not in {"0", "1", "2"} or not slots or len(slots) != len(set(slots)):
        raise HuaweiError("تعذر التحقق من نوع قائمة الحظر أو خاناتها.")
    entries = {}
    empty = []
    for slot in slots:
        raw = row.get(f"WifiMacFilterMac{slot}")
        mac = normalize_mac(raw)
        hostname = str(row.get(f"wifihostname{slot}") or "")[:80]
        if mac and mac != "00:00:00:00:00:00":
            if mac in entries:
                raise HuaweiError("توجد عناوين مكررة في قائمة الراوتر.")
            entries[mac] = (slot, hostname)
        elif raw and mac is None:
            raise HuaweiError("تعذر قراءة أحد العناوين المحفوظة في الراوتر.")
        else:
            empty.append(slot)
    return row, mode, entries, empty


def desired_filter(row, mode, entries, empty, mac, pause, hostname, disable_when_empty=True):
    if mode == "1":
        raise HuaweiError("الراوتر يستخدم قائمة السماح. راجع إعداداته قبل القطع من البرنامج.")
    if mode == "0" and entries:
        raise HuaweiError("قائمة الحظر متوقفة وبها سجلات قديمة. راجعها في صفحة الراوتر أولًا.")
    if (mac in entries) == pause:
        return None
    if pause and not empty:
        raise HuaweiError("قائمة الحظر في الراوتر ممتلئة.")
    slot = empty[0] if pause else entries[mac][0]
    updated = writable_filter(row)
    updated["WifiMacFilterStatus"] = "0" if disable_when_empty and not pause and len(entries) == 1 else "2"
    updated[f"WifiMacFilterMac{slot}"] = mac.upper() if pause else ""
    name_key = f"wifihostname{slot}"
    if name_key in row or "Index" in row:
        updated[name_key] = hostname[:32] if pause else ""
    return updated


def writable_filter(row):
    return {
        key: value or "" for key, value in row.items()
        if key in {"Index", "WifiMacFilterStatus"} or SLOT.fullmatch(key)
        or re.fullmatch(r"wifihostname[0-9]{1,2}", key)
    }


class HuaweiB315:
    model = f"Huawei {MODEL}"
    model_id = MODEL
    manual_only = True
    disable_when_empty = True
    shared_filter = False

    def __init__(self, address, username, password, protected_mac, ssid_index=0, ssid_name="", local_address=None):
        self.host = str(ipaddress.IPv4Address(address))
        self.protected_mac = normalize_mac(protected_mac)
        if not self.protected_mac or self.protected_mac == "00:00:00:00:00:00":
            raise ValueError("لم يتم التعرف على عنوان شبكة الكمبيوتر الذي يشغّل البرنامج.")
        self.username = username
        self.password = password
        self.ssid_index = ssid_index
        self.ssid_name = ssid_name
        self.client = None
        self.connection = None
        self.local_address = local_address
        self.session = None
        self.single_filter_row = False
        self.rows = []
        self.login_retry_at = 0.0
        self.diagnostics = []

    def _note(self, step):
        if len(self.diagnostics) < 24:
            self.diagnostics.append(re.sub(r"[^A-Za-z0-9:._ -]", "", str(step))[:60])

    @staticmethod
    def _error_tag(error):
        text = str(error)
        tags = {"التوجيه": "redirect", "الموديل": "model", "تسجيل الدخول": "login", "قائمة": "list", "صيغة": "format"}
        return next((tag for word, tag in tags.items() if word in text), "other")

    def report(self):
        """خطوات التشخيص الآمنة (أسماء خطوات ورموز فقط، بلا كلمات مرور)."""
        return list(self.diagnostics)

    @staticmethod
    def reported_model(session, host):
        """يقرأ الموديل المعلن قبل الدخول؛ بعض الإصدارات لا تعلنه إلا بعد تسجيل الدخول فتعود فارغة."""
        url = f"http://{host}/api/device/basic_information"
        with session.get(url, timeout=4) as response:
            response.raise_for_status()
            body = response.text[:8192]
        return next((
            match[1] for field in ("modelname", "device_model", "devicemodel", "modelnumber", "model", "devicename")
            if (match := re.search(rf"<{field}>\s*([a-z0-9-]{{4,40}})\s*</{field}>", body, re.IGNORECASE))
        ), "")

    @staticmethod
    def family_of(model):
        match = re.match(r"^([a-z]+\d{3,4})", model or "", re.IGNORECASE)
        return match[1].lower() if match else ""

    def check_model(self, session):
        model = self.reported_model(session, self.host)
        self._note(f"model:{model or 'hidden'}")
        if not model:
            # لم يعلن الراوتر موديله قبل الدخول؛ نتحقق منه بعد الدخول في verify_model_after_login.
            self.pending_model_check = True
            return
        self.pending_model_check = False
        self.accept_model(model)

    def accept_model(self, model):
        """نفس الموديل، أو موديل من نفس العائلة (B315s-22 مع B315s-936) لأنهما يستخدمان الواجهة نفسها."""
        if model.lower() == self.model_id.lower():
            return
        if self.family_of(model) and self.family_of(model) == self.family_of(self.model_id):
            self.model = f"Huawei {model}"
            return
        raise RouterIdentityError(f"العنوان الحالي لا يعرّف نفسه كموديل {self.model} (أعلن: {model}).")

    def verify_model_after_login(self):
        if not getattr(self, "pending_model_check", False) or not self.client:
            return
        try:
            info = self.client.device.information()
        except Exception as error:
            self._note(f"device-info-err:{type(error).__name__}:{getattr(error, 'code', '')}")
            raise RouterIdentityError("تعذرت قراءة موديل الراوتر بعد الدخول.") from error
        model = ""
        if isinstance(info, dict):
            for field in ("DeviceName", "devicename", "ProductFamily", "ModelName"):
                value = info.get(field)
                if isinstance(value, str) and re.fullmatch(r"[a-z0-9-]{4,40}", value, re.IGNORECASE):
                    model = value
                    break
        self._note(f"model-after-login:{model or 'none'}")
        if not model:
            raise RouterIdentityError("الراوتر لم يعلن موديله حتى بعد الدخول.")
        self.pending_model_check = False
        self.accept_model(model)

    def connection_type(self):
        from huawei_lte_api.Connection import Connection

        return Connection

    def wlan(self):
        if self.client:
            return self.client.wlan
        if time.monotonic() < self.login_retry_at:
            raise HuaweiError("تعذر تسجيل الدخول إلى الراوتر، أعد الربط إذا تغيّرت كلمة المرور.")
        # مهلة قصيرة بعد فشل الدخول فقط؛ تُلغى عند نجاحه حتى تُجدَّد الجلسة فورًا إذا انتهت.
        self.login_retry_at = time.monotonic() + 15
        import requests
        from huawei_lte_api.Client import Client

        from urllib.parse import urlsplit

        router_host = self.host

        class LocalSession(requests.Session):
            def request(self, method, url, **options):
                # التوجيه داخل الراوتر نفسه مقبول (مثل صفحة الإعداد الأولي quicksetup)؛ التوجيه إلى مضيف آخر مرفوض.
                options["allow_redirects"] = False
                response = super().request(method, url, **options)
                hops = 0
                while response.is_redirect and hops < 3:
                    target = urlsplit(response.headers.get("Location", ""))
                    if target.scheme not in ("", "http") or (target.hostname and target.hostname != router_host):
                        raise HuaweiError("صفحة الراوتر أعادت التوجيه إلى عنوان آخر. تحقق من عنوان الإدارة.")
                    next_url = target.geturl() if target.netloc else f"http://{router_host}{target.path or '/'}" + (f"?{target.query}" if target.query else "")
                    response.close()
                    response = super().request("GET", next_url, **{**options, "data": None, "json": None})
                    hops += 1
                if response.is_redirect:
                    raise HuaweiError("صفحة الراوتر تعيد التوجيه باستمرار. تحقق من عنوان الإدارة.")
                return response

        session = LocalSession()
        session.trust_env = False
        if self.local_address:
            local_address = self.local_address

            class BoundAdapter(requests.adapters.HTTPAdapter):
                def init_poolmanager(self, connections, maxsize, block=False, **options):
                    super().init_poolmanager(connections, maxsize, block, source_address=(local_address, 0), **options)

            session.mount("http://", BoundAdapter())
        url = f"http://{self.host}/"
        try:
            self.check_model(session)
            Connection = self.connection_type()
            self.connection = Connection(url, username=self.username, password=self.password,
                                         timeout=4, requests_session=session)
            self.client = Client(self.connection)
            self._note("login:ok")
            self.session = session
            self.verify_model_after_login()
            self.login_retry_at = 0.0
            return self.client.wlan
        except HuaweiError as error:
            self._note(f"stop:{type(error).__name__}:{self._error_tag(error)}")
            session.close()
            raise
        except Exception as error:
            self._note(f"login-err:{type(error).__name__}:{getattr(error, 'code', '')}")
            session.close()
            raise RouterLoginError(self.model, error) from error

    def dhcp(self):
        self.wlan()
        return self.client.dhcp

    def filters(self):
        try:
            payload = self.filter_payload()
            self.rows = ssid_rows(payload)
            self._note(f"filters:{len(self.rows)}")
            self.single_filter_row = self.shared_filter or len(self.rows) == 1
            if not self.single_filter_row and not self.ssid_name:
                settings = ssid_rows(self.wlan().multi_basic_settings())
                selected = select_ssid(settings, self.ssid_index) or {}
                self.ssid_name = selected.get("WifiSsid") or selected.get("SSID") or ""
            return filter_row(payload, self.ssid_index)
        except HuaweiError:
            raise
        except Exception as error:
            from huawei_lte_api.exceptions import ResponseErrorLoginRequiredException

            self._note(f"filters-err:{type(error).__name__}:{getattr(error, 'code', '')}")
            if isinstance(error, ResponseErrorLoginRequiredException):
                self.client = None
                if self.session:
                    self.session.close()
                    self.session = None
            raise HuaweiError("تعذرت قراءة قائمة الحظر من الراوتر.") from error

    def filter_payload(self):
        return self.wlan().multi_macfilter_settings()

    def wifi_hosts(self):
        try:
            hosts = self.wlan().host_list().get("Hosts", {}).get("Host") or []
        except HuaweiError:
            raise
        except Exception as error:
            self._note(f"hosts-err:{type(error).__name__}:{getattr(error, 'code', '')}")
            raise HuaweiError("تعذرت قراءة الأجهزة المتصلة بالواي فاي.") from error
        if isinstance(hosts, dict):
            hosts = [hosts]  # جهاز واحد فقط يأتي ككائن لا كقائمة في بعض الإصدارات
        if not isinstance(hosts, list):
            self._note("hosts:bad-format")
            raise HuaweiError("صيغة قائمة الأجهزة في هذا الإصدار غير مدعومة.")
        self._note(f"hosts:{len(hosts)}")
        found = {}
        for entry in hosts:
            mac = normalize_mac(entry.get("MacAddress"))
            if not mac:
                continue
            ssid_index = entry.get("SsidIndex", entry.get("AssociatedSsidIndex"))
            ssid = entry.get("AssociatedSsid") or entry.get("Ssid")
            if ssid_index is not None and str(ssid_index) != str(self.ssid_index):
                continue
            if ssid and self.ssid_name and ssid != self.ssid_name:
                continue
            if not self.single_filter_row and ssid_index is None and not (ssid and self.ssid_name):
                continue
            if str(entry.get("InterfaceType") or "").lower() in {"lan", "ethernet", "wired"}:
                continue
            found[mac] = {
                "hostname": str(entry.get("HostName") or "")[:80],
                "addresses": [str(entry["IpAddress"])] if entry.get("IpAddress") else [],
            }
        return found

    def snapshot(self):
        _, mode, entries, _ = self.filters()
        return self.wifi_snapshot(self.wifi_hosts(), mode, entries)

    def control_note(self, mode, entries):
        if mode == "1":
            return "الراوتر على وضع «قائمة السماح». حوّله إلى «قائمة الحظر» أو أوقف الفلترة من صفحة الراوتر."
        if mode == "0" and entries:
            return f"قائمة الحظر في الراوتر متوقفة وفيها {len(entries)} سجلًا قديمًا. احذفها من صفحة الراوتر (Wi-Fi MAC Filter) ثم حدّث القائمة."
        return ""

    def wifi_snapshot(self, devices, mode, entries):
        self._note(f"filter-mode:{mode}:entries:{len(entries)}")
        note = self.control_note(mode, entries)
        if mode == "2":
            for mac, (_, name) in entries.items():
                devices.setdefault(mac, {"hostname": name, "addresses": []})
        for mac, device in devices.items():
            device["routerBlocked"] = mode == "2" and mac in entries
            device["canControl"] = mac != self.protected_mac and (mode == "2" or (mode == "0" and not entries))
            if mac == self.protected_mac:
                device["controlNote"] = "هذا الكمبيوتر يشغّل فاميلي نيتو فلا يُقطع عنه."
            elif note:
                device["controlNote"] = note
        return devices

    def set_paused(self, mac, pause):
        if mac == self.protected_mac:
            raise HuaweiError("هذا الجهاز يشغّل خدمة التحكم.")
        row, mode, entries, empty = self.filters()
        if (mac in entries) != pause and pause:
            device = self.wifi_hosts().get(mac)
            if device is None:
                raise HuaweiError("الجهاز غير ظاهر على شبكة الواي فاي المحددة.")
        else:
            device = {}
        updated = desired_filter(row, mode, entries, empty, mac, pause, device.get("hostname", ""),
                                 disable_when_empty=self.disable_when_empty)
        if updated is None:
            return
        siblings = self.sibling_filters(row)
        if "Index" in row:
            write_rows = [updated]
        elif all(item.get("Index") is None and "WifiMacFilterStatus" in item for item in self.rows):
            write_rows = [updated if item is row else writable_filter(item) for item in self.rows]
        else:
            raise HuaweiError("تعذر تحديد ترتيب شبكات الواي فاي بأمان.")
        try:
            if self.session:
                # إعادة التحقق قبل الكتابة: إذا كان الموديل لا يُعلن قبل الدخول نكتفي بالتحقق الذي تم بعد الدخول.
                self.check_model(self.session)
                self.verify_model_after_login()
            self.wlan().set_multi_macfilter_settings(write_rows)
        except Exception as error:
            raise HuaweiError("الراوتر لم يؤكد طلب تعديل قائمة الحظر.") from error
        actual_row, actual_mode, actual, _ = self.filters()
        if actual_mode not in ({"2"} if pause else {"0", "2"}) or (mac in actual) != pause:
            raise HuaweiError("تعذر تأكيد الحالة الجديدة من الراوتر. حدّث القائمة قبل إعادة المحاولة.")
        if set(actual) - {mac} != set(entries) - {mac}:
            raise HuaweiError("تغيّرت قائمة الحظر أثناء الطلب. راجع الحالة من صفحة الراوتر.")
        if self.sibling_filters(actual_row) != siblings:
            raise HuaweiError("تعذر تأكيد بقاء إعدادات الشبكات الأخرى بعد العملية.")

    def sibling_filters(self, selected):
        rows = [writable_filter(row) for row in self.rows if row is not selected]
        if self.shared_filter:
            for row in rows:
                del row["WifiMacFilterStatus"]
        return rows


class H138Router(HuaweiB315):
    model_id = "H138-380"
    model = f"GHTelcom {model_id}"
    disable_when_empty = False
    shared_filter = True

    def connection_type(self):
        base = super().connection_type()

        class H138Connection(base):
            @staticmethod
            def _check_response_status(data):
                # HostInfo returns a JSON array directly. The bundled client expects a mapping.
                if isinstance(data, list):
                    return data
                return base._check_response_status(data)

        return H138Connection

    def filter_payload(self):
        wlan = self.wlan()
        payload = wlan.multi_macfilter_settings_ex()
        enabled = str(payload.get("enable"))
        status = str(payload.get("wifimacfilterstatus"))
        if enabled not in {"0", "1"} or status not in {"0", "1", "2"} or (enabled == "1" and status == "0"):
            raise HuaweiError("تعذر التحقق من وضع فلترة H138-380.")
        mode = status if enabled == "1" else "0"
        capacity = int(wlan.wifi_feature_switch().get("wifimaxmacfilternum") or 10)
        if not 1 <= capacity <= 64:
            raise HuaweiError("حجم قائمة فلترة H138-380 غير معروف.")
        rows = []
        field = "wifimacwhitelist" if mode == "1" else "wifimacblacklist"
        for raw_row in ssid_rows(payload):
            if "Index" not in raw_row or field not in raw_row:
                raise HuaweiError("صف فلترة H138-380 غير مكتمل.")
            raw_entries = raw_row[field]
            entries = {} if raw_entries in (None, "") else raw_entries
            if not isinstance(entries, dict):
                raise HuaweiError("صيغة عناوين الفلترة في H138-380 غير مدعومة.")
            row = {"Index": str(raw_row["Index"]), "WifiMacFilterStatus": mode}
            for key, value in entries.items():
                if not (SLOT.fullmatch(key) or re.fullmatch(r"wifihostname[0-9]{1,2}", key)):
                    raise HuaweiError("حقل غير معروف في قائمة فلترة H138-380.")
                row[key] = value
            if row["Index"] == "0":
                missing_slot = next((slot for slot in range(capacity) if f"WifiMacFilterMac{slot}" not in row), None)
                if missing_slot is not None:
                    row[f"WifiMacFilterMac{missing_slot}"] = ""
            elif mode == "0" and entries:
                raise HuaweiError("توجد إدخالات حظر على شبكات أخرى. راجع صفحة الراوتر قبل تشغيل القائمة.")
            rows.append(row)
        return {"Ssids": {"Ssid": rows}}

    def reset_session(self):
        self.client = None
        if self.session:
            with contextlib.suppress(Exception):
                self.session.close()
            self.session = None

    def host_rows(self):
        # إذا انتهت جلسة الراوتر (بعد إعادة تشغيله أو مرور وقت) نسجّل الدخول من جديد ونعيد المحاولة مرة.
        for attempt in (1, 2):
            self.wlan()
            try:
                hosts = self.client.system.hostinfo()
                break
            except Exception as error:
                self.reset_session()
                if attempt == 2:
                    raise HuaweiError("تعذرت قراءة الأجهزة المتصلة من H138-380.") from error
        if not isinstance(hosts, list) or any(not isinstance(row, dict) for row in hosts):
            raise HuaweiError("صيغة قائمة أجهزة H138-380 غير مدعومة.")
        return hosts

    def wifi_hosts(self):
        return self.wifi_rows(self.host_rows())

    @staticmethod
    def wifi_rows(hosts):
        devices = {}
        for row in hosts:
            if "wireless" not in str(row.get("InterfaceType", "")).lower():
                continue
            if row.get("Active") is not True and row.get("WlanActive") is not True:
                continue
            mac = normalize_mac(row.get("MACAddress"))
            if mac:
                devices[mac] = {
                    "hostname": str(row.get("ActualName") or row.get("HostName") or "")[:80],
                    "addresses": [str(row["IpAddress"])] if row.get("IpAddress") else [],
                }
        return devices


class B535Router(HuaweiB315):
    """Huawei B535-932a: نفس واجهة LTE التي يستخدمها B315 (موصّل تجريبي يعتمد على التجربة الفعلية)."""

    model_id = "B535-932a"
    model = f"Huawei {model_id}"


class HuaweiLteRouter(HuaweiB315):
    """موصّل عائلة راوترات هواوي LTE/5G (B310/B311/B315/B525/B612/B618/B628/E5…): نفس واجهة B315s-936،
    ويقبل أي موديل يعلن نفسه عبر واجهة هواوي ويحفظ اسمه الفعلي."""

    model_id = "HUAWEI-LTE"
    model = "Huawei LTE"
    FAMILY = re.compile(r"^(?:b[0-9]{3}|e5[0-9]{3}|h1[0-9]{2}|ws[0-9]{3,4}|k5[0-9]{3})", re.IGNORECASE)

    def check_model(self, session):
        model = self.reported_model(session, self.host)
        if not model:
            self.pending_model_check = True
            return
        self.pending_model_check = False
        self.accept_model(model)

    def accept_model(self, model):
        if not self.FAMILY.match(model or ""):
            raise RouterIdentityError(f"العنوان الحالي لا يعرّف نفسه كراوتر هواوي من عائلة LTE/5G (أعلن: {model}).")
        self.model = f"Huawei {model}"
