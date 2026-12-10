"use strict";

const $ = (id) => document.getElementById(id);
const dayNames = ["الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"];
const orderedDays = [[5, "سبت"], [6, "أحد"], [0, "اثن"], [1, "ثلا"], [2, "أرب"], [3, "خمي"], [4, "جمع"]];
const formatNumber = new Intl.NumberFormat("ar-SA");
const editor = $("editor");
const phoneOnly = window.location.pathname.startsWith("/phone/");
const api = phoneOnly ? "/phone/api" : "/api";
let state;
let signature;
let selected;
let pending = false;
let refreshing = false;
let revision = 0;

function element(tag, text, className) {
  const result = document.createElement(tag);
  result.textContent = text;
  if (className) result.className = className;
  return result;
}

function button(text, className, action) {
  const result = element("button", text, className);
  result.type = "button";
  result.addEventListener("click", action);
  return result;
}

function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

async function request(path, data) {
  const options = { cache: "no-store", signal: AbortSignal.timeout(12000) };
  if (data) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json", "X-Home-Internet": "1" };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw new Error(details.error || "تعذر الاتصال بصفحة الإدارة. تأكد من اتصالك بشبكة البيت.");
  }
  return response.json();
}

function render(next) {
  state = next;
  $("admin-actions").hidden = next.phone;
  $("save-phone").hidden = !next.phone;
  $("router-button").hidden = next.manualOnly;
  $("phone-button").hidden = next.manualOnly && !next.phoneUrl;
  const status = $("router-status");
  status.classList.toggle("active", next.ready);
  status.querySelector("b").textContent = next.demo ? "وضع المعاينة" : next.ready ? "التحكم متصل" : "التحكم غير متاح حاليًا";
  $("detected-router").textContent = next.demo ? "معاينة ببيانات افتراضية." : `${next.router.model} · ${next.router.host}`;
  syncPhoneAccess(next.phoneEnabled);
  const newSignature = JSON.stringify([next.ready, next.manualOnly, next.devices]);
  if (newSignature === signature) return;
  signature = newSignature;
  $("count").textContent = next.devices.length
    ? `عدد الأجهزة ${formatNumber.format(next.devices.length)}`
    : "لا توجد أجهزة في القائمة";
  $("empty").hidden = Boolean(next.devices.length);
  const list = $("devices");
  const focusedAction = list.contains(document.activeElement) && document.activeElement.dataset.action;
  const devices = [...next.devices].sort((a, b) => Number(b.listed) - Number(a.listed)
    || (a.name || a.hostname).localeCompare(b.name || b.hostname, "ar"));
  list.replaceChildren(...devices.map(deviceCard));
  if (focusedAction) {
    list.querySelector(`[data-action="${focusedAction}"]`)?.focus({ preventScroll: true });
  }
}

function deviceCard(device) {
  const title = device.name || device.hostname || "جهاز بدون اسم";
  const card = element("article", "", "device");
  const main = element("div", "", "device-main");
  const icon = element("span", "▣", "device-icon");
  icon.setAttribute("aria-hidden", "true");
  const details = element("div", "", "device-copy");
  const address = element("p", (device.addresses.find((ip) => !ip.includes(":"))
    || device.addresses[0] || device.mac), "device-address");
  address.dir = "ltr";
  const status = !state.ready ? "الحالة غير مؤكدة"
    : !device.listed ? "خارج القائمة الحالية"
    : device.paused ? "موقوف يدويًا" : device.blocked ? "موقوف حسب الجدول"
    : device.allowedUntil > Date.now() / 1000 ? "مسموح مؤقتًا" : "الإنترنت مسموح";
  const badgeClass = !state.ready || !device.listed ? "unknown" : device.blocked ? "blocked" : "";
  details.append(element("h3", title), address, element("span", status, `badge ${badgeClass}`));
  main.append(icon, details);
  const actions = element("div", "", "device-actions");
  const change = button(state.manualOnly ? "اسم الجهاز" : "الاسم والجدول", "secondary", () => openEditor(device));
  const allowHour = device.blocked && device.scheduled;
  const pauseLabel = state.manualOnly ? (device.paused ? "إعادة الاتصال" : "إيقاف الإنترنت")
    : allowHour ? "سماح لمدة ساعة" : device.paused ? "إعادة الإنترنت" : "إيقاف الإنترنت";
  const pause = button(pauseLabel, "primary", async () => {
    await update(device.mac, allowHour ? { allowHour: true } : { paused: !device.paused }, pause);
  });
  for (const [control, id] of [[change, "edit"], [pause, "pause"]]) {
    control.dataset.action = `${id}-${device.mac}`;
    control.setAttribute("aria-label", `${control.textContent}، ${title}`);
  }
  if (!state.phone) actions.append(change);
  if (device.canControl !== false) {
    if (state.manualOnly) pause.disabled = !state.ready;
    actions.append(pause);
  }
  card.append(main, actions);
  return card;
}

async function refresh(manual = false) {
  if (pending || refreshing) return;
  refreshing = true;
  const before = revision;
  try {
    const next = await request(`${api}/state`);
    if (before !== revision) return;
    render(next);
    if (manual) notice(next.demo ? "تم تحديث بيانات المعاينة." : "تم تحديث قائمة الأجهزة.");
  } catch {
    if (before !== revision) return;
    if (state) render({ ...state, ready: false });
    $("router-status").querySelector("b").textContent = "تعذر الاتصال";
    if (manual || !state) notice(phoneOnly
      ? "تحقق من اتصالك بالإنترنت ومن أن خدمة التحكم داخل البيت تعمل، ثم حدّث القائمة."
      : "تحقق من اتصال خدمة التحكم بالراوتر ثم حدّث القائمة.");
    if (!state) $("count").textContent = "تعذر تحميل الأجهزة";
  } finally {
    refreshing = false;
  }
}

async function update(mac, data, control, errorField) {
  if (pending) return false;
  pending = true;
  revision += 1;
  control.disabled = true;
  try {
    const next = await request(`${api}/devices/${mac}`, data);
    render(next);
    const device = next.devices.find((entry) => entry.mac === mac);
    if (!next.ready) notice("حُفظت الإعدادات. سيعاود الراوتر محاولة تطبيقها عند توفر الاتصال.");
    else if (data.allowHour) notice("تم السماح بالإنترنت لمدة ساعة. بعدها تعود القواعد المجدولة.");
    else if (data.paused === false && device.blocked) notice("تم إلغاء الإيقاف اليدوي. فترة القطع المحددة في الجدول ما زالت سارية.");
    else if (next.manualOnly && "name" in data) notice("تم حفظ اسم الجهاز.");
    else notice(next.demo ? "تم تعديل بيانات المعاينة." : "تم تأكيد التغيير من الراوتر.");
    return true;
  } catch (error) {
    if (errorField) errorField.textContent = error.message;
    else notice(error.message);
    return false;
  } finally {
    control.disabled = false;
    pending = false;
  }
}

function openEditor(device) {
  selected = device.mac;
  $("schedule-fields").hidden = state.manualOnly;
  $("edit-title").textContent = device.name || device.hostname || "إعدادات الجهاز";
  $("device-name").value = device.name;
  $("edit-error").textContent = "";
  $("periods").replaceChildren();
  device.periods.forEach(addPeriod);
  syncAddButton();
  editor.showModal();
}

function syncAddButton() {
  $("add-period").disabled = $("periods").children.length >= 16;
}

function addPeriod(period = { days: [], start: "22:00", end: "07:00" }) {
  const fieldset = element("fieldset", "", "period");
  fieldset.append(element("legend", "فترة القطع"));
  const days = element("div", "", "days");
  orderedDays.forEach(([day, shortName]) => {
    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = day;
    checkbox.checked = period.days.includes(day);
    checkbox.setAttribute("aria-label", dayNames[day]);
    label.append(checkbox, element("span", shortName));
    days.append(label);
  });
  const times = element("div", "", "time-fields");
  for (const [key, text] of [["start", "من"], ["end", "إلى"]]) {
    const label = element("label", text);
    const input = document.createElement("input");
    input.type = "time";
    input.name = key;
    input.required = true;
    input.value = period[key];
    label.append(input);
    times.append(label);
  }
  fieldset.append(days, times, button("حذف الفترة", "secondary remove", () => {
    fieldset.remove();
    syncAddButton();
    $("add-period").focus();
  }));
  $("periods").append(fieldset);
  syncAddButton();
  return fieldset;
}

function routerURL(value) {
  const candidate = value.trim();
  const url = new URL(candidate.includes("://") ? candidate : `http://${candidate}`);
  const hostname = url.hostname;
  const parts = hostname.split(".").map(Number);
  const localIPv4 = parts.length === 4 && parts.every(Number.isInteger)
    && (parts[0] === 10 || parts[0] === 192 && parts[1] === 168
    || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31);
  if ((!localIPv4 && !hostname.endsWith(".local"))
      || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("أدخل عنوان IP محليًا أو اسمًا ينتهي بـ .local.");
  }
  return url.href;
}

function syncPhoneAccess(enabled) {
  $("phone-status").textContent = enabled ? "صلاحية الجوال مفعّلة." : "صلاحية الجوال غير مفعّلة.";
  $("phone-grant").textContent = enabled ? "إصدار كلمة مرور جديدة" : "منح الصلاحية";
  $("phone-revoke").disabled = !enabled;
}

function ownerPhoneLink(current) {
  if (current.phone || !current.ownerPhoneUrl) return "";
  try {
    const url = new URL(current.ownerPhoneUrl);
    return url.protocol === "https:" && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash
      ? url.href : "";
  } catch {
    return "";
  }
}

async function copyLink(input, copied, fallback) {
  try {
    await navigator.clipboard.writeText(input.value);
    copied();
  } catch {
    input.select();
    fallback();
  }
}

async function setPhoneAccess(grant) {
  if (pending) return;
  pending = true;
  revision += 1;
  $("phone-grant").disabled = true;
  $("phone-revoke").disabled = true;
  $("phone-error").textContent = "";
  try {
    const result = await request("/api/phone-access", { grant });
    state = { ...state, phoneEnabled: result.enabled };
    $("phone-password").value = result.password || "";
    $("phone-credentials").hidden = !result.password;
  } catch (error) {
    $("phone-error").textContent = error.message;
  } finally {
    pending = false;
    $("phone-grant").disabled = false;
    syncPhoneAccess(state.phoneEnabled);
  }
}

document.querySelectorAll("[data-close]").forEach((control) => {
  control.addEventListener("click", () => control.closest("dialog").close());
});
$("save-phone").addEventListener("click", () => $("save-phone-dialog").showModal());
$("refresh").addEventListener("click", () => refresh(true));
$("add-period").addEventListener("click", () => addPeriod().querySelector("input").focus());
$("edit-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const periods = [...$("periods").children].map((fieldset) => ({
    days: [...fieldset.querySelectorAll("input:checked")].map((day) => Number(day.value)),
    start: fieldset.querySelector('[name="start"]').value,
    end: fieldset.querySelector('[name="end"]').value,
  }));
  const error = $("edit-error");
  error.textContent = "";
  if (periods.some((period) => !period.days.length || period.start === period.end)) {
    error.textContent = "اختر يومًا واحدًا على الأقل ووقتَي بداية ونهاية مختلفين لكل فترة.";
    return;
  }
  if (await update(selected, { name: $("device-name").value, periods }, event.submitter, error)) {
    editor.close();
    $("devices").querySelector(`[data-action="edit-${selected}"]`)?.focus();
  }
});

$("router-button").addEventListener("click", () => {
  try { $("router-address").value = localStorage.getItem("router-address") || ""; } catch {}
  $("router-error").textContent = "";
  $("router-dialog").showModal();
});
$("phone-button").addEventListener("click", () => {
  const ownerLink = ownerPhoneLink(state);
  $("owner-phone-url").value = ownerLink;
  $("owner-phone-section").hidden = !ownerLink;
  $("owner-phone-status").hidden = true;
  $("phone-url").value = state.phoneUrl || new URL("/phone/", window.location.href).href;
  $("phone-help").textContent = state.phoneUrl
    ? "يفتح رابط الجوال عبر القناة الآمنة بعد إعدادها. استخدم حساب الجوال لإيقاف اتصال الجهاز وإعادته."
    : "يفتح رابط الجوال على شبكة البيت بعد تثبيت شهادة الاتصال.";
  $("phone-error").textContent = "";
  $("phone-dialog").showModal();
});
$("phone-dialog").addEventListener("close", () => {
  $("phone-password").value = "";
  $("phone-credentials").hidden = true;
});
$("copy-url").addEventListener("click", () => copyLink($("phone-url"),
  () => {
    $("phone-error").textContent = "";
    $("phone-status").textContent = "تم نسخ الرابط.";
  },
  () => {
    $("phone-error").textContent = "تم تحديد الرابط. انسخه من المتصفح.";
  }
));
$("copy-owner-url").addEventListener("click", () => {
  const status = $("owner-phone-status");
  const showStatus = (text) => {
    status.textContent = text;
    status.hidden = false;
  };
  return copyLink($("owner-phone-url"),
    () => showStatus("تم نسخ رابط المالك."),
    () => showStatus("تم تحديد الرابط. انسخه من المتصفح.")
  );
});
$("phone-grant").addEventListener("click", () => setPhoneAccess(true));
$("phone-revoke").addEventListener("click", () => setPhoneAccess(false));
$("detect").addEventListener("click", async () => {
  const control = $("detect");
  control.disabled = true;
  const before = revision;
  $("detected-router").textContent = "جارٍ التحقق من الراوتر…";
  try {
    const next = await request("/api/state");
    if (before !== revision || pending) return;
    render(next);
    if (!next.ready) $("detected-router").textContent += " · التحكم غير متاح حاليًا";
  } catch {
    $("detected-router").textContent = "تعذر اكتشاف الراوتر. أدخل عنوانه أدناه.";
  } finally {
    control.disabled = false;
  }
});
$("router-form").addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    const address = routerURL($("router-address").value);
    try { localStorage.setItem("router-address", address); } catch {}
    window.location.assign(address);
  } catch (error) {
    $("router-error").textContent = error instanceof TypeError ? "تحقق من عنوان الراوتر." : error.message;
  }
});

refresh();
setInterval(refresh, 5000);
