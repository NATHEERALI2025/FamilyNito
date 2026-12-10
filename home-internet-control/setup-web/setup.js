"use strict";

const $ = (id) => document.getElementById(id);
const work = ["starting", "verifyingOpenWrt", "upload", "installing", "dependencies", "huaweiStarting", "huaweiStopping"];
const phases = {
  idle: "",
  starting: "جارٍ التحقق من اتصال الراوتر…",
  verifyingOpenWrt: "أدخل بيانات إدارة الراوتر في نافذة الاتصال إذا طلبتها. سيتحقق البرنامج من OpenWrt قبل النسخ.",
  openwrtVerificationFailed: "تعذر تأكيد وجود OpenWrt مع firewall4 أو تسجيل الدخول. لم تُرسل ملفات التركيب.",
  upload: "إذا طلبت نافذة الاتصال كلمة مرور الراوتر، أدخلها هناك لنسخ الملفات.",
  installing: "جارٍ التركيب. قد تطلب نافذة الاتصال كلمة المرور مرة ثانية.",
  dependencies: "جارٍ تثبيت الحزم اللازمة من مستودع OpenWrt.",
  ready: "اكتمل إعداد صفحة الإدارة على الراوتر.",
  huaweiStarting: "جارٍ تسجيل الدخول إلى الراوتر وتشغيل صفحة التحكم…",
  huaweiReady: "خدمة التحكم بالراوتر تعمل على الكمبيوتر.",
  huaweiStopping: "جارٍ إيقاف الربط…",
  huaweiStopped: "توقفت خدمة التحكم بالراوتر. أعد الربط لتشغيلها.",
  huaweiRuntimeMissing: "حزمة التشغيل غير موجودة. استخدم مثبّت ويندوز الكامل.",
  huaweiFailed: "تعذر بدء خدمة التحكم بالراوتر. تحقق من بيانات إدارة الراوتر وأعد الربط.",
  sshMissing: "فعّل OpenSSH Client من الميزات الاختيارية في ويندوز، ثم أعد المحاولة.",
  connectionFailed: "تعذر الاتصال عبر SSH. تحقق من عنوان راوتر OpenWrt ومن رسالة نافذة الاتصال.",
  unsupported: "تحتاج هذه النسخة إلى راوتر يعمل بـ OpenWrt مع firewall4.",
  offloading: "تسريع التدفقات مفعّل. أوقفه في جدار حماية OpenWrt حتى تطبّق قواعد القطع، ثم أعد المحاولة.",
  installFailed: "تعذر إتمام التركيب. تظهر تفاصيل الخطأ في نافذة الاتصال بالراوتر.",
};
let initialized = false;
let busy = false;
let waitingForMain = false;
let polling = false;
let latestRouter = null;
let activePhase = "idle";

function routerInput() {
  return {
    address: $("router-ip").value.trim(), sshPort: Number($("ssh-port").value),
    publicHost: $("public-host").value.trim(),
  };
}

function selectedRouter(input) {
  return latestRouter?.address === input.address && latestRouter.sshPort === input.sshPort ? latestRouter : null;
}

function needsRouterCredentials(router) {
  return router?.kind === "hilink" && router.supportsControl;
}

function canInstall(router) {
  return needsRouterCredentials(router) || ["openwrt", "ssh"].includes(router?.kind);
}

function normalizedModel(value) {
  return value.replace(/[‐‑–−]/g, "-").replace(/\s+/g, "").toUpperCase();
}

function renderRouter() {
  const input = routerInput();
  const router = selectedRouter(input);
  const label = $("router-status");
  const identity = [router?.vendor, router?.model].filter(Boolean).join(" ");
  const huawei = needsRouterCredentials(router);
  const connectorActive = ["huaweiReady", "huaweiStopping"].includes(activePhase);
  const recheck = ["unavailable", "openwrtNoSsh"].includes(router?.kind);
  const descriptions = {
    hilink: huawei
      ? `${identity} متاح لتجربة الربط. يتأكد الدعم بعد تسجيل الدخول وقراءة قائمة أجهزة الواي فاي.`
      : `الجهاز الذي ردّ على ${input.address} أعلن ${identity}. التحكم بأجهزته من مواعيد النت غير متاح في هذه النسخة.`,
    openwrt: "تم التعرف على OpenWrt. تقدر تربطه الآن.",
    ssh: "الراوتر يستجيب عبر SSH. تابع التثبيت فقط إذا تأكدت أن نظام الراوتر هو OpenWrt.",
    openwrtNoSsh: `تم التعرف على OpenWrt. منفذ SSH رقم ${input.sshPort} لم يستجب.`,
    unrecognized: "واجهة الإدارة تستجيب. نوع الراوتر غير معروف ونحتاج طريقة ربط معتمدة للتحكم فيه.",
    unavailable: "تعذر التعرف على نظام الراوتر أو الوصول إلى منفذ SSH المحدد. تحقق من العنوان أو افتح صفحة الراوتر.",
  };
  label.textContent = router ? descriptions[router.kind] || "" : "";
  label.hidden = !label.textContent;
  const network = router?.network?.name || router?.network?.interface;
  $("router-network").textContent = network ? `أُجري الفحص عبر شبكة ويندوز «${network}».` : "";
  $("router-network").hidden = !network;
  const expectedModel = $("expected-model").value.trim();
  const mismatch = Boolean(expectedModel && router?.model &&
    normalizedModel(expectedModel) !== normalizedModel(router.model));
  const matchLabel = $("model-match");
  matchLabel.textContent = !expectedModel || !router ? ""
    : !router.model ? "الراوتر ما أعطى رقم موديل يمكن مقارنته بالملصق."
    : mismatch ? `الموديل المعلن ${router.model} يختلف عن الموديل المكتوب على الملصق ${expectedModel}. اتصل بشبكة الراوتر المقصود ثم أعد الفحص.`
    : `الموديل المعلن يطابق الموديل الذي أدخلته ${expectedModel}.`;
  matchLabel.hidden = !matchLabel.textContent;
  $("huawei-settings").hidden = !huawei || connectorActive;
  $("remote-settings").hidden = !huawei;
  $("install").textContent = huawei ? `ربط ${router.model}` : recheck ? "إعادة فحص الراوتر"
    : router?.kind === "ssh" ? "تثبيت OpenWrt" : "ربط الراوتر";
  $("install").hidden = mismatch || connectorActive || Boolean(router && !recheck && !canInstall(router));
  $("stop").hidden = !connectorActive;
  const canLookUp = Boolean(router?.model && !huawei);
  $("catalog-assist").hidden = !canLookUp;
  if (canLookUp && !$("catalog-query").value) $("catalog-query").value = router.model;
  const report = router?.compatibility;
  $("router-fallback").hidden = !router || router.kind === "openwrt" || report?.web === "unavailable";
  if (router) {
    const scheme = ["https", "untrustedHttps"].includes(report?.web) ? "https" : "http";
    $("native-admin").href = `${scheme}://${router.address}/`;
  }
  $("compatibility").hidden = !report;
  if (report) {
    $("compat-model").textContent = router.kind === "hilink" ? identity
      : ["openwrt", "openwrtNoSsh"].includes(router.kind) ? "OpenWrt" : "غير معروف";
    $("compat-source").textContent = router.source === "devicename" ? "اسم الجهاز المعلن في صفحة التعريف"
      : router.source ? "حقل الموديل في صفحة التعريف"
      : ["openwrt", "openwrtNoSsh"].includes(router.kind) ? "واجهة LuCI" : "لم تُرصد معلومات تعريف";
    const webLabels = {
      http: "استجابت عبر HTTP",
      https: "استجابت عبر HTTPS",
      untrustedHttps: "شهادة HTTPS غير موثوقة على هذا الكمبيوتر",
      unavailable: "لم تُرصد استجابة على عنوان صفحة الإدارة",
    };
    $("compat-web").textContent = webLabels[report.web];
    $("compat-ssh").textContent = report.ssh === "available"
      ? `استجاب المنفذ ${input.sshPort}` : `لم يستجب المنفذ ${input.sshPort} لاتصال SSH`;
  }
}

function setWorking(working) {
  for (const id of ["discover", "diagnose", "install", "stop"]) $(id).disabled = working;
  for (const id of ["router-ip", "ssh-port", "expected-model", "public-host", "router-username", "router-password"]) {
    $(id).readOnly = working;
  }
}

function render(state) {
  if (!initialized && state.gateway !== undefined) {
    initialized = true;
    $("router-ip").value = state.gateway;
    if (!state.gateway) $("manual-settings").open = true;
    if (state.demo) $("gateway-help").textContent = "معاينة توضيحية. لا يتصل هذا الوضع بالراوتر.";
  }
  activePhase = state.phase;
  latestRouter = state.router || null;
  renderRouter();
  $("status").textContent = state.demo && ["ready", "huaweiReady"].includes(state.phase)
    ? "اكتملت معاينة التركيب." : (state.phase === "huaweiFailed" && state.detail) || phases[state.phase] || "";
  $("status").hidden = !$("status").textContent;
  setWorking(work.includes(state.phase));
  const huaweiReady = state.phase === "huaweiReady";
  const ready = state.phase === "ready" || huaweiReady;
  $("handoff").hidden = !ready;
  $("handoff-heading").textContent = huaweiReady && !state.phoneUrl ? "صفحة التحكم جاهزة" : "فتح صفحة التحكم على الجوال";
  waitingForMain = ready && !state.demo && !state.mainOpened;
  if (ready) {
    $("open-admin").href = state.launchUrl || state.routerUrl;
    $("admin-login-step").hidden = Boolean(state.launchUrl);
    $("local-admin-step").hidden = !state.launchUrl;
    $("download").hidden = huaweiReady;
    $("certificate-step").hidden = huaweiReady;
    $("huawei-handoff").hidden = !huaweiReady;
    $("phone-step").hidden = huaweiReady && !state.phoneUrl;
    $("main-status").textContent = [
      state.shortcutSaved ? "حُفظ اختصار «مواعيد النت» على سطح المكتب." : "",
      !state.demo && (state.mainOpened ? "فُتحت صفحة الإدارة في متصفحك."
        : huaweiReady ? "ستفتح صفحة الإدارة على هذا الكمبيوتر." : "ستفتح صفحة الإدارة تلقائيًا بعد أن يثق ويندوز بشهادة الراوتر."),
    ].filter(Boolean).join(" ");
    if (state.demo) {
      $("open-admin").removeAttribute("href");
      $("download").hidden = true;
      $("certificate-step").hidden = true;
    }
  }
}

async function check() {
  if (busy || polling) return;
  polling = true;
  try {
    const response = await fetch("/api/state", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok || busy) return;
    const state = await response.json();
    if (busy) return;
    const autoDetect = !initialized && state.gateway && !state.router;
    if (state.router && !initialized) {
      $("ssh-port").value = state.router.sshPort;
      state.gateway = state.router.address;
    }
    render(state);
    if (autoDetect) await submitRouter("discover");
  } catch {
    if (busy) return;
    $("status").textContent = "نافذة الإعداد مغلقة. شغّل مثبّت «مواعيد النت» مرة أخرى.";
    $("status").hidden = false;
  } finally { polling = false; }
}

function setStatus(message) {
  $("status").textContent = message;
  $("status").hidden = !message;
}

async function requestRouter(action, input) {
  const response = await fetch(`/api/${action}`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Home-Setup": "1" },
    body: input ? JSON.stringify(input) : undefined,
    signal: AbortSignal.timeout(action === "diagnose" ? 26000 : 15000),
  });
  const result = await response.json();
  if (response.ok) return result;
  const errors = {
    invalidAddress: "أدخل عنوان IP محليًا، مثل 192.168.1.1.",
    invalidPort: "أدخل رقم منفذ من 1 إلى 65535.",
    routerNotReady: "تعذر التحقق من الراوتر قبل الربط. أعد فحصه.",
    networkChanged: "تغيّر اتصال ويندوز. اتصل بشبكة الراوتر المقصود وأعد الفحص.",
    invalidPublicHost: "أدخل اسم مضيف مثل control.example.com.",
    invalidCredentials: "تحقق من اسم مستخدم إدارة الراوتر وكلمة المرور.",
    missingCredentials: "أدخل كلمة مرور إدارة الراوتر.",
    huaweiRuntimeMissing: phases.huaweiRuntimeMissing,
    adapterUnavailable: "تعذر التعرف على محول شبكة ويندوز الذي يصل إلى الراوتر.",
    connectorAlreadyRunning: "خدمة الربط تعمل بالفعل. استخدم صفحة الإعداد التي بدأت منها الربط أو أغلق نافذة الربط القديمة.",
    busy: "عملية الربط جارية. انتظر لحظات.",
    stopFailed: "تعذر إيقاف الربط من صفحة الإعداد.",
    invalidQuery: "أدخل حرفين على الأقل من اسم الموديل أو رقم الإصدار.",
    catalogUnavailable: "تعذر فتح دليل التوافق المحلي.",
  };
  throw new Error(errors[result.error] || "تعذر إتمام الطلب.");
}

async function submitRouter(action) {
  if (busy) return;
  busy = true;
  setWorking(true);
  setStatus(action === "stop" ? "جارٍ إيقاف الربط…" : phases.starting);
  let refreshAfter = false;
  try {
    if (action === "stop") {
      await requestRouter("stop");
      refreshAfter = true;
      return;
    }
    const input = routerInput();
    if (!input.address) {
      $("manual-settings").open = true;
      $("router-ip").focus();
      throw new Error("أدخل عنوان الراوتر ثم اضغط ربط الراوتر.");
    }
    if (action !== "install" || !canInstall(selectedRouter(input))) {
      latestRouter = await requestRouter(action === "diagnose" ? "diagnose" : "discover", input);
      renderRouter();
    }
    if (action !== "install" || !canInstall(selectedRouter(input)) || $("install").hidden) {
      setStatus("");
      return;
    }
    const credentials = needsRouterCredentials(selectedRouter(input));
    if (credentials && !$("router-password").value) {
      $("router-password").focus();
      setStatus("أدخل كلمة مرور إدارة الراوتر ثم اضغط الربط.");
      return;
    }
    const payload = credentials ? {
      ...input, username: $("router-username").value.trim() || "admin", password: $("router-password").value,
    } : input;
    $("router-password").value = "";
    await requestRouter("install", payload);
    refreshAfter = true;
  } catch (error) {
    setStatus(error.message);
  } finally {
    busy = false;
    if (refreshAfter) await check();
    else setWorking(work.includes(activePhase));
  }
}

const catalogStatuses = Object.freeze({
  supportedConnector: "طريقة ربط مدمجة في البرنامج. يُتحقق من الجهاز قبل الربط.",
  verifiedOpenWrtHardware: "مدرج في دليل أجهزة OpenWrt. تحقّق من إصدار العتاد والنظام المثبّت قبل الربط.",
  identificationOnly: "معروف في الدليل. التحكم بأجهزته غير متاح في هذه النسخة.",
});

function setCatalogStatus(message) {
  $("catalog-status").textContent = message;
  $("catalog-status").hidden = !message;
}

function renderCatalog(result) {
  if (!Array.isArray(result.matches)) throw new Error("تعذر قراءة دليل التوافق المحلي.");
  const results = $("catalog-results");
  for (const match of result.matches) {
    const item = document.createElement("div");
    item.className = "device";
    item.setAttribute("role", "listitem");
    const copy = document.createElement("div");
    copy.className = "device-copy";
    const heading = document.createElement("h3");
    heading.dir = "auto";
    heading.textContent = [match.vendor, match.model, match.revision].filter(Boolean).join(" — ");
    const status = document.createElement("p");
    status.textContent = Object.hasOwn(catalogStatuses, match.status) ? catalogStatuses[match.status]
      : "اقتراح من الدليل. يلزم التحقق من التوافق.";
    copy.append(heading, status);
    item.append(copy);
    try {
      const source = new URL(match.sourceUrl);
      if (source.protocol === "https:" && !source.username && !source.password) {
        const link = document.createElement("a");
        link.className = "secondary";
        link.textContent = "مصدر التوافق";
        link.href = source.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        item.append(link);
      }
    } catch { /* Entries can be used offline without a source link. */ }
    results.append(item);
  }
  results.hidden = result.matches.length === 0;
  setCatalogStatus(!result.matches.length ? "لم نجد هذا الموديل في الدليل المحلي. راجع الرقم على ملصق الراوتر."
    : result.exact ? "وجدنا مطابقة لبحثك في الدليل المحلي."
      : "هذه أقرب الأسماء في الدليل. طابق الموديل وإصدار العتاد مع الملصق قبل الربط.");
}

async function searchCatalog(event) {
  event.preventDefault();
  const field = $("catalog-query");
  const button = $("catalog-search");
  if (button.disabled) return;
  const query = field.value.trim();
  if (query.length < 2) {
    setCatalogStatus("أدخل حرفين على الأقل من اسم الموديل أو رقم الإصدار.");
    return;
  }
  $("catalog-results").replaceChildren();
  $("catalog-results").hidden = true;
  button.disabled = true;
  field.readOnly = true;
  setCatalogStatus("جارٍ البحث في الدليل المحلي…");
  try {
    renderCatalog(await requestRouter("catalog", { query }));
  } catch (error) {
    setCatalogStatus(error.message);
  } finally {
    button.disabled = false;
    field.readOnly = false;
  }
}

$("install-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!$("install").hidden) submitRouter("install");
});
$("catalog-form").addEventListener("submit", searchCatalog);
for (const id of ["discover", "diagnose", "stop"]) $(id).addEventListener("click", () => submitRouter(id));
for (const id of ["router-ip", "ssh-port"]) {
  $(id).addEventListener("input", () => {
    $("router-password").value = "";
    renderRouter();
  });
}
$("expected-model").addEventListener("input", renderRouter);

check();
setInterval(() => {
  if (!$("discover").disabled && initialized && !waitingForMain && activePhase !== "huaweiReady") return;
  check();
}, 1300);
