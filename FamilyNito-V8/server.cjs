'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { spawn, execFile } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { pipeline } = require('node:stream/promises');
const qrcode = require('qrcode-generator');
const { Engine, zoneTime } = require('./engine.cjs');
const { Access, failure } = require('./access.cjs');
const { FamilyCommunication } = require('./family-communication.cjs');
const { createGateway, routerIdentity } = require('./gateway.cjs');
const { Notifications } = require('./push.cjs');
const { configuredPhoneOrigin, configuredHomeAccess, homeNetworkContains, requestOrigin, tailnetUrl, HOME_PORT } = require('./remote-access.cjs');
const { FamilyBackup, MAX_BACKUP } = require('./backup.cjs');
const { WifiPresence } = require('./presence.cjs');
const { configureWindowsPhone } = require('./phone-setup.cjs');
const { catalogEntries, identifyRouter, matchRouterName } = require('./router-catalog.cjs');
const { inspectRouter, validateRouterAuthTarget } = require('./router-discovery.cjs');
const { diagnoseRouter } = require('./router-diagnose.cjs');
const { createAssistant, readConfig: readAssistantConfig } = require('./assistant.cjs');
const { createKnowledgeUpdater } = require('./knowledge-update.cjs');
const { createUpdateChecker } = require('./update-check.cjs');
const { recognizeBrand, notRouter } = require('./router-knowledge.cjs');
const { createRouterVerifier, safeSteps } = require('./router-auth.cjs');
const { createRouterService } = require('./router-service.cjs');
const { DEVICE_TYPES, matchInventoryPeer, onLinkCandidates } = require('./device-identification.cjs');
const { detectAdvertisedTypes } = require('./device-dns-sd.cjs');
const { detectUpnpTypes } = require('./device-upnp.cjs');
const { readFingTypes, validFingKey } = require('./device-fing.cjs');
const { readFingerbankTypes, validFingerbankKey } = require('./device-fingerbank.cjs');
const { createDhcpWatcher } = require('./device-dhcp.cjs');
const { createPortalServer } = require('./device-portal.cjs');
const { sendWake, broadcastFor } = require('./device-wake.cjs');
const { createWindowsDnsFilter } = require('./local-dns-policy.cjs');

const ASSETS = {
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/login.html': ['login.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/mobile-install.js': ['mobile-install.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/login.js': ['login.js', 'text/javascript; charset=utf-8'],
  '/logo.png': ['logo.png', 'image/png'],
  '/logo-dark.png': ['logo-dark.png', 'image/png'],
  '/app-icon-192.png': ['app-icon-192.png', 'image/png'],
  '/app-icon-512.png': ['app-icon-512.png', 'image/png'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/app-icon-maskable-512.png': ['app-icon-maskable-512.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/fonts/IBMPlexSansArabic-Regular.ttf': ['fonts/IBMPlexSansArabic-Regular.ttf', 'font/ttf'],
  '/fonts/IBMPlexSansArabic-Medium.ttf': ['fonts/IBMPlexSansArabic-Medium.ttf', 'font/ttf'],
  '/fonts/IBMPlexSansArabic-SemiBold.ttf': ['fonts/IBMPlexSansArabic-SemiBold.ttf', 'font/ttf'],
  '/fonts/IBMPlexSansArabic-Bold.ttf': ['fonts/IBMPlexSansArabic-Bold.ttf', 'font/ttf'],
};
const OWNER = new Set(['person.add', 'person.rename', 'person.setAdult', 'person.remove', 'device.add', 'device.rename', 'device.assign', 'device.wifiAlert',
  'wifi.events.clear', 'settings.update',
  'report.clear', 'network.refresh', 'network.inspect', 'network.diagnose', 'network.knowledge.update', 'network.verifyRouter', 'network.connectRouter', 'network.deviceLabel',
  'network.detectDeviceTypes', 'network.identifyDevice', 'network.deviceReview', 'network.fing.save', 'network.fing.remove', 'network.fing.stabilize', 'network.fingerbank.save', 'network.fingerbank.remove',
  'network.configureWindowsFilter', 'network.refreshWindowsFilter', 'network.wifi.read', 'network.wifi.update', 'network.dnsTakeover',
  'network.approval.configure', 'network.approval.decide', 'network.portal.configure', 'system.health.check', 'system.health.fix', 'system.update.check', 'system.update.apply', 'assistant.check', 'device.wake',
  'grant.create', 'grant.revoke', 'pair.create', 'chat.toggle', 'chat.schedule.save',
  'chat.schedule.clear', 'backup.resume', 'security.mfa.begin', 'security.mfa.confirm', 'security.mfa.disable', 'security.recovery.codes']);
const SHARED = new Set(['policy.setState', 'request.decide', 'device.block', 'device.unblock']);
const FULL = new Set(['schedule.save', 'schedule.remove', 'rule.save', 'rule.remove', 'mode.set']);
const CHILD = new Set(['request.create', 'chat.send', 'chat.urgent', 'person.consent']);
const CHAT = new Set(['chat.toggle', 'chat.send', 'chat.urgent', 'chat.schedule.save', 'chat.schedule.clear']);
const SECURITY = new Set(['security.mfa.begin', 'security.mfa.confirm', 'security.mfa.disable', 'security.recovery.codes']);
const OWNER_SETUP = '/api/owner/setup';
const MOBILE_QR = '/api/mobile-qr';
const HOME_CERTIFICATE = '/api/home-ca';
const PHONE_SETUP = '/api/phone-setup';
const ROUTER_TOOL = '/api/router-tool';
const ROUTER_TOOL_FILES = new Map([
  ['openwrt', 'FamilyNito-V8-OpenWrt-8.0.31.zip'],
]);
const ROUTER_CHECKS = new Set(['network.inspect', 'network.diagnose', 'network.verifyRouter', 'network.connectRouter']);
const FING_KEY_LABEL = 'device-identification:fing-local-api';
const FINGERBANK_KEY_LABEL = 'device-identification:fingerbank-cloud-api';
const ROUTER_LOGIN_FAILURES = new Map([
  ['identityMismatch', [409, 'الراوتر لم يؤكد الموديل المحدد. راجع الموديل وعنوان الإدارة.']],
  ['loginFailed', [422, 'لم يقبل الراوتر بيانات الإدارة. تحقق من اسم المستخدم وكلمة مرور الإدارة، ثم أعد المحاولة.']],
  ['unavailable', [503, 'تعذر تأكيد استجابة الراوتر أو قراءة قائمة الأجهزة. افتح صفحة إدارته وتحقق من الاتصال.']],
  ['invalidInput', [400, 'تحقق من عنوان الراوتر والموديل وبيانات الإدارة.']],
]);
const DELEGATE_ENROLLMENT = '/api/delegate/enrollment';
const PUSH = new Set(['push.subscribe', 'push.unsubscribe']);
const CONTENT_CHANGES = new Set(['rule.save', 'rule.remove', 'settings.update']);
const EFFECTS = new Set([...SHARED, 'person.quota', 'quota.extra', 'schedule.save', 'schedule.remove', 'mode.set', 'device.add',
  'device.assign', 'person.remove', 'person.consent', 'person.setAdult', 'network.refresh', 'backup.resume', ...CONTENT_CHANGES]);
const TRANSPORT_FAILURES = new Set(['gatewayTimeout', 'gatewayUnavailable', 'gatewayAuth']);
const LINK_FAILURE_STATUS = {
  gatewayAuth: 'موصل الراوتر ردّ، لكنه رفض بيانات الدخول. راجع حساب إدارة الموصل.',
  gatewayTimeout: 'لم يستجب موصل الراوتر في الوقت المحدد.',
  gatewayUnavailable: 'موصل الراوتر غير متصل. تحقق من تشغيله على كمبيوتر البيت.',
  gatewayUnsupported: 'استجاب عنوان الربط، لكن FamilyNito لم يتحقق من وجود موصل تشغيل مدعوم.',
};


// يشغّل سكربت بصلاحية المسؤول؛ يظهر لصاحب الكمبيوتر طلب موافقة ويندوز.
function runElevated(name, missing) {
  const script = path.join(__dirname, name);
  if (!fs.existsSync(script)) return Promise.reject(Object.assign(new Error(missing), { status: 409 }));
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = `Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','"${script.replace(/'/g, "''")}"'`;
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, stdio: 'ignore' });
    child.once('error', () => reject(Object.assign(new Error('تعذر تشغيل أداة الإعداد.'), { status: 500 })));
    child.once('exit', (code) => (code === 0 ? resolve()
      : reject(Object.assign(new Error('لم تُمنح صلاحية المسؤول. اضغط «نعم» في رسالة ويندوز.'), { status: 409 }))));
  });
}

// إصلاح صامت عبر مهمة الصيانة المسجّلة (بلا نافذة إذن)؛ يفشل إن لم تُسجَّل بعد.
function runMaintenanceTask() {
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe'), ['/Run', '/TN', 'FamilyNito Maintenance'], { windowsHide: true, stdio: 'ignore' });
    child.once('error', () => reject(new Error('schtasks')));
    child.once('exit', (code) => (code === 0 ? resolve(true) : reject(Object.assign(new Error('no-task'), { code }))));
  });
}

function stabilizeFing() {
  return runElevated('Fing-Stable.ps1', 'أداة تثبيت Fing غير موجودة في هذه النسخة.');
}

// فحص جاهزية التشغيل 24 ساعة (قراءة فقط).
function readSystemHealth() {
  const script = path.join(__dirname, 'Read-SystemHealth.ps1');
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, timeout: 60_000, maxBuffer: 262_144 }, (error, stdout) => {
        if (error) {
          error.healthReason = error.killed || error.signal ? 'timeout' : `exit:${error.code ?? '?'}`;
          return reject(error);
        }
        // نأخذ آخر سطر JSON فقط؛ قد تسبقه تحذيرات من ويندوز.
        const lines = String(stdout).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const json = [...lines].reverse().find((line) => line.startsWith('{') && line.endsWith('}')) || '{}';
        try { resolve(JSON.parse(json)); } catch (parse) { parse.healthReason = 'parse'; reject(parse); }
      });
  });
}

// يحوّل نتيجة الفحص إلى بنود واضحة بعلامة خضراء أو تنبيه.
function healthItems(raw = {}) {
  const items = [];
  const hours = raw.activeHours;
  items.push({ id: 'activeHours', ok: Boolean(hours && hours.span >= 12), critical: true,
    title: 'تحديثات ويندوز لا تعيد التشغيل نهارًا',
    detail: hours ? `ساعات النشاط من ${hours.start}:00 إلى ${hours.end}:00 (${hours.span} ساعة).` : 'ساعات النشاط غير مضبوطة.' });
  items.push({ id: 'startup', ok: raw.startup === true, critical: true, title: 'FamilyNito يبدأ مع ويندوز',
    detail: raw.startup ? 'موجود في بدء التشغيل.' : 'غير موجود في بدء التشغيل — أعد تثبيت البرنامج.' });
  items.push({ id: 'sleep', ok: true, critical: false, title: 'الكمبيوتر لا يدخل السكون',
    detail: raw.sleepAcSeconds === 0 ? 'السكون متوقف على الكهرباء.' : 'FamilyNito يمنع السكون ما دام يعمل.' });
  if (typeof raw.adapterPowerSaving === 'boolean') {
    items.push({ id: 'adapterPower', ok: !raw.adapterPowerSaving, critical: true, title: 'بطاقة الشبكة لا تنطفئ لتوفير الطاقة',
      detail: raw.adapterPowerSaving ? 'ويندوز مسموح له بإطفاء بطاقة الشبكة.' : 'مضبوطة.' });
  }
  if (typeof raw.dnsFirewall === 'string') {
    items.push({ id: 'dnsFirewall', ok: raw.dnsFirewall === 'allowed', critical: true, title: 'جدار الحماية يسمح لأجهزة البيت بالوصول إلى فلترة DNS',
      detail: raw.dnsFirewall === 'allowed' ? 'مسموح (منفذ 53).'
        : raw.dnsFirewall === 'blocked' ? 'ويندوز يحظر FamilyNito في جدار الحماية؛ الأجهزة التي تمر على الفلترة لن تفتح الإنترنت. اضغط «إصلاح».'
        : 'لا توجد قاعدة سماح لمنفذ 53؛ قد لا تصل طلبات الأجهزة إلى الفلترة. اضغط «إصلاح».' });
  }
  items.push({ id: 'wired', ok: raw.connection?.wired === true, critical: false, title: 'الكمبيوتر موصول بالراوتر بكيبل',
    detail: raw.connection ? (raw.connection.wired ? 'متصل بكيبل — الأثبت.' : 'متصل بالواي فاي — يُفضّل الكيبل.') : 'تعذر تحديد نوع الاتصال.' });
  items.push({ id: 'autoLogon', ok: raw.autoLogon === true, critical: false, title: 'تسجيل الدخول التلقائي بعد إعادة التشغيل',
    detail: raw.autoLogon ? 'مفعّل.' : 'غير مفعّل: بعد إعادة التشغيل يحتاج البرنامج تسجيل دخولك. (اختياري — قرار أمان)' });
  items.push({ id: 'power', ok: null, critical: false, title: 'التشغيل بعد انقطاع الكهرباء',
    detail: 'يُضبط من إعدادات BIOS («Restore on AC Power Loss») إن كان جهازك يدعمه.' });
  return items;
}

function allowed(actor, action) {
  if (PUSH.has(action)) return actor.role === 'owner' || actor.role === 'child';
  if (actor.role === 'child') return CHILD.has(action);
  if (actor.role === 'delegate') return action === 'person.consent' || SHARED.has(action) || (actor.rights === 'full' && FULL.has(action));
  return actor.role === 'owner' && (OWNER.has(action) || SHARED.has(action) || FULL.has(action) || action === 'chat.send');
}

function persistentKey(directory) {
  const filename = path.join(directory, 'private.key');
  try { fs.writeFileSync(filename, randomBytes(32), { mode: 0o600, flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const key = fs.readFileSync(filename);
  if (key.length !== 32) throw failure(503, 'مفتاح التخزين المحلي غير صالح.');
  return key;
}

function cookie(token, secure) {
  const attrs = `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
  return token ? `family_nito=${token}; ${attrs}` : `family_nito=; ${attrs}; Max-Age=0`;
}

function incomingToken(req) {
  return /(?:^|;\s*)family_nito=([A-Za-z0-9_-]+)(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}

async function readInput(req, limit = 8192) {
  const type = req.headers['content-type']?.split(';', 1)[0].trim();
  if (type !== 'application/json') throw failure(415, 'صيغة الطلب غير متاحة.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw failure(413, 'الطلب أكبر من الحد المسموح.');
    chunks.push(chunk);
  }
  let fields;
  try { fields = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw failure(400, 'بيانات الطلب غير صالحة.'); }
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw failure(400, 'بيانات الطلب غير صالحة.');
  return fields;
}

function start(options) {
  const { directory, origin, bind, tls, gatewayConfig, password } = options;
  const website = new URL(origin);
  const secure = website.protocol === 'https:';
  if (!['http:', 'https:'].includes(website.protocol) || website.href !== `${website.origin}/`
    || (secure && !tls) || (!secure && (website.hostname !== '127.0.0.1' || bind !== '127.0.0.1'))) {
    throw failure(503, 'الاتصال خارج الكمبيوتر يحتاج HTTPS وعنوانًا مطابقًا للشهادة.');
  }
  let tailnet = options.phoneOrigin ? tailnetUrl(options.phoneOrigin) : null;
  if (tailnet && (secure || bind !== '127.0.0.1')) throw failure(503, 'ربط Tailscale يتطلب تشغيل خادم FamilyNito المحلي.');
  const initialHome = secure ? undefined : options.homeAccess;
  let homeAccess = options.homeAccessError ? { ready: false, message: options.homeAccessError } : null;
  if (initialHome) homeAccess = { ready: false, message: 'بانتظار تشغيل رابط البيت.' };
  else if (options.homeAccess) homeAccess = { ready: false, message: 'إعداد رابط البيت يحتاج وضع تشغيل الكمبيوتر الافتراضي.' };
  let remoteMobileUrl = (tailnet || (secure ? website : null))?.origin;
  let mobileUrl = remoteMobileUrl;
  let homeService;
  let closing = false;
  let startupHome = Promise.resolve();
  let setup = { mode: null, status: 'idle', message: '' };
  let setupAbort;
  const mobileQrImages = new Map();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(directory, 'family-nito.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
  const engine = new Engine(db);
  const storageKey = persistentKey(directory);
  const access = new Access(db, password, storageKey);
  const communication = new FamilyCommunication(db, storageKey);
  const backup = new FamilyBackup(db, engine, communication);
  const knowledge = createKnowledgeUpdater({ file: path.join(directory, 'router-knowledge.json'),
    config: options.knowledgeConfig || options.assistantConfig || {},
    ...(options.knowledgeFetch ? { fetchImpl: options.knowledgeFetch } : {}) });
  const assistant = createAssistant({ db, version: require('./package.json').version, latestVersion: () => updateChecker.info().latest,
    config: options.assistantConfig || { url: '' }, ...(options.assistantFetch ? { fetchImpl: options.assistantFetch } : {}) });
  // التحديث التلقائي من GitHub: فحص يومي، والتثبيت بضغطة من المالك على كمبيوتر البيت.
  const appVersion = require('./package.json').version;
  let updatePublicKey = null;
  try { updatePublicKey = fs.readFileSync(path.join(__dirname, 'update-public.pem')); } catch { /* نسخة تطوير بلا مفتاح */ }
  const updateChecker = createUpdateChecker({ version: appVersion, file: path.join(directory, 'update-state.json'), publicKey: updatePublicKey,
    ...(options.updateUrl ? { url: options.updateUrl } : {}), ...(options.updateFetch ? { fetchImpl: options.updateFetch } : {}),
    ...(options.updateLaunch ? { launch: options.updateLaunch } : {}) });
  const presence = new WifiPresence(db, options.presenceOptions);
  const windowsFilter = createWindowsDnsFilter(db, { ...(options.windowsFilter || { available: false }),
    onVpnAttempt: (mac) => {
      const device = engine.state().devices.find((entry) => entry.mac === mac);
      const label = device?.n ? `«${device.n}»` : 'جهاز محجوب';
      dispatch('owner', 'vpn', `حاول ${label} الوصول إلى برنامج VPN أو DNS مشفّر لتجاوز الحجب، ومنعه FamilyNito.`);
      const person = device?.p;
      if (person) dailyNotes.vpn.set(person, (dailyNotes.vpn.get(person) ?? 0) + 1);
    },
    // كشف مشاركة الإنترنت: الجهاز يرسل فحوص اتصال لأنظمة مختلفة = أجهزة أخرى متصلة من خلاله.
    portalFor: (mac) => portalMacs.has(mac),
    osOf: (mac) => {
      const os = portalKnown.get(mac)?.os || dhcpKnown.get(mac)?.os;
      return os === 'iOS' || os === 'macOS' ? 'apple' : os === 'Android' ? 'android' : os === 'Windows' ? 'windows' : null;
    },
    onSharing: (mac, families) => {
      const model = engine.state();
      const device = model.devices.find((entry) => entry.mac === mac);
      const person = device && model.people.find((entry) => entry.id === device.p);
      const label = device ? `«${device.n}»${person ? ` (${person.n})` : ''}` : `الجهاز ${mac}`;
      dispatch('owner', 'sharing', `يبدو أن ${label} يشارك الإنترنت مع أجهزة أخرى (ظهرت منه إشارات ${families.join(' و')}). افتح FamilyNito لقطعه إذا لزم.`);
      if (person) dailyNotes.sharing.set(person.id, (dailyNotes.sharing.get(person.id) ?? 0) + 1);
    } });
  // تنبيهات الحصة اليومية والتقرير المسائي (مرة واحدة في اليوم).
  const dailyNotes = { day: null, quota: new Set(), reported: false, vpn: new Map(), sharing: new Map() };
  const reportHour = options.reportHour ?? 21;
  function familyAlerts(now = Date.now()) {
    const model = engine.state(now);
    const zone = model.settings.timezone;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
    if (dailyNotes.day !== day) Object.assign(dailyNotes, { day, quota: new Set(), reported: false, vpn: new Map(), sharing: new Map() });
    for (const person of model.people) {
      const usage = model.usage?.[person.id];
      if (!usage?.quota || dailyNotes.quota.has(person.id) || usage.minutes < usage.quota + usage.extra) continue;
      dailyNotes.quota.add(person.id);
      dispatch('owner', 'quota', `انتهت حصة «${person.n}» اليومية وفُصل الإنترنت عن أجهزته. يمكنك إضافة 30 دقيقة من FamilyNito.`);
    }
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(now));
    if (!dailyNotes.reported && hour >= reportHour) {
      dailyNotes.reported = true;
      const lines = model.people.filter((person) => !person.adult || person.consentedAt).map((person) => {
        const minutes = model.usage?.[person.id]?.minutes ?? 0;
        const vpn = dailyNotes.vpn.get(person.id) ?? 0;
        const sharing = dailyNotes.sharing.get(person.id) ?? 0;
        return `${person.n}: ${Math.floor(minutes / 60)}س ${minutes % 60}د${vpn ? `، محاولات VPN ${vpn}` : ''}${sharing ? `، مشاركة إنترنت ${sharing}` : ''}`;
      });
      if (lines.length) dispatch('owner', 'report', `تقرير اليوم — ${lines.slice(0, 8).join(' • ')}`);
    }
  }
  let notifications = new Notifications(db, mobileUrl || initialHome?.origin.origin, options.pushProvider);
  db.exec(`CREATE TABLE IF NOT EXISTS access_notices (
    device_id INTEGER PRIMARY KEY, assignment INTEGER NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS fing_local_api (id INTEGER PRIMARY KEY CHECK (id = 1), encrypted TEXT NOT NULL)`);
  const findFingKey = db.prepare('SELECT encrypted FROM fing_local_api WHERE id = 1');
  const saveFingKey = db.prepare(`INSERT INTO fing_local_api VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET encrypted = excluded.encrypted`);
  const removeFingKey = db.prepare('DELETE FROM fing_local_api WHERE id = 1');
  db.exec('CREATE TABLE IF NOT EXISTS fingerbank_api (id INTEGER PRIMARY KEY CHECK (id = 1), encrypted TEXT NOT NULL)');
  const findFingerbankKey = db.prepare('SELECT encrypted FROM fingerbank_api WHERE id = 1');
  const saveFingerbankKey = db.prepare(`INSERT INTO fingerbank_api VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET encrypted = excluded.encrypted`);
  const removeFingerbankKey = db.prepare('DELETE FROM fingerbank_api WHERE id = 1');
  // بصمات DHCP المحفوظة لكل عنوان MAC (تبقى بعد إعادة التشغيل).
  db.exec(`CREATE TABLE IF NOT EXISTS dhcp_seen (mac TEXT PRIMARY KEY, type TEXT NOT NULL, model TEXT, os TEXT,
    hostname TEXT, seen_at INTEGER NOT NULL)`);
  const saveDhcp = db.prepare(`INSERT INTO dhcp_seen VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(mac) DO UPDATE SET
    type = excluded.type, model = excluded.model, os = excluded.os, hostname = excluded.hostname, seen_at = excluded.seen_at`);
  const dhcpKnown = new Map(db.prepare('SELECT mac, type, model, os, hostname FROM dhcp_seen ORDER BY seen_at DESC LIMIT 2000').all()
    .map((row) => [row.mac, { type: row.type, model: row.model, os: row.os, hostname: row.hostname, source: 'dhcp' }]));
  const dhcpWatcher = options.dhcpWatcher === false ? null : (options.dhcpWatcher || (process.platform === 'win32' ? createDhcpWatcher : null))?.({
    onSeen(info, guess) {
      if (!guess?.type) return;
      const previous = dhcpKnown.get(info.mac);
      const entry = { type: guess.type, model: guess.model || previous?.model || null, os: guess.os || null,
        hostname: info.hostname || previous?.hostname || null, source: 'dhcp' };
      if (previous && previous.type === entry.type && previous.model === entry.model && previous.hostname === entry.hostname) return;
      dhcpKnown.set(info.mac, entry);
      try { saveDhcp.run(info.mac, entry.type, entry.model, entry.os, entry.hostname, Date.now()); } catch { /* اختياري */ }
    },
  }) || null;
  // تحويل DNS من الراوتر: الراوتر يعطي كل جهاز عنوان كمبيوتر FamilyNito (والراوتر احتياطًا).
  db.exec(`CREATE TABLE IF NOT EXISTS dns_takeover (id INTEGER PRIMARY KEY CHECK (id = 1), wanted INTEGER NOT NULL,
    applied TEXT, router TEXT, at INTEGER NOT NULL)`);
  const readTakeover = db.prepare('SELECT wanted, applied, router FROM dns_takeover WHERE id = 1');
  const writeTakeover = db.prepare(`INSERT INTO dns_takeover VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
    wanted = excluded.wanted, applied = excluded.applied, router = excluded.router, at = excluded.at`);
  let takeoverMessage = '';
  let takeoverBusy = false;
  let filterDownSince = 0;
  function takeoverState() {
    const row = readTakeover.get();
    return { wanted: Boolean(row?.wanted), applied: row?.applied || null, message: takeoverMessage, busy: takeoverBusy };
  }
  async function applyTakeover(address) {
    const before = await gateway.readDhcpDns();
    const routerAddress = before.routerAddress || network.router?.address || '';
    const result = await gateway.setDhcpDns({ primary: address, secondary: routerAddress });
    if (!result.manual || result.primary !== address) throw failure(502, 'لم يؤكد الراوتر تحويل DNS.');
    writeTakeover.run(1, address, routerAddress, Date.now());
    takeoverMessage = '';
    return result;
  }
  async function releaseTakeover(wanted) {
    const row = readTakeover.get();
    if (row?.applied) await gateway.setDhcpDns({ automatic: true });
    writeTakeover.run(wanted ? 1 : 0, null, row?.router || null, Date.now());
  }
  // مراقبة: إذا توقف محرك الفلترة دقيقة ونصف نُرجع الراوتر حتى لا ينقطع الإنترنت، ونعيد التحويل عند عودته.
  async function watchTakeover() {
    let row = readTakeover.get();
    // لم يُضبط «الفلترة على كل البيت» من قبل: نفعّله تلقائيًا أول مرة تتوفر فيها الشروط (راوتر مربوط يدعمه + محرك فلترة جاهز).
    if (!row && !takeoverBusy && !closing && network.ready && typeof gateway.setDhcpDns === 'function' && engine.state().settings.autoDnsFilter !== false) {
      const filter = windowsFilter.report(false);
      if (filter.enabled && filter.status === 'ready' && filter.address) {
        takeoverBusy = true;
        try {
          await applyTakeover(filter.address);
          dispatch('owner', 'dns', 'فُعّلت فلترة DNS على كل أجهزة البيت تلقائيًا. تنتقل الأجهزة إليها عند اتصالها القادم.');
        } catch (error) {
          writeTakeover.run(0, null, null, Date.now()); // لا نعيد المحاولة تلقائيًا؛ السبب يظهر في البطاقة
          takeoverMessage = `آخر محاولة تلقائية لم تنجح: ${error.message || 'تعذر تغيير إعداد DNS في الراوتر.'}`;
        } finally { takeoverBusy = false; }
        return;
      }
    }
    if (!row?.wanted || takeoverBusy || closing || !network.ready || typeof gateway.setDhcpDns !== 'function') return;
    const filter = windowsFilter.report(false);
    const ready = filter.status === 'ready' && filter.address;
    if (!ready) {
      filterDownSince ||= Date.now();
      if (row.applied && Date.now() - filterDownSince > 90_000) {
        takeoverBusy = true;
        try {
          await releaseTakeover(true);
          takeoverMessage = 'توقف محرك الفلترة، فأُرجع الراوتر لوضعه الطبيعي مؤقتًا. سيُعاد التحويل تلقائيًا عند عودته.';
          dispatch('owner', 'dns', takeoverMessage);
        } catch { takeoverMessage = 'تعذر إرجاع الراوتر تلقائيًا. افتح FamilyNito واضغط «إرجاع الراوتر لوضعه الطبيعي».'; }
        finally { takeoverBusy = false; }
      }
      return;
    }
    filterDownSince = 0;
    if (row.applied === filter.address) return;
    takeoverBusy = true;
    try { await applyTakeover(filter.address); } catch (error) { takeoverMessage = error.message || 'تعذر إعادة تحويل DNS.'; }
    finally { takeoverBusy = false; }
  }
  // موافقة المالك على الأجهزة الجديدة: كل جهاز جديد يُقطع حتى يوافق المالك.
  // «الأجهزة العامة» (تلفزيون، ألعاب، طابعة...) لها إنترنت دائمًا ولا تتأثر بقواعد الأبناء.
  db.exec(`CREATE TABLE IF NOT EXISTS device_approval_settings (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL,
    auto_general INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS device_approval (mac TEXT PRIMARY KEY, status TEXT NOT NULL, name TEXT, type TEXT,
    first_seen INTEGER NOT NULL, paused_by_us INTEGER NOT NULL DEFAULT 0, decided_at INTEGER)`);
  const readApprovalSettings = db.prepare('SELECT enabled, auto_general FROM device_approval_settings WHERE id = 1');
  const writeApprovalSettings = db.prepare(`INSERT INTO device_approval_settings VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET
    enabled = excluded.enabled, auto_general = excluded.auto_general`);
  const approvalRows = db.prepare('SELECT mac, status, name, type, first_seen, paused_by_us FROM device_approval');
  const findApproval = db.prepare('SELECT mac, status, paused_by_us FROM device_approval WHERE mac = ?');
  const insertApproval = db.prepare(`INSERT OR IGNORE INTO device_approval (mac, status, name, type, first_seen) VALUES (?, ?, ?, ?, ?)`);
  const decideApproval = db.prepare(`INSERT INTO device_approval (mac, status, name, type, first_seen, decided_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(mac) DO UPDATE SET status = excluded.status, decided_at = excluded.decided_at,
    name = COALESCE(excluded.name, device_approval.name), type = COALESCE(excluded.type, device_approval.type)`);
  const markPausedByUs = db.prepare('UPDATE device_approval SET paused_by_us = ? WHERE mac = ?');
  const GENERAL_TYPES = new Set(['تلفزيون', 'ألعاب', 'بلايستيشن', 'طابعة', 'جهاز بث', 'كاميرا', 'سماعة', 'راوتر']);
  function approvalSettings() {
    const row = readApprovalSettings.get();
    return { enabled: Boolean(row?.enabled), autoGeneral: row ? Boolean(row.auto_general) : true };
  }
  function approvalState(deviceInventory) {
    const settings = approvalSettings();
    const inventory = new Map((deviceInventory?.devices || []).map((device) => [device.mac, device]));
    const rows = approvalRows.all().map((row) => {
      const seen = inventory.get(row.mac);
      return { mac: row.mac, status: row.status, name: seen?.alias || seen?.name || row.name || null,
        type: seen?.userType || seen?.type || row.type || null, address: seen?.address || null,
        presence: seen?.presence || 'unknown', firstSeen: row.first_seen };
    });
    return { ...settings, pending: rows.filter((row) => row.status === 'pending').sort((a, b) => b.firstSeen - a.firstSeen).slice(0, 50),
      general: rows.filter((row) => row.status === 'general').slice(0, 100),
      blocked: rows.filter((row) => row.status === 'blocked').slice(0, 50) };
  }
  // تُستدعى بعد كل قراءة للراوتر: تسجّل الأجهزة الجديدة وتقطعها، وتعيد الإنترنت لما وافق عليه المالك.
  async function enforceApproval(report) {
    const settings = approvalSettings();
    const registered = new Set(engine.state().devices.map((device) => device.mac));
    const types = new Map(applyAdvertisedTypes(engine.state().deviceInventory?.devices || [])
      .map((device) => [device.mac, device.userType || device.type]));
    const fresh = [];
    for (const device of report.devices) {
      if (!device.mac || !device.canControl) continue;
      let row = findApproval.get(device.mac);
      if (registered.has(device.mac)) {
        // جهاز صار مسجلًا لأحد الأبناء: نرفع قطع «الجهاز الجديد» ونترك التحكم لسياسة الابن.
        if (row?.paused_by_us) {
          try {
            if (device.currentPaused === true) report = await gateway.setPaused(device.mac, false, report, routerIdentity(report));
            markPausedByUs.run(0, device.mac);
            decideApproval.run(device.mac, 'approved', null, null, Date.now(), Date.now());
          } catch { /* يُعاد في الدورة القادمة */ }
        }
        continue;
      }
      if (!row && settings.enabled && device.presence === 'connected') {
        const type = types.get(device.mac) || null;
        const status = settings.autoGeneral && GENERAL_TYPES.has(type) ? 'general' : 'pending';
        insertApproval.run(device.mac, status, String(device.hostname || device.name || '').slice(0, 80) || null, type, Date.now());
        row = findApproval.get(device.mac);
        if (status === 'pending') fresh.push(device);
      }
      if (!row) continue;
      // مع بوابة التعريف لا نحظر الجهاز المنتظر من الواي فاي، بل نوجّهه إلى صفحة الشروط حتى يوافق المالك.
      const block = settings.enabled && (row.status === 'blocked' || (row.status === 'pending' && !portalActive()));
      try {
        if (block && device.currentPaused !== true) {
          const verified = await gateway.setPaused(device.mac, true, report, routerIdentity(report));
          report = verified;
          markPausedByUs.run(1, device.mac);
        } else if (!block && row.paused_by_us) {
          if (device.currentPaused === true) report = await gateway.setPaused(device.mac, false, report, routerIdentity(report));
          markPausedByUs.run(0, device.mac);
        }
      } catch (error) {
        approvalMessage = 'تعذر تطبيق قطع جهاز جديد على الراوتر (قد تكون قائمة الحظر في الراوتر ممتلئة).';
        if (TRANSPORT_FAILURES.has(error?.code)) break;
      }
    }
    if (fresh.length) {
      const names = fresh.slice(0, 3).map((d) => `«${String(d.hostname || d.name || d.mac).slice(0, 40)}»`).join('، ');
      dispatch('owner', 'device', `جهاز جديد ينتظر موافقتك: ${names}${fresh.length > 3 ? ` و${fresh.length - 3} غيرها` : ''}. الإنترنت مقطوع عنه حتى توافق من FamilyNito.`);
    }
    return report;
  }
  let approvalMessage = '';
  let lastRouterDevices = [];
  let systemHealth = null;
  let healthPending = null;
  let lastAutoFix = 0;
  async function checkHealth(force = false) {
    if (healthPending) return healthPending;
    if (!force && systemHealth && Date.now() - systemHealth.checkedAt < 10 * 60_000) return systemHealth;
    const reader = options.readSystemHealth || (process.platform === 'win32' ? readSystemHealth : null);
    if (!reader) return null;
    healthPending = (async () => {
      try {
        let items = healthItems(await reader());
        // إصلاح تلقائي صامت: إن وُجد بند حرج غير مضبوط ومهمة الصيانة مسجّلة، نشغّلها ونعيد الفحص (مرة كل ساعة).
        if (process.platform === 'win32' && !options.readSystemHealth && items.some((item) => item.critical && item.ok === false)
            && Date.now() - lastAutoFix > 60 * 60_000) {
          lastAutoFix = Date.now();
          try { await runMaintenanceTask(); await new Promise((resolve) => setTimeout(resolve, 8000)); items = healthItems(await reader()); } catch { /* تحتاج إذنًا لأول مرة */ }
        }
        systemHealth = { items, ready: items.filter((item) => item.critical).every((item) => item.ok), checkedAt: Date.now() };
      } catch (error) {
        const reason = error?.healthReason === 'timeout' ? 'استغرق الفحص وقتًا أطول من المعتاد.' : error?.healthReason === 'parse' ? 'أعاد ويندوز نتيجة غير مفهومة.' : 'لم تعمل أداة الفحص.';
        // نحتفظ بآخر نتيجة ناجحة حتى لا تختفي العلامات الخضراء بسبب فشل مؤقت.
        systemHealth = systemHealth?.items?.length
          ? { ...systemHealth, stale: true, error: `تعذر تحديث الفحص الآن (${reason}) — النتيجة المعروضة من آخر فحص ناجح.`, checkedAt: Date.now() }
          : { items: [], ready: false, error: `تعذر فحص إعدادات ويندوز: ${reason} اضغط «فحص من جديد».`, checkedAt: Date.now() };
      }
      return systemHealth;
    })().finally(() => { healthPending = null; });
    return healthPending;
  }

  // بوابة التعريف: الأجهزة غير المعروفة (والجديدة) تُطلب منها الموافقة على شروط المالك وتعريف نوعها.
  db.exec(`CREATE TABLE IF NOT EXISTS portal_settings (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL, terms TEXT);
    CREATE TABLE IF NOT EXISTS device_portal (mac TEXT PRIMARY KEY, type TEXT NOT NULL, model TEXT, os TEXT, accepted_at INTEGER NOT NULL)`);
  const DEFAULT_TERMS = 'الإنترنت في البيت متاح بأوقات يحددها الوالدان.\nلا يُسمح باستخدام برامج VPN أو تجاوز الحجب.\nأي جهاز جديد يحتاج موافقة الوالدين قبل الاتصال.';
  const readPortalSettings = db.prepare('SELECT enabled, terms FROM portal_settings WHERE id = 1');
  const writePortalSettings = db.prepare(`INSERT INTO portal_settings VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET
    enabled = excluded.enabled, terms = excluded.terms`);
  const savePortalDevice = db.prepare(`INSERT INTO device_portal VALUES (?, ?, ?, ?, ?) ON CONFLICT(mac) DO UPDATE SET
    type = excluded.type, model = excluded.model, os = excluded.os, accepted_at = excluded.accepted_at`);
  const portalKnown = new Map(db.prepare('SELECT mac, type, model, os FROM device_portal').all()
    .map((row) => [row.mac, { type: row.type, model: row.model, os: row.os, source: 'portal' }]));
  const approvalDecided = db.prepare('SELECT status, decided_at FROM device_approval WHERE mac = ?');
  let portalMacs = new Set();
  let portalServer = null;
  let portalAddress = null;
  function portalSettings() {
    const row = readPortalSettings.get();
    return { enabled: Boolean(row?.enabled), terms: row?.terms ?? DEFAULT_TERMS };
  }
  // البوابة تعمل فقط عندما تمر طلبات الأجهزة على الكمبيوتر (تحويل DNS من الراوتر مفعّل).
  function portalActive() {
    return portalSettings().enabled && Boolean(readTakeover.get()?.applied) && windowsFilter.report(false).status === 'ready';
  }
  function refreshPortalMacs() {
    if (!portalActive()) { portalMacs = new Set(); return; }
    const model = engine.state();
    const registered = new Set(model.devices.map((device) => device.mac));
    const inventory = applyAdvertisedTypes(model.deviceInventory?.devices || []);
    const next = new Set();
    for (const device of inventory) {
      if (registered.has(device.mac) || device.presence !== 'connected') continue;
      const decision = approvalDecided.get(device.mac);
      if (decision?.status === 'general' || decision?.status === 'blocked') continue;
      if (decision?.status === 'pending' && approvalSettings().enabled) { next.add(device.mac); continue; }
      if (decision?.decided_at) continue;
      if (portalKnown.has(device.mac) || device.userType || device.type) continue;
      next.add(device.mac);
    }
    portalMacs = next;
  }
  async function syncPortalServer() {
    refreshPortalMacs();
    const address = portalActive() ? windowsFilter.report(false).address : null;
    if (address === portalAddress) return;
    if (portalServer) {
      const old = portalServer;
      portalServer = null;
      portalAddress = null;
      await new Promise((resolve) => old.close(() => resolve()));
    }
    if (!address) return;
    const candidate = createPortalServer({
      isPortal: (ip) => portalMacs.has(windowsFilter.clientMac(ip)),
      terms: () => portalSettings().terms,
      onAccept: async (ip, info) => {
        const mac = windowsFilter.clientMac(ip);
        if (!mac) throw new Error('unknown client');
        savePortalDevice.run(mac, info.type, info.model, info.os, Date.now());
        portalKnown.set(mac, { type: info.type, model: info.model, os: info.os, source: 'portal' });
        const label = info.model || info.type;
        const pending = approvalDecided.get(mac)?.status === 'pending' && approvalSettings().enabled;
        if (pending) {
          dispatch('owner', 'device', `طلب انضمام: «${label}» وافق على شروط الشبكة وعرّف نفسه. افتح FamilyNito للموافقة عليه.`);
          refreshPortalMacs();
          return { message: `شكرًا! عرفنا جهازك (${label}). أُرسل طلبك إلى صاحب الشبكة، وسيعمل الإنترنت بعد موافقته.` };
        }
        dispatch('owner', 'device', `تعرّف جهاز على نفسه في شبكة البيت: «${label}».`);
        refreshPortalMacs();
        return { message: `تم التعرف على جهازك (${label}) ✅ يمكنك استخدام الإنترنت الآن. اضغط «تم» أو أغلق هذه الصفحة.` };
      },
    });
    try {
      await new Promise((resolve, reject) => {
        candidate.once('error', reject);
        candidate.listen({ host: options.portalHost ?? address, port: options.portalPort ?? 80 }, () => { candidate.removeListener('error', reject); resolve(); });
      });
      candidate.on('error', () => {});
      portalServer = candidate;
      portalAddress = address;
      portalMessage = '';
    } catch (error) {
      portalMessage = error?.code === 'EADDRINUSE' ? 'المنفذ 80 مستخدم من برنامج آخر على الكمبيوتر، فتعذر تشغيل بوابة التعريف.'
        : 'تعذر تشغيل بوابة التعريف على الكمبيوتر.';
    }
  }
  let portalMessage = '';
  const fingerbankCache = new Map();
  let fingerbankInventory = null;
  let fingerbankStatus = null;
  const findNotice = db.prepare('SELECT kind,at FROM access_notices WHERE device_id=? AND assignment=?');
  const saveNotice = db.prepare(`INSERT INTO access_notices VALUES (?, ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET assignment=excluded.assignment, kind=excluded.kind, at=excluded.at`);
  let gateway = options.gateway || createGateway(gatewayConfig);
  const checkRouter = options.inspectRouter || inspectRouter;
  const verifyRouter = options.verifyRouter || createRouterVerifier();
  const routerAuthTarget = options.routerAuthTarget || validateRouterAuthTarget;
  const routerService = options.routerService ?? (!options.gateway && !gatewayConfig?.url
    ? createRouterService(directory, storageKey, routerAuthTarget) : null);
  const toolsRoot = options.routerToolsDirectory || path.join(__dirname, 'router-tools');
  const routerTools = new Map([...ROUTER_TOOL_FILES].map(([type, filename]) => {
    const file = path.join(toolsRoot, filename);
    return [type, { file, filename }];
  }).filter(([, tool]) => fs.statSync(tool.file, { throwIfNoEntry: false })?.isFile()));
  const routerToolLinks = Object.fromEntries([...routerTools].map(([type]) => [type, `${ROUTER_TOOL}?type=${type}`]));
  let inspectionPending = false;
  const assets = new Map(Object.entries(ASSETS).map(([route, [file, type]]) => {
    const body = fs.readFileSync(path.join(__dirname, file));
    const etag = type.startsWith('text/html') ? null : `"${createHash('sha256').update(body).digest('base64url')}"`;
    return [route, { body, type, etag }];
  }));
  let network = {
    configured: Boolean(gatewayConfig?.url || options.gateway || routerService?.configured()),
    ready: false, status: 'بانتظار اتصال موصل الراوتر.',
    capabilities: { pause: false, applicationFiltering: false, siteFiltering: false },
  };
  let managedAttached = false;
  let inventoryBinding = null;
  let peerInventory = null;
  let advertisedInventory = null;
  let fingInventory = null;
  if (!network.configured) network.status = 'لم يُضبط موصل الراوتر بعد.';
  let updates = Promise.resolve();
  let confirmedContent = new Map();
  let confirmedContentRevision = null;
  let pendingContent = new Set();
  let contentUnconfirmed = false;
  let contentScopeUnknown = false;
  let tickPending = false;
  const wifiArmed = new Map();
  const deliveries = new Set();
  const loginAttempts = new Map();

  function serialize(fn) {
    const next = updates.then(fn);
    updates = next.catch(() => {});
    return next;
  }

  function observe(report, resetInventory = false) {
    network = { ...network, ...report, inventoryCapturedAt: report.inventoryCapturedAt ?? null,
      status: report.ready ? 'متصل بالراوتر.' : 'حالة الراوتر غير مؤكدة.' };
    delete network.devices;
    network.wifiPresence = report.wifiPresence ? {
      configured: report.wifiPresence.configured, ready: report.ready && report.wifiPresence.ready,
    } : null;
    peerInventory = null;
    if (resetInventory || !report.ready) {
      advertisedInventory = null;
      fingInventory = null;
    }
    if (!report.ready) return engine.observe(null);
    lastRouterDevices = report.devices;
    const router = routerIdentity(report);
    const inventoryRouter = inventoryBinding?.router === router ? inventoryBinding.id : null;
    if (inventoryRouter && report.inventoryCapturedAt) {
      peerInventory = { capturedAt: report.inventoryCapturedAt, binding: inventoryRouter,
        devices: report.devices.filter((device) => device.presence === 'connected' && device.inventoryAddress)
          .map(({ mac, inventoryAddress }) => ({ mac, address: inventoryAddress })) };
    }
    const saved = engine.state().deviceInventory;
    const known = new Set(saved && saved.router === inventoryRouter ? saved.devices.map((d) => d.mac) : []);
    engine.observe(report.devices.map((d) => ({
      mac: d.mac, name: d.name, paused: d.currentPaused, explicitPaused: d.explicitPaused, canControl: d.canControl,
      connected: d.known, router, presence: d.presence, hostname: d.hostname, typeHint: d.typeHint,
      typeHints: d.typeHints, modelHints: d.modelHints, osHints: d.osHints,
    })), Date.now(), { router: inventoryRouter, capturedAt: report.inventoryCapturedAt, reset: resetInventory });
    // تنبيه الجهاز الجديد: جهاز متصل لم يظهر من قبل على هذا الراوتر.
    if (inventoryRouter && report.inventoryCapturedAt && known.size && !resetInventory && !approvalSettings().enabled) {
      const fresh = report.devices.filter((d) => d.presence === 'connected' && !known.has(d.mac) && !alertedDevices.has(d.mac));
      for (const device of fresh) alertedDevices.add(device.mac);
      if (fresh.length) {
        const names = fresh.slice(0, 3).map((d) => `«${String(d.hostname || d.name || d.mac).slice(0, 40)}»`).join('، ');
        dispatch('owner', 'device', `جهاز جديد على شبكة البيت: ${names}${fresh.length > 3 ? ` و${fresh.length - 3} غيرها` : ''}. افتح FamilyNito لتسجيله لأحد الأبناء أو حجبه.`);
      }
    }
  }
  const alertedDevices = new Set();

  function activateRouter(connection, resetInventory = false) {
    gateway = connection.gateway;
    managedAttached = true;
    const router = routerIdentity(connection.report);
    inventoryBinding = router ? { router, id: connection.inventoryId || router, localAddress: connection.localAddress } : null;
    confirmedContent.clear();
    confirmedContentRevision = null;
    pendingContent.clear();
    contentUnconfirmed = false;
    contentScopeUnknown = false;
    resetWifi();
    observe(connection.report, resetInventory);
  }

  function withAddresses(devices) {
    if (!peerInventory) return devices;
    const peers = new Map(peerInventory.devices.map((device) => [device.mac, device.address]));
    return devices.map((device) => (device.presence === 'connected' && peers.get(device.mac)
      ? { ...device, address: peers.get(device.mac) } : device));
  }

  function applyAdvertisedTypes(devices) {
    const now = Date.now();
    const evidenceFor = (inventory) => peerInventory && inventory?.binding === peerInventory.binding
      && now - inventory.capturedAt < 30 * 60_000 ? inventory.devices : null;
    const local = evidenceFor(advertisedInventory), fing = evidenceFor(fingInventory), bank = evidenceFor(fingerbankInventory);
    if (!local && !fing && !bank && !dhcpKnown.size && !portalKnown.size) return devices;
    const peers = new Map((peerInventory?.devices || []).map((device) => [device.mac, device.address]));
    return devices.map((device) => {
      const address = peers.get(device.mac);
      const dhcpEntry = dhcpKnown.get(device.mac);
      const portalEntry = portalKnown.get(device.mac);
      const fresh = (entry) => entry && address && device.presence === 'connected' && entry.address === address;
      const fingEntry = fresh(fing?.get(device.mac)) ? fing.get(device.mac) : null;
      const localEntry = fresh(local?.get(device.mac)) ? local.get(device.mac) : null;
      const bankEntry = fresh(bank?.get(device.mac)) ? bank.get(device.mac) : null;
      const model = portalEntry?.model || fingEntry?.model || localEntry?.model || dhcpEntry?.model || bankEntry?.model || device.model;
      const withModel = model && model !== device.model ? { ...device, model } : device;
      if (device.type && device.typeSource !== 'name') return withModel;
      // الأولوية: إعلان الجهاز نفسه، ثم Fing، ثم بصمة DHCP، ثم Fingerbank.
      const evidence = [portalEntry, localEntry, fingEntry, dhcpEntry, bankEntry].find((entry) => entry?.type);
      if (!evidence) return withModel;
      return { ...withModel, type: evidence.type, typeSource: evidence.source };
    });
  }

  let fingLink = { status: 'notConfigured', checkedAt: 0 };
  let fingProbe = null;
  function fingLinkState() {
    const configuration = findFingKey.get();
    if (!configuration) {
      fingLink = { status: 'notConfigured', checkedAt: 0 };
      return fingLink;
    }
    if (!fingProbe && !closing && Date.now() - fingLink.checkedAt > 20_000) {
      fingProbe = (async () => {
        const key = access.decryptSecret(configuration.encrypted, FING_KEY_LABEL).toString('utf8');
        return (options.checkFing || ((value) => readFingTypes(value, [])))(key);
      })().then((reading) => {
        const status = ['ready', 'rejected'].includes(reading?.status) ? reading.status : 'unavailable';
        fingLink = { status, checkedAt: Date.now(),
          ...(status === 'unavailable' && /^[a-z0-9]{1,16}$/u.test(reading?.reason || '') ? { reason: reading.reason } : {}),
          ...(status === 'unavailable' && /^[a-z0-9]{1,24}$/u.test(reading?.detail || '') ? { detail: reading.detail } : {}) };
      }, () => { fingLink = { status: 'unavailable', checkedAt: Date.now(), reason: 'key' }; }).finally(() => { fingProbe = null; });
    }
    return fingLink.checkedAt ? fingLink : { status: 'checking', checkedAt: 0 };
  }

  // فحص اتصال Fingerbank: طلب تجريبي واحد كل 30 دقيقة (الحد المجاني 300 طلب في الساعة).
  let bankLink = { status: 'notConfigured', checkedAt: 0 };
  let bankProbe = null;
  function fingerbankLinkState() {
    const configuration = findFingerbankKey.get();
    if (!configuration) {
      bankLink = { status: 'notConfigured', checkedAt: 0 };
      return bankLink;
    }
    if (!bankProbe && !closing && Date.now() - bankLink.checkedAt > (options.fingerbankProbeMs ?? 30 * 60_000)) {
      bankProbe = (async () => {
        const key = access.decryptSecret(configuration.encrypted, FINGERBANK_KEY_LABEL).toString('utf8');
        const sample = [{ mac: 'f0:18:98:00:00:01', hostname: 'iPhone' }];
        return (options.checkFingerbank || ((value) => (options.readFingerbankTypes || readFingerbankTypes)(value, sample)))(key);
      })().then((reading) => {
        const status = ['ready', 'rejected', 'limited'].includes(reading?.status) ? reading.status : 'unavailable';
        bankLink = { status, checkedAt: Date.now() };
      }, () => { bankLink = { status: 'unavailable', checkedAt: Date.now() }; }).finally(() => { bankProbe = null; });
    }
    return bankLink.checkedAt ? bankLink : { status: 'checking', checkedAt: 0 };
  }

  async function fingEvidence(configuration, peers) {
    try {
      const key = access.decryptSecret(configuration.encrypted, FING_KEY_LABEL).toString('utf8');
      return await (options.readFingTypes || readFingTypes)(key, peers);
    } catch {
      return { status: 'unavailable', devices: [] };
    }
  }

  async function restoreRouter() {
    if (!routerService?.configured() || network.ready || closing) return false;
    try {
      const restored = await routerService.restore();
      if (!restored || closing) return false;
      activateRouter(restored);
      return true;
    } catch {
      loseLegacyLink('تعذرت استعادة ربط الراوتر. تحقق من شبكة الكمبيوتر أو أعد الربط من هذه الصفحة.');
      return false;
    }
  }

  function resetWifi() {
    wifiArmed.clear();
    presence.clearTracking();
    if (network.wifiPresence) network.wifiPresence.ready = false;
  }

  function sampleWifi(report) {
    const wifi = report?.wifiPresence;
    const now = options.wifiNow?.() ?? Date.now();
    if (!report?.ready || !wifi?.ready || !Number.isSafeInteger(wifi.capturedAt) || !Array.isArray(wifi.associatedMacs)
        || wifi.capturedAt > now + 2000 || now - wifi.capturedAt > 45_000) {
      resetWifi();
      return;
    }
    const current = new Map(engine.wifiWatchTargets().map((device) => [device.id, device]));
    const linked = new Set(wifi.associatedMacs);
    const reported = new Map(report.devices.map((device) => [device.mac, device]));
    for (const [id, assignment] of wifiArmed) {
      if (current.get(id)?.assignmentVersion !== assignment) wifiArmed.delete(id);
    }
    for (const device of current.values()) {
      if (!linked.has(device.mac)) continue;
      const firewall = confirmedContent.get(device.id);
      const contents = report.content?.ready && firewall?.assignmentVersion === device.assignmentVersion
        && (firewall.blockAll || firewall.allowlistOnly);
      const paused = reported.get(device.mac)?.canControl && reported.get(device.mac)?.currentPaused === true;
      if (contents || paused) wifiArmed.set(device.id, device.assignmentVersion);
      else wifiArmed.delete(device.id);
    }
    const eligible = [...current.values()].filter((device) => wifiArmed.get(device.id) === device.assignmentVersion);
    try {
      const events = presence.observe({ confirmed: true, capturedAt: wifi.capturedAt, associatedMacs: wifi.associatedMacs, eligible }, Math.max(now, wifi.capturedAt));
      if (events.length) dispatch('owner', 'wifi', 'ظهر تنبيه غياب جهاز عن الواي فاي أثناء فترة التقييد. افتح FamilyNito للاطلاع.');
    } catch { resetWifi(); }
  }

  function dispatch(account, topic, message) {
    options.onNotify?.(account, topic, message);
    const delivery = notifications.send(account, topic, message).catch(() => {});
    deliveries.add(delivery);
    delivery.finally(() => deliveries.delete(delivery));
  }

  const noticeMessages = {
    paused: 'أوقف ولي الأمر الإنترنت لهذا الجهاز. يمكنك طلب السماح إذا بقيت صفحة FamilyNito متاحة.',
    limited: 'تُطبق سياسة تقييد الإنترنت على هذا الجهاز.',
    available: 'عاد السماح بالإنترنت لهذا الجهاز.',
  };

  function knownProfile(device) {
    const profile = confirmedContent.get(device.id);
    return profile?.assignmentVersion === device.assignmentVersion && network.ready && !contentUnconfirmed ? profile : null;
  }

  function waitingForContent(device) {
    return !device.protected && (contentScopeUnknown || pendingContent.has(device.id));
  }

  function deviceState(device) {
    if (device.state !== 2 && waitingForContent(device)) return null;
    const profile = knownProfile(device);
    if (device.state === null || device.state === 2 || !profile) return device.state;
    return profile.blockAll && profile.allowDomains.length === 0 ? 2 : 1;
  }

  function legacyMatches(report, intent) {
    const observed = report.devices.find((d) => d.mac === intent.mac);
    return report.ready && observed?.known && observed.canControl
      && observed.currentPaused === intent.paused && observed.explicitPaused === intent.paused;
  }

  function loseLegacyLink(status) {
    engine.observe(null);
    network = { ...network, ready: false, status };
  }

  async function applyLegacy(report, intents, { cleanup = false, permitApproval = true } = {}) {
    let confirmed = 0;
    let failed = 0;
    for (const intent of intents) {
      const observed = report.devices.find((d) => d.mac === intent.mac);
      if (!observed?.known || !observed.canControl) continue;
      const router = routerIdentity(report);
      if (cleanup && (router !== intent.router || typeof observed.currentPaused !== 'boolean'
        || observed.currentPaused !== observed.explicitPaused)) continue;
      try {
        if (legacyMatches(report, intent)) {
          if (cleanup && intent.alreadyRestored) backup.confirmCleanup(intent);
          continue;
        }
        if (!cleanup && !engine.beginLegacyWrite(intent, permitApproval)) continue;
        const verified = await gateway.setPaused(intent.mac, intent.paused, report, router);
        if (!legacyMatches(verified, intent) || routerIdentity(verified) !== router) {
          throw failure(503, 'تعذر تأكيد تنفيذ الأمر على الراوتر.');
        }
        report = verified;
        observe(report);
        if (cleanup) backup.confirmCleanup(intent);
        confirmed++;
      } catch (error) {
        failed++;
        if (TRANSPORT_FAILURES.has(error?.code)) {
          loseLegacyLink(LINK_FAILURE_STATUS[error.code]);
          break;
        }
        try {
          report = await gateway.read();
          observe(report);
        } catch (readError) {
          loseLegacyLink(LINK_FAILURE_STATUS[readError?.code] || 'تعذر تأكيد التنفيذ على الراوتر.');
        }
        if (!network.ready) break;
      }
    }
    return { report, confirmed, failed };
  }

  function publishAccessNotices() {
    const model = engine.state();
    if (!model.settings.notify || !network.ready) return;
    for (const device of model.devices) {
      const status = deviceState(device);
      if (!device.verified || device.protected || status === null) continue;
      const kind = status === 2 ? 'paused' : status === 1 ? 'limited' : 'available';
      const prior = findNotice.get(device.id, device.assignmentVersion);
      if (prior?.kind === kind) continue;
      saveNotice.run(device.id, device.assignmentVersion, kind, new Date().toISOString());
      if (prior || kind !== 'available') dispatch(`child:${device.id}`, 'access', noticeMessages[kind]);
    }
  }

  async function enforceContent(report) {
    const autonomousExpiry = report.content?.autonomousExpiry === true && typeof gateway.contentPlanRevision === 'function';
    const plan = engine.contentPlanWithExpiry(Date.now(), autonomousExpiry);
    const { policies } = plan;
    const revision = gateway.contentRevision(plan);
    const planRevision = autonomousExpiry ? gateway.contentPlanRevision(plan) : null;
    const matches = observed => observed.content?.ready && observed.content.revision === revision
      && (!planRevision || observed.content.planRevision === planRevision);
    pendingContent = new Set([...confirmedContent.keys(), ...policies.map(policy => policy.deviceId),
      ...(plan.expirations || []).map(expiration => expiration.fallback.deviceId)]);
    try {
      const result = matches(report) ? report : await gateway.setContent(plan, report);
      if (!result.ready || !matches(result)) {
        throw failure(503, 'تعذر تأكيد قواعد المحتوى.');
      }
      observe(result);
      confirmedContent = new Map(policies.map((policy) => [policy.deviceId, policy]));
      confirmedContentRevision = result.content.revision;
      contentUnconfirmed = false;
      contentScopeUnknown = false;
      pendingContent.clear();
      const { report: verified, failed } = await applyLegacy(result, engine.legacyRestorePlan());
      publishAccessNotices();
      if (!failed) sampleWifi(verified);
      else resetWifi();
      return { confirmed: result.changed ? policies.length : 0, failed, connected: network.ready, content: true };
    } catch {
      contentUnconfirmed = true;
      resetWifi();
      return { confirmed: 0, failed: 1, connected: network.ready, content: true };
    }
  }

  // قراءة الراوتر مع محاولتين إضافيتين سريعتين: خطأ عابر لا يظهر «غير متصل».
  async function readRouter() {
    let lastError;
    for (const wait of [0, 1500, 3000]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, options.routerReadRetryMs ?? wait));
      if (closing) break;
      try {
        const report = await gateway.read();
        if (report.ready || wait === 3000) return report;
        lastError = null;
      } catch (error) { lastError = error; }
    }
    if (lastError) throw lastError;
    return gateway.read();
  }

  // قواعد «حجب التطبيقات والمواقع» تصل إلى فلترة DNS تلقائيًا، فتعمل حتى مع راوتر لا يدعم فلترة المواقع.
  function syncDnsRules() {
    try {
      const plan = engine.contentPlan(Date.now(), { requireVerified: false });
      windowsFilter.setAutoPolicies(plan.map((policy) => ({ mac: policy.mac, domains: policy.blockDomains })));
    } catch { /* الفلترة تبقى على آخر قواعد صالحة */ }
  }

  async function reconcile() {
    syncDnsRules();
    if (backup.review() || !network.configured || (routerService?.configured() && !managedAttached)) {
      resetWifi();
      return { confirmed: 0, failed: 0, connected: false, review: Boolean(backup.review()) };
    }
    let confirmed = 0;
    let failed = 0;
    let report;
    try {
      report = await readRouter();
      observe(report);
      if (!report.ready) {
        resetWifi();
        return { confirmed, failed, connected: false };
      }
      const cleanup = await applyLegacy(report, backup.cleanupIntents(report), { cleanup: true });
      report = cleanup.report;
      failed = cleanup.failed;
      if (!network.ready) {
        resetWifi();
        return { confirmed, failed, connected: false };
      }
      if (report.content) contentScopeUnknown = !confirmedContentRevision || report.content.revision !== confirmedContentRevision;
      if (report.capabilities.contentPolicy && typeof gateway.setContent === 'function') {
        const result = await enforceContent(report);
        return { ...result, failed: failed + result.failed };
      }
      if (report.content) {
        pendingContent = new Set([...confirmedContent.keys(), ...engine.contentPlan().map((policy) => policy.deviceId)]);
        contentUnconfirmed = true;
        resetWifi();
        network.status = 'موصل الفلترة ظاهر، وتعذر تأكيد حالة قواعد المحتوى.';
        return { confirmed, failed: failed + 1, connected: true, content: true };
      }
      confirmedContent.clear();
      confirmedContentRevision = null;
      pendingContent.clear();
      contentUnconfirmed = false;
      contentScopeUnknown = false;
      // Every device assignment and approval uses this same queue, including scheduled writes.
      const legacy = await applyLegacy(report, engine.desired(undefined, false), { permitApproval: false });
      report = legacy.report;
      confirmed = legacy.confirmed;
      failed += legacy.failed;
      if (network.ready) report = await enforceApproval(report);
    } catch (error) {
      engine.observe(null);
      network = { ...network, ready: false,
        status: LINK_FAILURE_STATUS[error?.code] || 'تعذر الاتصال بواجهة الراوتر أو التحقق من بياناتها.' };
    }
    publishAccessNotices();
    if (network.ready && !failed) sampleWifi(report);
    else resetWifi();
    return { confirmed, failed, connected: network.ready };
  }

  function presented(actor, model = engine.state(), localSetup = false, homeIdentity = false) {
    if (!['owner', 'child', 'delegate'].includes(actor.role)) throw failure(403, 'أكمل تسجيل المصادقة لحساب التفويض.');
    const chats = communication.state(actor, undefined, model.settings.timezone, model.people);
    const channel = { mobileUrl, pushPublicKey: notifications.publicKey(actor) };
    const dnsFilter = windowsFilter.report(false);
    const dnsActive = dnsFilter.enabled && dnsFilter.status === 'ready';
    const dnsUsing = new Set(dnsFilter.coverage?.usingMacs || []);
    const dnsEverywhere = Boolean(readTakeover.get()?.applied);
    const devices = model.devices.map((device) => {
      const applied = knownProfile(device);
      let contentStatus = waitingForContent(device) ? (contentUnconfirmed ? 'failed' : 'pending')
        : applied ? 'applied' : network.capabilities.contentPolicy ? undefined : 'unsupported';
      let contentMessage;
      // الراوتر لا يفلتر المواقع، لكن فلترة DNS من هذا الكمبيوتر تقوم بالمهمة إن مرّ الجهاز بها.
      if (contentStatus === 'unsupported' && dnsActive) {
        if (dnsUsing.has(device.mac)) { contentStatus = 'applied'; contentMessage = 'حجب المواقع والتطبيقات يعمل على هذا الجهاز عبر فلترة DNS.'; }
        else contentMessage = dnsEverywhere
          ? 'فلترة DNS مفعّلة لكل البيت، لكن هذا الجهاز لم يمر بها بعد — أعد اتصاله بالواي فاي.'
          : 'حجب المواقع يحتاج تفعيل «الفلترة على كل البيت» من صفحة الربط والشبكات.';
      }
      return { ...device, state: deviceState(device), contentStatus, ...(contentMessage ? { contentMessage } : {}) };
    });
    const eligibleConsent = model.people.some((p) => p.id === actor.personId && p.adult && !p.consentedAt);
    if (actor.role === 'child') {
      const device = devices.find((d) => d.id === actor.deviceId);
      const notice = model.settings.notify && network.ready && device && device.state !== null
        && findNotice.get(device.id, device.assignmentVersion);
      const accessNotice = notice ? { ...notice, message: noticeMessages[notice.kind] } : null;
      return { actor, eligibleConsent, accessNotice, ...channel, mode: device?.mode ?? 'عادي', people: model.people.filter((p) => p.id === actor.personId),
        devices: device ? [device] : [], requests: model.requests.filter((q) => q.requesterId === actor.personId),
        schedules: [], rules: [], blocks: [], events: [], grants: [], settings: {}, ...chats };
    }
    if (actor.role === 'delegate') {
      const allowedPerson = (id) => actor.scope === 'all' || actor.scope?.personId === id;
      const scopedDevices = devices.filter((d) => allowedPerson(d.p));
      const allowsTarget = (target) => actor.scope === 'all' || target === `p${actor.scope?.personId}` || scopedDevices.some((d) => target === `d${d.id}`);
      const modePolicies = model.modePolicies.filter((policy) => policy.target === 'all' || allowsTarget(policy.target));
      const modePolicy = modePolicies.find((policy) => policy.target === `p${actor.scope?.personId}`) ?? model.modePolicy;
      return { ...model, ...chats, ...channel, events: [], grants: [], settings: {}, actor, eligibleConsent,
        mode: modePolicy?.mode ?? 'عادي', modePolicy, modePolicies,
        discovered: [], deviceInventory: null, devices: scopedDevices, people: model.people.filter((p) => allowedPerson(p.id)),
        requests: model.requests.filter((r) => allowedPerson(r.requesterId)),
        schedules: model.schedules.filter((s) => allowsTarget(s.t)), rules: model.rules.filter((r) => allowsTarget(r.t)),
        blocks: model.blocks.filter((b) => allowsTarget(b.t)),
        network: { configured: network.configured, ready: network.ready, capabilities: network.capabilities },
      };
    }
    const savedInventory = model.deviceInventory;
    const inventoryCurrent = Boolean(network.ready && network.inventoryCapturedAt && savedInventory?.current
      && savedInventory.router === inventoryBinding?.id && inventoryBinding.router === routerIdentity(network));
    const deviceInventory = savedInventory && (!inventoryBinding || savedInventory.router === inventoryBinding.id) ? {
      current: inventoryCurrent,
      router: savedInventory.router,
      canRecordReview: inventoryCurrent,
      capturedAt: savedInventory.capturedAt,
      reviewedUnseen: savedInventory.reviewedUnseen || [],
      devices: inventoryCurrent ? withAddresses(applyAdvertisedTypes(savedInventory.devices)) : savedInventory.devices
        .filter((device) => device.lastSeenAt !== null).map((device) => ({ ...device, presence: 'unknown' })),
    } : null;
    const ownerView = actor.role === 'owner';
    // اسم الجهاز كما يعرفه المستخدم: الاسم المسجّل في العائلة (+ صاحبه)، وإلا الاسم الذي كتبه في قائمة الراوتر، وإلا اسم الجهاز من الشبكة.
    const personName = (id) => model.people.find((person) => person.id === id)?.n;
    const filterNames = new Map([...(deviceInventory?.devices || [])]
      .filter(device => device.mac && (device.alias || device.name)).map(device => [device.mac, device.alias || device.name]));
    for (const device of devices) {
      if (!device.mac || !device.n) continue;
      const owner = personName(device.p);
      filterNames.set(device.mac, owner && owner !== device.n ? `${device.n} — ${owner}` : device.n);
    }
    return { ...model, ...chats, ...channel, devices, deviceInventory, actor, canIdentifyThisDevice: homeIdentity,
      // حالة الربط (بدون المفاتيح) تظهر للمالك على الكمبيوتر والجوال.
      canConfigureFing: localSetup, fingConfigured: ownerView && Boolean(findFingKey.get()),
      fingerbankConfigured: ownerView && Boolean(findFingerbankKey.get()), fingerbankStatus: ownerView ? fingerbankStatus : null,
      fingLink: ownerView ? fingLinkState() : null, fingerbankLink: ownerView ? fingerbankLinkState() : null,
      dhcpWatch: ownerView ? { status: dhcpWatcher ? dhcpWatcher.status() : 'unavailable', known: dhcpKnown.size } : null,
      network: { ...network, windowsFilter: windowsFilter.report(localSetup, filterNames),
        dnsTakeover: ownerView && typeof gateway.setDhcpDns === 'function' ? takeoverState() : null,
        assistant: ownerView ? assistant.status() : null,
        knowledge: ownerView ? knowledge.status() : null,
        approval: ownerView ? { ...approvalState(deviceInventory), message: approvalMessage } : null,
        systemHealth: ownerView ? systemHealth : null,
        update: ownerView ? { ...updateChecker.info(), canApply: Boolean(localSetup && updatePublicKey && process.platform === 'win32') } : null,
        portal: ownerView ? { ...portalSettings(), active: portalActive(), running: Boolean(portalServer), waiting: portalMacs.size,
          message: portalMessage, takeover: Boolean(readTakeover.get()?.applied) } : null, canInspect: localSetup, canVerifyRouter: Boolean(localSetup && verifyRouter),
        canConnectRouter: Boolean(localSetup && routerService),
        routerModelId: identifyRouter(network.router?.model).model,
        catalog: catalogEntries(), tools: localSetup ? routerToolLinks : {} }, homeAccess,
      canConfigurePhone: Boolean(localSetup && options.configurePhone), grants: access.listGrants(),
      security: access.mfaStatus(), backupReview: backup.review(), backupCleanup: backup.cleanupSummary(network), wifiAlerts: presence.list() };
  }

  function checkRate(address) {
    const now = Date.now();
    for (const [address, item] of loginAttempts) if (item.end <= now) loginAttempts.delete(address);
    const item = loginAttempts.get(address) || { count: 0, end: now + 5 * 60 * 1000 };
    if (item.count >= 12) throw failure(429, 'انتظر خمس دقائق قبل إعادة المحاولة.');
    item.count++;
    loginAttempts.set(address, item);
  }

  function send(res, status, data, type = 'application/json; charset=utf-8', headers = {}) {
    const body = type.startsWith('application/json') ? Buffer.from(JSON.stringify(data)) : data;
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; script-src 'self'; worker-src 'self'; manifest-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      ...headers });
    res.end(body);
  }

  function asset(req, res, route) {
    const { body, type, etag } = assets.get(route);
    if (!etag) return send(res, 200, body, type);
    const cache = { ETag: etag, 'Cache-Control': 'private, no-cache' };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, cache);
      return res.end();
    }
    return send(res, 200, body, type, cache);
  }

  function authorizePhoneSetup(token, localSetup) {
    const actor = access.session(token, engine.state());
    if (!actor) throw failure(401, 'سجّل الدخول لإعداد رابط الجوال.');
    if (actor.role !== 'owner' || !localSetup || !options.configurePhone) {
      throw failure(403, 'إعداد رابط الجوال متاح للمالك من صفحة FamilyNito على الكمبيوتر.');
    }
  }

  function startPhoneSetup(mode, firewall = false) {
    if (mode !== 'home' && mode !== 'remote') throw failure(400, 'اختر الربط داخل البيت أو خارجه.');
    if (typeof firewall !== 'boolean' || (firewall && mode !== 'home')) throw failure(400, 'طلب إعداد اتصال الجوال غير صالح.');
    if (setup.status === 'running') throw failure(409, 'إعداد رابط الجوال قيد التنفيذ.');
    const controller = new AbortController();
    setupAbort = controller;
    setup = { mode, firewall, status: 'running',
      message: firewall ? 'جارٍ إعداد سماح الشبكة. وافق على طلب ويندوز إذا ظهر.'
        : mode === 'home' ? 'جارٍ تجهيز رابط البيت.' : 'جارٍ إعداد رابط Tailscale الخاص.' };
    Promise.resolve().then(async () => {
      const result = await options.configurePhone(mode, controller.signal, firewall);
      if (closing) return;
      if (result.status === 'done' || result.activate) {
        if (mode === 'home') {
          await startupHome;
          if (closing) return;
          const configuration = configuredHomeAccess(directory);
          if (!configuration) throw failure(503, 'تعذر قراءة شهادة رابط البيت.');
          await activateHome(configuration);
        } else {
          const address = configuredPhoneOrigin(directory, process.env);
          if (!address) throw failure(503, 'لم يُحفظ رابط Tailscale الخاص.');
          tailnet = tailnetUrl(address);
          refreshMobileLinks();
        }
      }
      setup = { mode, status: result.status, message: result.message, helpUrl: result.helpUrl };
    }).catch((error) => {
      if (!closing) setup = { mode, status: 'error', message: error.status ? error.message : 'تعذّر تفعيل رابط الجوال. أعد المحاولة.' };
    }).finally(() => { if (setupAbort === controller) setupAbort = undefined; });
    return setup;
  }

  async function route(req, res, home) {
    if (home && !homeNetworkContains(home, req.socket.remoteAddress)) {
      throw failure(403, 'رابط FamilyNito المحلي متاح للأجهزة على نفس شبكة البيت.');
    }
    const requestWebsite = home ? requestOrigin(req, home.origin) : requestOrigin(req, website, tailnet);
    const secureRequest = requestWebsite.protocol === 'https:';
    const localSetup = requestWebsite === website && website.hostname === '127.0.0.1'
      && req.socket.remoteAddress === '127.0.0.1';
    const homeIdentity = () => Boolean(home && req.socket.encrypted && inventoryBinding?.localAddress === home.address);
    const presentState = (actor, current) => presented(actor, current, localSetup, homeIdentity());
    const url = new URL(req.url, requestWebsite);
    const name = url.pathname;
    const token = incomingToken(req);
    if (req.method === 'GET') {
      if (name === ROUTER_TOOL) {
        if (!localSetup || access.session(token, engine.state())?.role !== 'owner') {
          throw failure(403, 'أدوات الربط متاحة للمالك من صفحة الكمبيوتر.');
        }
        const tool = routerTools.get(url.searchParams.get('type'));
        if (!tool) throw failure(404, 'أداة الربط غير موجودة في هذه الحزمة.');
        const handle = await fs.promises.open(tool.file, 'r');
        try {
          const { size } = await handle.stat();
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size,
            'Content-Disposition': `attachment; filename="${tool.filename}"`, 'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff' });
          await pipeline(handle.createReadStream({ autoClose: false }), res);
        } finally { await handle.close(); }
        return;
      }
      if (name === PHONE_SETUP) {
        authorizePhoneSetup(token, localSetup);
        return send(res, 200, { setup });
      }
      if (name === '/' && !access.hasOwner()) {
        const { body, type } = assets.get('/login.html');
        const setup = localSetup ? 'local' : 'remote';
        return send(res, 200, body.toString('utf8').replace('<body data-mode="عادي">', `<body data-mode="عادي" data-owner-setup="${setup}">`), type);
      }
      if (name === '/' || name === DELEGATE_ENROLLMENT) {
        const actor = token ? access.session(token, engine.state()) : null;
        const enrollment = actor?.role === 'delegateEnrollment';
        if (name === DELEGATE_ENROLLMENT) return send(res, 200, { enrollment });
        return asset(req, res, actor && !enrollment ? '/index.html' : '/login.html');
      }
      if (name === '/api/state' || name === '/api/report' || name === MOBILE_QR || name === HOME_CERTIFICATE) {
        const model = engine.state();
        const actor = access.session(token, model);
        if (!actor) throw failure(401, 'سجّل الدخول أو اقترن بجهاز موثق.');
        if (name === HOME_CERTIFICATE) {
          if (actor.role !== 'owner') throw failure(403, 'شهادة رابط البيت متاحة للمالك.');
          if (!homeAccess?.ready) throw failure(404, 'لم يُضبط رابط البيت بعد.');
          return send(res, 200, homeService.configuration.certificate, 'application/pkix-cert',
            { 'Content-Disposition': 'attachment; filename="FamilyNito-Home-CA.cer"' });
        }
        if (name === MOBILE_QR) {
          if (actor.role !== 'owner') throw failure(403, 'رمز فتح رابط الجوال متاح للمالك.');
          const address = url.searchParams.get('access') === 'remote' ? remoteMobileUrl : mobileUrl;
          if (!address) throw failure(404, 'اضبط رابط الجوال أولًا.');
          if (!mobileQrImages.has(address)) {
            const qr = qrcode(0, 'M');
            qr.addData(new URL('/#phone-pairing', address).href);
            qr.make();
            mobileQrImages.set(address, Buffer.from(qr.createDataURL(4, 16).split(',')[1], 'base64'));
          }
          return send(res, 200, mobileQrImages.get(address), 'image/gif');
        }
        if (name === '/api/report') {
          if (actor.role !== 'owner') throw failure(403, 'التقرير الإداري متاح للمالك.');
          return send(res, 200, { events: model.events, wifiAlerts: presence.list() }, 'application/json; charset=utf-8',
            { 'Content-Disposition': 'attachment; filename="family-nito-audit.json"' });
        }
        return send(res, 200, { state: presentState(actor, model) });
      }
      if (name === '/index.html' || name === '/login.html') {
        res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (assets.has(name)) return asset(req, res, name);
      throw failure(404, 'الصفحة غير موجودة.');
    }
    if (req.method !== 'POST' || req.headers.origin !== requestWebsite.origin || req.headers['x-familynito'] !== '1') {
      throw failure(403, 'استخدم صفحة FamilyNito من عنوانها المعتمد.');
    }
    if (name === PHONE_SETUP) {
      authorizePhoneSetup(token, localSetup);
      const { mode, firewall } = await readInput(req);
      return send(res, 202, { setup: startPhoneSetup(mode, firewall) });
    }
    if (name === OWNER_SETUP) {
      if (!localSetup) throw failure(403, 'أنشئ كلمة مرور المالك من صفحة FamilyNito على الكمبيوتر.');
      const { password, confirmation } = await readInput(req);
      const session = access.enrollOwner(password, confirmation);
      return send(res, 200, { ok: true }, 'application/json; charset=utf-8', { 'Set-Cookie': cookie(session, secureRequest) });
    }
    const requester = requestWebsite === tailnet ? `ts:${req.headers['tailscale-user-login']}` : req.socket.remoteAddress;
    const backupRoute = name === '/api/backup/save' || name === '/api/backup/restore';
    if (backupRoute && access.session(token, engine.state())?.role !== 'owner') throw failure(403, 'إدارة النسخ الاحتياطية متاحة للمالك.');
    const assistantRoute = name === '/api/assistant';
    if (assistantRoute && access.session(token, engine.state())?.role !== 'owner') throw failure(403, 'المساعد الذكي متاح للمالك.');
    const fields = await readInput(req, name === '/api/backup/restore' ? Math.ceil(MAX_BACKUP * 4 / 3) + 8192
      : assistantRoute ? 2_200_000 : undefined);
    if (assistantRoute) {
      checkRate(`assistant:${requester}`);
      try {
        return send(res, 200, { ok: true, data: await assistant.ask(fields) });
      } catch (error) {
        throw failure(error.status || 502, error.message || 'المساعد لم يرد الآن.');
      }
    }
    if (name === '/api/login' || name === '/api/join' || name === '/api/recover' || name === '/api/delegate/login') {
      if (!access.hasOwner()) throw failure(409, 'أنشئ كلمة مرور المالك من صفحة FamilyNito على الكمبيوتر.');
      checkRate(requester);
      if (name === '/api/recover') {
        await serialize(() => {
          access.recover(fields.recoveryCode, fields.newPassword);
          notifications.clearAll();
        });
        loginAttempts.delete(requester);
        return send(res, 200, { ok: true }, 'application/json; charset=utf-8', { 'Set-Cookie': cookie(null, secureRequest) });
      }
      let session;
      if (name === '/api/login') session = access.login(fields.password, undefined, fields.factor);
      else if (name === '/api/delegate/login') session = access.delegateLogin(fields.loginId, fields.password, fields.factor, engine.state());
      else session = access.redeem(fields.code, engine.state(), undefined, fields.factor);
      loginAttempts.delete(requester);
      return send(res, 200, { ok: true }, 'application/json; charset=utf-8', { 'Set-Cookie': cookie(session, secureRequest) });
    }
    const { action } = fields;
    const handleAction = async () => {
      const model = engine.state();
      const actor = access.session(token, model);
      if (!actor) throw failure(401, 'سجّل الدخول أو اقترن بجهاز موثق.');
      if (name === `${DELEGATE_ENROLLMENT}/begin` || name === `${DELEGATE_ENROLLMENT}/confirm`) {
        if (actor.role !== 'delegateEnrollment') throw failure(403, 'لا يوجد تسجيل تفويض معلّق لهذا الحساب.');
        checkRate(requester);
        if (name.endsWith('/begin')) {
          const enrollment = access.beginDelegate(token, fields.password, model);
          loginAttempts.delete(requester);
          return send(res, 200, enrollment);
        }
        const { session, loginId } = access.confirmDelegate(token, fields.challenge, fields.factor, model);
        loginAttempts.delete(requester);
        return send(res, 200, { ok: true, loginId }, 'application/json; charset=utf-8', { 'Set-Cookie': cookie(session, secureRequest) });
      }
      if (name === '/api/logout') {
        notifications.removeSession(token);
        access.logout(token);
        return send(res, 200, { ok: true }, 'application/json; charset=utf-8', { 'Set-Cookie': cookie(null, secureRequest) });
      }
      if (backupRoute) {
        if (actor.role !== 'owner') throw failure(403, 'إدارة النسخ الاحتياطية متاحة للمالك.');
        checkRate(requester);
        access.confirmOwner(fields.password, fields.factor);
        if (name === '/api/backup/save') {
          const file = await backup.save(fields.passphrase);
          loginAttempts.delete(requester);
          return send(res, 200, file, 'application/octet-stream', { 'Content-Disposition': 'attachment; filename="FamilyNito-backup.fnv8"' });
        }
        if (typeof fields.file !== 'string' || !/^[\w-]+$/.test(fields.file)) throw failure(400, 'اختر ملف نسخة احتياطية صالحًا.');
        const restored = await backup.restore(Buffer.from(fields.file, 'base64url'), fields.passphrase);
        confirmedContent.clear();
        confirmedContentRevision = null;
        pendingContent.clear();
        contentUnconfirmed = false;
        contentScopeUnknown = false;
        network = { ...network, ready: false, status: 'تحتاج السياسات المستعادة إلى مراجعة قبل استئناف تنفيذها.' };
        presence.erase();
        resetWifi();
        loginAttempts.delete(requester);
        return send(res, 200, { ...restored, state: presentState(actor) });
      }
      if (name !== '/api/action') throw failure(404, 'الإجراء غير موجود.');
      if (!allowed(actor, action)) throw failure(403, 'هذا الحساب لا يملك هذه الصلاحية.');
      if (action === 'network.configureWindowsFilter' || action === 'network.refreshWindowsFilter') {
        if (action === 'network.configureWindowsFilter' && fields.enabled === false && readTakeover.get()?.applied) {
          // إيقاف الفلترة يُرجع الراوتر أولًا حتى لا تفقد الأجهزة الإنترنت.
          takeoverBusy = true;
          try { await releaseTakeover(false); } catch { throw failure(502, 'أرجع الراوتر لوضعه الطبيعي أولًا ثم أوقف الفلترة.'); }
          finally { takeoverBusy = false; }
        }
        if (action === 'network.configureWindowsFilter') await windowsFilter.configure(fields, localSetup);
        else await windowsFilter.refresh();
        return send(res, 200, { state: presentState(actor) });
      }
      if (action === 'network.approval.configure') {
        const current = approvalSettings();
        const enabled = typeof fields.enabled === 'boolean' ? fields.enabled : current.enabled;
        const autoGeneral = typeof fields.autoGeneral === 'boolean' ? fields.autoGeneral : current.autoGeneral;
        if (enabled && !current.enabled) {
          // عند التفعيل: كل جهاز ظهر من قبل يُعتبر معتمدًا، فلا ينقطع أحد.
          const known = [...(engine.state().deviceInventory?.devices || []), ...lastRouterDevices];
          if (!known.length) throw failure(409, 'اربط الراوتر وحدّث قائمة الأجهزة المتصلة أولًا، حتى تُعتمد الأجهزة الحالية ولا ينقطع أحد.', 'inventoryMissing');
          for (const device of known) insertApproval.run(device.mac, 'approved', device.alias || device.name || null, device.userType || device.type || null, Date.now());
        }
        writeApprovalSettings.run(enabled ? 1 : 0, autoGeneral ? 1 : 0);
        approvalMessage = '';
        const enforcement = network.ready ? await reconcile() : undefined;
        return send(res, 200, { enforcement, state: presentState(actor) });
      }
      if (action === 'device.wake') {
        const mac = String(fields.mac || '').toLowerCase().replace(/-/g, ':');
        if (!/^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/.test(mac)) throw failure(400, 'عنوان الجهاز غير صالح.');
        const targets = ['255.255.255.255'];
        for (const row of Object.values(require('node:os').networkInterfaces()).flat()) {
          if (!row || row.internal || row.family !== 'IPv4') continue;
          const broadcast = broadcastFor(row.address, Number(String(row.cidr || '').split('/')[1]));
          if (broadcast) targets.push(broadcast);
        }
        try { await (options.sendWake || sendWake)(mac, { targets }); }
        catch { throw failure(502, 'تعذر إرسال إشارة التشغيل على الشبكة.'); }
        return send(res, 200, { state: presentState(actor) });
      }
      if (action === 'network.knowledge.update') {
        const status = await knowledge.update({ force: true });
        if (status.error) throw failure(502, status.error);
        return send(res, 200, { state: presentState(actor), knowledge: status });
      }
      if (action === 'assistant.check') {
        const probe = await assistant.checkReady(true);
        return send(res, 200, { state: presentState(actor), assistant: probe });
      }
      if (action === 'system.update.check') {
        const result = await updateChecker.check({ force: true });
        if (result.error) throw failure(502, `تعذر التحقق من التحديثات: ${result.error}`);
        return send(res, 200, { state: presentState(actor), update: result });
      }
      if (action === 'system.update.apply') {
        if (!localSetup) throw failure(403, 'شغّل التحديث من كمبيوتر البيت نفسه.');
        if (!updatePublicKey || process.platform !== 'win32') throw failure(409, 'التحديث التلقائي متاح في النسخة المثبّتة على ويندوز فقط.');
        const current = updateChecker.info();
        if (!current.available) throw failure(409, 'لا يوجد تحديث متاح الآن.');
        if (['downloading', 'verifying', 'installing'].includes(current.status)) throw failure(409, 'التحديث قيد التنفيذ بالفعل.');
        const result = await updateChecker.apply();
        if (result.status === 'failed') throw failure(502, result.message || 'تعذر تطبيق التحديث.');
        return send(res, 200, { state: presentState(actor), update: result });
      }
      if (action === 'system.health.check' || action === 'system.health.fix') {
        if (!localSetup) throw failure(403, 'افتح FamilyNito من كمبيوتر البيت لفحص إعداداته.');
        if (action === 'system.health.fix') {
          // أولًا بلا نافذة عبر مهمة الصيانة؛ وإن لم تكن مسجّلة بعد نطلب إذن ويندوز مرة واحدة (وتسجّلها).
          await (options.fixSystemHealth || (async () => {
            if (process.platform === 'win32') { try { await runMaintenanceTask(); return; } catch { /* المهمة غير مسجّلة بعد */ } }
            await runElevated('Fix-SystemHealth.ps1', 'أداة الإصلاح غير موجودة في هذه النسخة.');
          }))();
          await new Promise((resolve) => setTimeout(resolve, options.healthFixWaitMs ?? 6000));
        }
        await checkHealth(true);
        return send(res, 200, { state: presentState(actor) });
      }
      if (action === 'network.portal.configure') {
        const current = portalSettings();
        const enabled = typeof fields.enabled === 'boolean' ? fields.enabled : current.enabled;
        let terms = current.terms;
        if (typeof fields.terms === 'string') {
          terms = fields.terms.replace(/\r/g, '').split('\n').map((line) => line.trim().slice(0, 160)).filter(Boolean).slice(0, 12).join('\n');
        }
        writePortalSettings.run(enabled ? 1 : 0, terms);
        await syncPortalServer();
        return send(res, 200, { state: presentState(actor) });
      }
      if (action === 'network.approval.decide') {
        let mac;
        mac = String(fields.mac || '').toLowerCase().replace(/-/g, ':');
        if (!/^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/.test(mac)) throw failure(400, 'عنوان الجهاز غير صالح.');
        if (!['approved', 'general', 'blocked'].includes(fields.decision)) throw failure(400, 'اختر قرارًا صالحًا.');
        if (engine.state().devices.some((device) => device.mac === mac)) {
          throw failure(409, 'هذا الجهاز مسجّل لأحد أفراد العائلة؛ أزله من قائمته أولًا.', 'registeredDevice');
        }
        const seen = engine.state().deviceInventory?.devices.find((device) => device.mac === mac);
        decideApproval.run(mac, fields.decision, seen?.alias || seen?.name || null, seen?.userType || seen?.type || null, Date.now(), Date.now());
        approvalMessage = '';
        refreshPortalMacs();
        const enforcement = network.ready ? await reconcile() : undefined;
        return send(res, 200, { enforcement, state: presentState(actor) });
      }
      if (action === 'network.dnsTakeover') {
        if (!localSetup) throw failure(403, 'شغّل تحويل DNS من كمبيوتر البيت.');
        if (!network.ready) throw failure(409, 'اربط الراوتر أولاً من الربط والشبكات.', 'routerNotReady');
        if (typeof gateway.setDhcpDns !== 'function') throw failure(409, 'هذا الراوتر لا يدعم تحويل DNS من البرنامج.', 'dnsUnsupported');
        if (takeoverBusy) throw failure(409, 'تحويل DNS قيد التنفيذ.');
        const enable = fields.enabled === true;
        takeoverBusy = true;
        try {
          if (enable) {
            const filter = windowsFilter.report(true);
            if (filter.status !== 'ready' || !filter.address) {
              throw failure(409, 'شغّل فلترة DNS أولاً وتأكد أنها «نشطة»، ثم فعّل التحويل.', 'filterNotReady');
            }
            await applyTakeover(filter.address);
          } else {
            await releaseTakeover(false);
            takeoverMessage = '';
          }
        } catch (error) {
          // يبقى السبب ظاهرًا في بطاقة «الفلترة على كل البيت» لا في شريط علوي يختفي.
          takeoverMessage = `آخر محاولة لم تنجح: ${error.message || 'تعذر تغيير إعداد DNS في الراوتر.'}`;
          if (error.status) throw error;
          throw failure(502, error.message || 'تعذر تغيير إعداد DNS في الراوتر.', 'dnsRejected');
        } finally { takeoverBusy = false; }
        return send(res, 200, { state: presentState(actor) });
      }
      if (action === 'network.wifi.read' || action === 'network.wifi.update') {
        if (!localSetup) throw failure(403, 'افتح FamilyNito على كمبيوتر البيت لإعدادات الواي فاي.');
        if (!network.ready) throw failure(409, 'اربط الراوتر أولاً من الربط والشبكات.', 'routerNotReady');
        let wifi;
        if (action === 'network.wifi.read') wifi = await gateway.readWifi();
        else {
          checkRate(requester);
          if (typeof fields.ownerPassword !== 'string' || !fields.ownerPassword) {
            throw failure(400, 'أدخل كلمة مرور المالك لتأكيد تغيير الواي فاي.', 'ownerPasswordRequired');
          }
          access.verifyPassword(fields.ownerPassword);
          const change = {};
          if (typeof fields.hidden === 'boolean') change.hidden = fields.hidden;
          if (typeof fields.security === 'string' && fields.security) change.security = fields.security;
          if (typeof fields.ssid === 'string' && fields.ssid) {
            const ssid = fields.ssid.trim();
            if (!/^[\x20-\x7e]{1,32}$/.test(ssid)) {
              throw failure(400, 'اسم الشبكة من 1 إلى 32 حرفًا إنجليزيًا أو رقمًا أو رمزًا (بدون حروف عربية).', 'invalidWifiSsid');
            }
            change.ssid = ssid;
          }
          if (typeof fields.password === 'string' && fields.password) {
            if (!/^[\x20-\x7e]{8,63}$/.test(fields.password)) {
              throw failure(400, 'كلمة مرور الواي فاي من 8 إلى 63 حرفًا إنجليزيًا أو رقمًا أو رمزًا.', 'invalidWifiPassword');
            }
            if (fields.password !== fields.passwordConfirm) throw failure(400, 'تأكيد كلمة مرور الواي فاي غير مطابق.', 'wifiPasswordMismatch');
            change.password = fields.password;
          }
          const guest = {};
          if (typeof fields.guestEnabled === 'boolean') guest.enabled = fields.guestEnabled;
          if (typeof fields.guestPassword === 'string' && fields.guestPassword) {
            if (!/^[\x20-\x7e]{8,63}$/.test(fields.guestPassword)) {
              throw failure(400, 'كلمة مرور شبكة الضيوف من 8 إلى 63 حرفًا إنجليزيًا أو رقمًا أو رمزًا.', 'invalidWifiPassword');
            }
            guest.password = fields.guestPassword;
          }
          if (Object.keys(guest).length) change.guest = guest;
          if (!Object.keys(change).length) throw failure(400, 'لم تختر أي تغيير.', 'noWifiChange');
          wifi = await gateway.setWifi(change);
        }
        return send(res, 200, { wifi, state: presentState(actor) });
      }
      if (ROUTER_CHECKS.has(action)) {
        if (!localSetup) throw failure(403, 'افتح FamilyNito على كمبيوتر البيت لفحص الراوتر.');
        if (inspectionPending) throw failure(409, 'فحص الراوتر قيد التنفيذ.');
        inspectionPending = true;
        try {
          let result;
          if (action === 'network.inspect') {
            const inspection = await checkRouter({ address: fields.address, model: fields.model });
            // اسم كتبه المالك لراوتر غير موجود في القائمة: نطابقه مع الدليل وقاعدة الشركات.
            const hint = typeof fields.hint === 'string' ? fields.hint.trim().slice(0, 80) : '';
            if (hint) {
              inspection.typed = { name: hint, identity: matchRouterName(hint), brand: recognizeBrand({ pageText: hint }).brand, notRouter: notRouter(hint) };
            }
            result = { inspection };
          } else if (action === 'network.diagnose') {
            const diagnosis = await diagnoseRouter({
              interfaces: (options.networkInterfaces || require('node:os').networkInterfaces)(),
              inspect: () => checkRouter({}),
              network: { configured: network.configured, ready: network.ready, status: network.status },
              deviceCount: network.ready && Array.isArray(lastRouterDevices) ? lastRouterDevices.length : 0,
              knowledge: knowledge.status(),
              internet: options.internetCheck || (() => Promise.race([
                require('node:dns').promises.lookup('www.microsoft.com').then(() => true),
                new Promise((resolve) => setTimeout(() => resolve(false), 5000)),
              ]).catch(() => false)),
            });
            result = { diagnosis };
          } else {
            const binding = action === 'network.connectRouter';
            if (binding ? !routerService : !verifyRouter) throw failure(503, 'أداة ربط الراوتر غير متاحة في هذا التشغيل.');
            const target = routerAuthTarget(fields);
            if (!target) {
              throw failure(400, 'اختر موديل هواوي مدعومًا (B315s-936 أو H138-380 أو B535-932a أو عائلة LTE أو WS7100 V2) وأدخل عنوانه على نفس شبكة الكمبيوتر.', 'invalidRouterTarget');
            }
            const { username, password } = fields;
            if (typeof username !== 'string' || !username.trim() || username.trim().length > 64
              || typeof password !== 'string' || !password || password.length > 256
              || /[\u0000-\u001f\u007f]/u.test(username + password)) {
              throw failure(400, 'أدخل اسم مستخدم وكلمة مرور إدارة صالحين.', 'invalidRouterCredentials');
            }
            if (network.ready && network.router?.host === target.address && identifyRouter(network.router.model).model === target.model) {
              throw failure(409, 'موصل هذا الراوتر يعمل بالفعل. استخدم صفحة الأجهزة للتحقق من الربط.', 'routerAlreadyConnected');
            }
            const credentials = { ...target, username: username.trim(), password };
            if (binding) {
              result = await serialize(async () => {
                const currentOwner = () => !closing && access.session(token, engine.state())?.role === 'owner';
                if (!currentOwner()) throw failure(401, 'سجّل الدخول إلى حساب المالك.');
                let connection;
                try { connection = await routerService.connect(credentials, currentOwner); }
                catch (error) {
                  if (!currentOwner()) throw failure(401, 'سجّل الدخول إلى حساب المالك.');
                  const code = ROUTER_LOGIN_FAILURES.has(error?.code) ? error.code : 'unavailable';
                  const [status, message] = ROUTER_LOGIN_FAILURES.get(code);
                  throw failure(status, message, code);
                }
                activateRouter(connection, true);
                return { verification: { address: target.address, model: target.model,
                  name: identifyRouter(target.model).name, deviceCount: connection.report.devices.filter((d) => d.known).length,
                  connected: true } };
              });
            } else {
              const checked = await verifyRouter(credentials);
              if (checked?.ok !== true || checked.model !== target.model || !Number.isInteger(checked.deviceCount)
                || checked.deviceCount < 0 || checked.deviceCount > 4096) {
                const code = ROUTER_LOGIN_FAILURES.has(checked?.code) ? checked.code : 'unavailable';
                const [status, message] = ROUTER_LOGIN_FAILURES.get(code);
                const steps = safeSteps(checked?.steps);
                const hint = steps.some((step) => /:108003$/.test(step)) ? ' السبب: توجد جلسة إدارة مفتوحة للراوتر (مثل صفحة الراوتر في المتصفح). اضغط Log Out في صفحة الراوتر أو أغلقها، ثم أعد المحاولة.'
                  : steps.some((step) => /:(?:108007|108010)$/.test(step)) ? ' السبب: الراوتر يحدّ مؤقتًا من محاولات الدخول. انتظر بضع دقائق ثم أعد المحاولة.' : '';
                throw failure(status, `${message}${hint}${steps.length ? ` تقرير الموصّل: ${steps.join(' · ')}` : ''}`, code);
              }
              result = { verification: { address: target.address, model: target.model,
                name: identifyRouter(target.model).name, deviceCount: checked.deviceCount,
                ...(safeSteps(checked.steps).length ? { steps: safeSteps(checked.steps) } : {}) } };
            }
          }
          const current = engine.state();
          if (access.session(token, current)?.role !== 'owner') throw failure(401, 'سجّل الدخول إلى حساب المالك.');
          return send(res, 200, { ...result, state: presentState(actor, current) });
        } finally { inspectionPending = false; }
      }
      let result = {};
      if (SECURITY.has(action)) {
        checkRate(requester);
        if (action === 'security.mfa.begin') result = access.beginMfa(fields.password, token);
        if (action === 'security.mfa.confirm') result = access.confirmMfa(fields.challenge, fields.factor, token);
        if (action === 'security.mfa.disable') access.disableMfa(fields.password, fields.factor, token);
        if (action === 'security.recovery.codes') result = access.regenerateRecoveryCodes(fields.password, fields.factor, token);
        if (action === 'security.mfa.confirm' || action === 'security.mfa.disable') notifications.pruneSessions();
        loginAttempts.delete(requester);
      } else if (action === 'network.deviceReview') {
        if (!network.ready || !inventoryBinding || fields.binding !== inventoryBinding.id) {
          throw failure(409, 'حدّث قائمة الأجهزة على الراوتر المربوط حاليًا.', 'staleInventory');
        }
        result = engine.act(action, fields, actor);
      } else if (action === 'network.identifyDevice') {
        if (!homeIdentity()) throw failure(403, 'افتح رابط البيت من الجهاز الذي تريد تحديد نوعه وهو متصل بواي فاي البيت.');
        const match = network.ready && matchInventoryPeer(peerInventory, req.socket.remoteAddress, req.headers);
        if (!match) throw failure(409, 'تعذر مطابقة هذا الجهاز مع قراءة حديثة من الراوتر. جرّب مجددًا بعد تحديث القائمة.');
        result = engine.act(action, { ...match, binding: peerInventory.binding }, actor);
      } else if (action === 'network.fing.save' || action === 'network.fing.remove') {
        if (!localSetup) throw failure(403, 'اضبط Fing من صفحة المالك على كمبيوتر البيت.');
        if (action === 'network.fing.save') {
          const key = typeof fields.apiKey === 'string' ? fields.apiKey.trim() : '';
          if (!validFingKey(key)) throw failure(400, 'اكتب مفتاح Fing من ٨ إلى ٦٤ خانة دون مسافات.');
          saveFingKey.run(access.encryptSecret(Buffer.from(key), FING_KEY_LABEL));
        } else removeFingKey.run();
        fingInventory = null;
        fingLink = { status: 'notConfigured', checkedAt: 0 };
      } else if (action === 'network.fingerbank.save' || action === 'network.fingerbank.remove') {
        if (!localSetup) throw failure(403, 'اضبط Fingerbank من صفحة المالك على كمبيوتر البيت.');
        if (action === 'network.fingerbank.save') {
          const key = typeof fields.apiKey === 'string' ? fields.apiKey.trim() : '';
          if (!validFingerbankKey(key)) throw failure(400, 'مفتاح Fingerbank أحرف إنجليزية وأرقام فقط (20 إلى 80 خانة).');
          saveFingerbankKey.run(access.encryptSecret(Buffer.from(key), FINGERBANK_KEY_LABEL));
        } else removeFingerbankKey.run();
        fingerbankCache.clear();
        fingerbankInventory = null;
        fingerbankStatus = null;
        bankLink = { status: 'notConfigured', checkedAt: 0 };
      } else if (action === 'network.fing.stabilize') {
        if (!localSetup) throw failure(403, 'اضبط Fing من صفحة المالك على كمبيوتر البيت.');
        if (process.platform !== 'win32') throw failure(409, 'تثبيت خدمة Fing متاح على ويندوز فقط.');
        try { await (options.stabilizeFing || stabilizeFing)(); } catch (error) {
          throw failure(error.status || 500, error.message || 'تعذر تشغيل أداة تثبيت Fing.', 'fingStabilizeFailed');
        }
        fingLink = { status: 'notConfigured', checkedAt: 0 };
      } else if (action === 'network.detectDeviceTypes') {
        if (!network.ready) throw failure(409, 'اربط الراوتر أو حدّث الاتصال قبل فحص الأنواع.');
        const report = await gateway.read();
        observe(report);
        if (!report.ready) throw failure(409, 'بانتظار قراءة حديثة من الراوتر.');
        const observedPeers = peerInventory;
        const observedAge = Date.now() - (observedPeers?.capturedAt ?? 0);
        const currentPeers = observedAge >= -2000 && observedAge < 25_000 ? observedPeers?.devices || [] : [];
        const address = inventoryBinding?.localAddress;
        const fingAllowed = localSetup || secureRequest;
        const eligible = fingAllowed && address ? onLinkCandidates(address, currentPeers, options.inventoryInterfaces) : new Map();
        const scanPeers = currentPeers.filter((device) => eligible.get(device.address) === device.mac);
        const fingConfig = fingAllowed ? findFingKey.get() : null;
        let fingStatus = fingAllowed && !fingConfig ? 'notConfigured' : 'notRun';
        let dnsMatches = 0, upnpMatches = 0, localMatches = 0, fingReadAt = null;
        if (scanPeers.length) {
          const [dns, upnp, fing] = await Promise.allSettled([
            localSetup ? (options.detectAdvertisedTypes || detectAdvertisedTypes)(address, scanPeers) : [],
            localSetup ? (options.detectUpnpTypes || detectUpnpTypes)(address, scanPeers) : [],
            fingConfig ? fingEvidence(fingConfig, scanPeers) : null,
          ]);
          if (closing || access.session(token, engine.state())?.role !== 'owner') {
            throw failure(401, 'سجّل الدخول إلى حساب المالك.');
          }
          const accepted = (entries) => entries.filter((entry) =>
            DEVICE_TYPES.includes(entry.type) && eligible.get(entry.address) === entry.mac);
          if (localSetup) {
            const dnsTypes = dns.status === 'fulfilled' ? accepted(dns.value) : [];
            const upnpTypes = upnp.status === 'fulfilled' ? accepted(upnp.value) : [];
            dnsMatches = dnsTypes.length;
            upnpMatches = upnpTypes.length;
            const types = new Map();
            for (const entry of [...dnsTypes, ...upnpTypes]) {
              if (!types.has(entry.mac)) types.set(entry.mac, { ...entry, source: 'network' });
              else if (types.get(entry.mac).type !== entry.type) types.set(entry.mac, { address: entry.address, type: null });
              else if (!types.get(entry.mac).model && entry.model) types.set(entry.mac, { ...types.get(entry.mac), model: entry.model });
            }
            localMatches = [...types.values()].filter((entry) => entry.type).length;
            advertisedInventory = { binding: observedPeers.binding, capturedAt: Date.now(), devices: types };
          }
          if (fingConfig) {
            const reading = fing.status === 'fulfilled' ? fing.value : null;
            fingStatus = reading?.status ?? 'unavailable';
            fingReadAt = fingStatus === 'ready' ? Date.now() : null;
            fingInventory = fingReadAt ? { binding: observedPeers.binding, capturedAt: fingReadAt,
              devices: new Map(accepted(reading.devices).map((entry) => [entry.mac, { ...entry, source: 'fing' }])) } : null;
          }
        }
        const bankConfig = localSetup && scanPeers.length ? findFingerbankKey.get() : null;
        let fingerbankMatches = 0;
        if (bankConfig) {
          const known = presentState(actor).deviceInventory?.devices || [];
          const typed = new Set(known.filter((device) => device.userType || device.type).map((device) => device.mac));
          const names = new Map(known.map((device) => [device.mac, device.hostname || device.name]));
          const now = Date.now();
          const pending = scanPeers.filter((peer) => !typed.has(peer.mac)
            && !(now - (fingerbankCache.get(peer.mac)?.at ?? 0) < 7 * 86_400_000))
            .map((peer) => ({ ...peer, hostname: names.get(peer.mac) }));
          if (pending.length) {
            let reading;
            try {
              const key = access.decryptSecret(bankConfig.encrypted, FINGERBANK_KEY_LABEL).toString('utf8');
              reading = await (options.readFingerbankTypes || readFingerbankTypes)(key, pending);
            } catch { reading = { status: 'unavailable', devices: [] }; }
            fingerbankStatus = reading.status;
            if (['ready', 'rejected', 'limited'].includes(reading.status)) bankLink = { status: reading.status, checkedAt: Date.now() };
            const found = new Map(reading.devices.filter((entry) => DEVICE_TYPES.includes(entry.type)).map((entry) => [entry.mac, entry]));
            for (const peer of pending.slice(0, 25)) {
              if (reading.status === 'ready' || found.has(peer.mac)) {
                fingerbankCache.set(peer.mac, { at: now, type: found.get(peer.mac)?.type || null, model: found.get(peer.mac)?.model || null });
              }
            }
          } else fingerbankStatus = fingerbankStatus || 'ready';
          const entries = scanPeers.filter((peer) => fingerbankCache.get(peer.mac)?.type)
            .map((peer) => [peer.mac, { mac: peer.mac, address: peer.address, ...fingerbankCache.get(peer.mac), source: 'fingerbank' }]);
          fingerbankMatches = entries.length;
          fingerbankInventory = { binding: observedPeers.binding, capturedAt: Date.now(), devices: new Map(entries) };
        }
        const refreshed = presentState(actor);
        const listed = refreshed.deviceInventory?.devices || refreshed.discovered;
        result = { deviceCount: listed.length, identifiedCount: listed.filter((device) => device.userType || device.type).length,
          typeScan: { at: Date.now(), localSetup, fingAllowed, connected: refreshed.deviceInventory
            ? listed.filter((device) => device.presence === 'connected').length : refreshed.discovered.length,
            routerAddresses: currentPeers.length, eligible: scanPeers.length, dnsMatches, upnpMatches, localMatches,
            fingerbankStatus: bankConfig ? fingerbankStatus : null, fingerbankMatches,
            fingStatus, fingReadAt, fingMatches: fingReadAt ? listed.filter((device) => !device.userType && device.typeSource === 'fing').length : 0 } };
      } else if (action === 'backup.resume') backup.resume();
      else if (action === 'wifi.events.clear') presence.erase();
      else if (action === 'push.subscribe') {
        if (!secureRequest) throw failure(403, 'فعّل الإشعارات من رابط FamilyNito الآمن.');
        notifications.subscribe(actor, token, fields.subscription);
      } else if (action === 'push.unsubscribe') notifications.unsubscribe(actor, fields.endpoint);
      else if (action === 'grant.create') result = { invite: access.createInvite('delegate', fields, model) };
      else if (action === 'pair.create') {
        if (!['owner', 'child'].includes(fields.kind)) throw failure(400, 'نوع الاقتران غير صالح.');
        result = { invite: access.createInvite(fields.kind, fields, engine.state()) };
      } else if (action === 'grant.revoke') access.revokeGrant(fields.id);
      else if (CHAT.has(action)) result = communication.act(action, fields, actor, model.people, undefined, model.settings.timezone);
      else if (action === 'request.decide') result = engine.act(action, {
        ...fields, preventTimedApproval: !network.ready || network.capabilities.autonomousExpiry !== true,
      }, actor) || {};
      else if (action !== 'network.refresh') result = engine.act(action, fields, actor) || {};
      if (action === 'device.wifiAlert' || (action === 'device.assign' && result.assignmentVersion)) {
        const id = Number(fields.id);
        wifiArmed.delete(id);
        presence.forget(id);
        if (action === 'device.assign') notifications.releaseDevice(id);
      }
      if (action === 'person.remove') {
        access.revokeDeletedPerson(result.id, result.reassignedDeviceIds);
        communication.removePerson(result.id);
        for (const deviceId of result.reassignedDeviceIds) {
          notifications.releaseDevice(deviceId);
          wifiArmed.delete(deviceId);
          presence.forget(deviceId);
        }
      }
      if (!result.duplicate && action === 'chat.urgent') dispatch('owner', 'urgent', 'وصل طلب مساعدة عائلية. افتح FamilyNito للاطلاع.');
      if (!result.duplicate && action === 'chat.send') {
        if (actor.role === 'child') dispatch('owner', 'chat', 'وصلت رسالة عائلية جديدة.');
        else for (const device of model.devices.filter((d) => d.p === fields.personId)) {
          dispatch(`child:${device.id}`, 'chat', 'وصلتك رسالة من ولي الأمر.');
        }
      }
      if (!result.duplicate && action === 'request.create') dispatch('owner', 'request', 'وصل طلب سماح جديد بالإنترنت.');
      if (!result.stale && action === 'request.decide') {
        const request = model.requests.find((q) => q.id === Number(fields.id));
        if (request) dispatch(`child:${request.d}`, 'request', 'وصل قرار ولي الأمر على طلب السماح.');
      }
      if (CONTENT_CHANGES.has(action) || action === 'mode.set' || action === 'schedule.save' || action === 'schedule.remove') syncDnsRules();
      const needsNetwork = EFFECTS.has(action) && (!CONTENT_CHANGES.has(action) || network.capabilities.contentPolicy || network.content);
      const restored = action === 'network.refresh' && await restoreRouter();
      const enforcement = restored ? { confirmed: 0, failed: 0, connected: true }
        : needsNetwork ? await reconcile() : undefined;
      // بعد ربط الراوتر أو تحديثه: الفلترة على كل البيت تُفعَّل تلقائيًا إن كانت شروطها متوفرة.
      if (action === 'network.refresh' || action === 'network.refreshWindowsFilter') await watchTakeover().catch(() => {});
      return send(res, 200, { ...result, enforcement, state: presentState(actor) });
    };
    // Session checks and chat are local and do not change the router policy or device assignment.
    if (name === '/api/logout' || (name === '/api/action' && (CHAT.has(action) || PUSH.has(action) || ROUTER_CHECKS.has(action)))) {
      return handleAction();
    }
    await serialize(handleAction);
  }

  const handler = (req, res, home) => route(req, res, home).catch((error) => {
    if (res.headersSent || res.destroyed) return;
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
    return send(res, status, { error: status === 500 ? 'تعذر إتمام الطلب.' : error.message, code: status < 500 ? error.code : undefined });
  });
  const server = secure ? https.createServer({ ...tls, minVersion: 'TLSv1.2' }, handler) : http.createServer(handler);
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  const homeListeners = new Set();

  function refreshMobileLinks() {
    const homeUrl = homeService?.configuration.origin.origin;
    remoteMobileUrl = (tailnet || (secure ? website : null))?.origin;
    mobileUrl = homeUrl || remoteMobileUrl;
    mobileQrImages.clear();
    if (homeUrl) homeAccess = { ready: true, ...(remoteMobileUrl && { remoteUrl: remoteMobileUrl }) };
    const subject = remoteMobileUrl || homeUrl;
    if (notifications.subject !== subject) notifications = new Notifications(db, subject, options.pushProvider);
  }

  async function activateHome(configuration) {
    const previous = homeService;
    const tlsOptions = { ...configuration.tls, minVersion: 'TLSv1.2' };
    if (previous?.configuration.address === configuration.address) {
      previous.listener.setSecureContext(tlsOptions);
      previous.configuration = configuration;
      refreshMobileLinks();
      return;
    }
    const next = { configuration };
    try {
      next.listener = https.createServer(tlsOptions, (req, res) => handler(req, res, next.configuration));
    } catch {
      throw failure(503, 'تعذّر فتح شهادة رابط البيت. شغّل إعداد الربط المحلي مجددًا.');
    }
    const { listener } = next;
    listener.requestTimeout = server.requestTimeout;
    listener.headersTimeout = server.headersTimeout;
    await new Promise((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(HOME_PORT, configuration.address, () => {
        listener.removeListener('error', reject);
        resolve();
      });
    }).catch(() => { throw failure(503, 'تعذّر فتح رابط البيت على عنوان الكمبيوتر. تأكد من اتصال ويندوز بشبكة البيت.'); });
    homeListeners.add(listener);
    listener.once('close', () => homeListeners.delete(listener));
    if (closing) { listener.close(); return; }
    homeService = next;
    refreshMobileLinks();
    if (previous) previous.listener.close();
  }

  if (initialHome) server.once('listening', () => {
    startupHome = activateHome(initialHome).catch((error) => {
      homeAccess = { ready: false, message: error.status ? error.message : 'تعذر تشغيل رابط البيت.' };
    });
  });
  if (routerService?.configured()) server.once('listening', () => { serialize(restoreRouter).catch(() => {}); });
  server.once('listening', () => { void windowsFilter.refresh(); dhcpWatcher?.start(); void knowledge.update().catch(() => {}); });
  const knowledgeTimer = setInterval(() => { void knowledge.update().catch(() => {}); }, 6 * 60 * 60 * 1000);
  knowledgeTimer.unref();
  // التثبيت التلقائي ليلًا (3–5 فجرًا بتوقيت العائلة) عندما يكون الخيار مفعّلًا (وهو الافتراضي).
  async function autoUpdateTick() {
    await updateChecker.check().catch(() => {});
    const info = updateChecker.info();
    const settings = engine.state().settings;
    if (!info.available || settings.autoUpdate === false || !updatePublicKey || process.platform !== 'win32') return;
    if (['downloading', 'verifying', 'installing'].includes(info.status)) return;
    if (settings.autoUpdateWhen === 'night') {
      const minute = zoneTime(Date.now(), settings.timezone) % 1440;
      if (minute < 3 * 60 || minute >= 5 * 60) return;
    }
    const result = await updateChecker.apply();
    if (result.status === 'installing') dispatch('owner', 'update', `يُثبَّت الآن تحديث فاميلي نيتو ${result.latest} تلقائيًا، وسيُعاد تشغيل البرنامج خلال دقيقة.`);
  }
  const assistantTimer = setInterval(() => { void assistant.checkReady().catch(() => {}); }, 60 * 60 * 1000);
  assistantTimer.unref();
  const firstAssistantCheck = setTimeout(() => { void assistant.checkReady().catch(() => {}); }, 15_000);
  firstAssistantCheck.unref();
  const updateTimer = setInterval(() => { void autoUpdateTick().catch(() => {}); }, 20 * 60 * 1000);
  updateTimer.unref();
  const firstUpdateCheck = setTimeout(() => { void updateChecker.check().catch(() => {}); }, 20_000);
  firstUpdateCheck.unref();
  const dnsTimer = setInterval(() => {
    if (windowsFilter.report(false).enabled) void windowsFilter.refresh();
    void watchTakeover().catch(() => {});
    void syncPortalServer().catch(() => {});
    void checkHealth().catch(() => {});
  }, 6000);
  dnsTimer.unref();
  const timer = setInterval(() => {
    if (tickPending) return;
    tickPending = true;
    serialize(async () => {
      communication.expire();
      await reconcile();
      try { familyAlerts(); } catch { /* التنبيهات لا تُوقف التحكم */ }
    }).catch(() => {}).finally(() => { tickPending = false; });
  }, 8000);
  timer.unref();
  // بعد إعادة تشغيل الكمبيوتر أو انقطاع الشبكة: أعد ربط الراوتر تلقائيًا حتى ينجح.
  let routerRetryPending = false;
  const routerRetry = setInterval(() => {
    if (closing || routerRetryPending || network.ready || !routerService?.configured()) return;
    routerRetryPending = true;
    serialize(restoreRouter).catch(() => {}).finally(() => { routerRetryPending = false; });
  }, options.routerRetryMs ?? 10_000);
  routerRetry.unref();
  const closed = new Promise((resolve) => server.once('close', resolve)).then(async () => {
    closing = true;
    setupAbort?.abort();
    clearInterval(routerRetry);
    clearInterval(timer);
    clearInterval(dnsTimer);
    clearInterval(knowledgeTimer);
    dhcpWatcher?.close();
    if (portalServer) await new Promise((resolve) => portalServer.close(() => resolve()));
    // عند إيقاف البرنامج نُرجع الراوتر لوضعه الطبيعي، ونعيد التحويل عند التشغيل القادم.
    if (readTakeover.get()?.applied && network.ready) {
      await Promise.race([releaseTakeover(true).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 10_000))]);
    }
    await windowsFilter.close();
    await routerService?.close();
    await startupHome;
    await Promise.all([...homeListeners].map((listener) => new Promise((resolve) => listener.close(resolve))));
    await updates;
    await Promise.allSettled(deliveries);
    db.close();
  });
  return { server, closed, engine, access, bind, port: Number(website.port || (secure ? 443 : 80)) };
}

function optionsFromEnvironment() {
  const env = process.env;
  const directory = env.FAMILYNITO_DATA || path.join(env.LOCALAPPDATA || env.HOME || __dirname, 'FamilyNito');
  const password = env.FAMILYNITO_OWNER_PASSWORD || undefined;
  const origin = env.FAMILYNITO_URL || 'http://127.0.0.1:8817';
  const bind = env.FAMILYNITO_BIND || '127.0.0.1';
  const tls = env.FAMILYNITO_TLS_CERT && env.FAMILYNITO_TLS_KEY ? {
    cert: fs.readFileSync(env.FAMILYNITO_TLS_CERT), key: fs.readFileSync(env.FAMILYNITO_TLS_KEY),
  } : null;
  const gatewayConfig = env.FAMILYNITO_GATEWAY ? {
    url: env.FAMILYNITO_GATEWAY, password: env.FAMILYNITO_GATEWAY_PASSWORD,
    protectedMacs: (env.FAMILYNITO_PROTECTED_MACS || '').split(',').filter(Boolean),
    ca: env.FAMILYNITO_GATEWAY_CA ? fs.readFileSync(env.FAMILYNITO_GATEWAY_CA) : undefined,
  } : undefined;
  let homeAccess, homeAccessError;
  try { homeAccess = configuredHomeAccess(directory); }
  catch { homeAccessError = 'تعذر قراءة شهادة رابط البيت. شغّل إعداد ربط الجوال داخل البيت مجددًا.'; }
  const configurePhone = process.platform === 'win32' && new URL(origin).origin === 'http://127.0.0.1:8817' && bind === '127.0.0.1'
    ? (mode, signal, firewall) => configureWindowsPhone(directory, mode, signal, firewall) : undefined;
  return { directory, origin, bind, tls, gatewayConfig, password, homeAccess, homeAccessError, configurePhone,
    windowsFilter: { available: process.platform === 'win32' },
    assistantConfig: readAssistantConfig(),
    phoneOrigin: configuredPhoneOrigin(directory, env) };
}

if (require.main === module) {
  try {
    const options = optionsFromEnvironment();
    const { server, bind, port } = start(options);
    server.on('error', (error) => {
      const message = error.code === 'EADDRINUSE'
        ? 'العنوان المحلي مستخدم. أغلق نافذة FamilyNito السابقة ثم افتح النسخة من قائمة ابدأ.'
        : 'تعذر بدء الاستماع على العنوان المعتمد.';
      process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    });
    server.listen(port, bind, () => {
      process.stdout.write(`FamilyNito ${options.origin}\n`);
      if (process.argv.includes('--managed')) {
        // The Windows launcher closes this pipe on Stop or if its process exits.
        process.stdin.once('end', () => server.close());
        process.stdin.resume();
      }
      if (process.platform === 'win32' && process.argv.includes('--open')) {
        const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
        const browser = spawn(shell, ['url.dll,FileProtocolHandler', new URL(options.origin).href], { windowsHide: true, stdio: 'ignore' });
        browser.on('error', () => process.stderr.write('افتح عنوان FamilyNito من المتصفح.\n'));
        browser.unref();
      }
    });
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close());
  } catch (error) {
    process.stderr.write(`${error.status ? error.message : 'تعذر بدء FamilyNito. تحقق من إعدادات الخادم.'}\n`);
    process.exitCode = 1;
  }
}

module.exports = { start };
