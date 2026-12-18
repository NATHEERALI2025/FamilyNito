'use strict';

const dgram = require('node:dgram');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { promisify } = require('node:util');
const { domainToASCII } = require('node:url');
const { onLinkCandidates } = require('./device-identification.cjs');
const { normalizeMac } = require('./gateway.cjs');
const { failure } = require('./access.cjs');
const { homeNetworkContains } = require('./remote-access.cjs');
const { openDnsFilter } = require('./local-dns-filter.cjs');

const SETTINGS = { enabled: false, rules: [] };
const SERVICES = {
  whatsapp: ['whatsapp.com', 'whatsapp.net'],
  snapchat: ['snapchat.com', 'sc-cdn.net', 'snapkit.com', 'snapads.com'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com', 'ytimg.com', 'youtubei.googleapis.com'],
  tiktok: ['tiktok.com', 'tiktokv.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'byteoversea.com', 'ibytedtos.com', 'musical.ly'],
  instagram: ['instagram.com', 'cdninstagram.com'],
  facebook: ['facebook.com', 'fbcdn.net', 'facebook.net', 'fb.com', 'messenger.com'],
  x: ['x.com', 'twitter.com', 'twimg.com', 't.co'],
  telegram: ['telegram.org', 't.me', 'telegram.me'],
  discord: ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net'],
  roblox: ['roblox.com', 'rbxcdn.com'],
  fortnite: ['fortnite.com', 'epicgames.com', 'epicgames.dev'],
  pubg: ['pubgmobile.com', 'pubg.com', 'igamecj.com'],
  netflix: ['netflix.com', 'nflxvideo.net', 'nflximg.net'],
  // برامج VPN الشائعة وخوادم DNS المشفّر التي تُستخدم لتجاوز الفلترة.
  vpn: ['nordvpn.com', 'nordcdn.com', 'expressvpn.com', 'expressapisv2.net', 'surfshark.com', 'protonvpn.com', 'protonvpn.ch',
    'windscribe.com', 'hotspotshield.com', 'hsselite.com', 'tunnelbear.com', 'psiphon.ca', 'psiphon3.com', 'hide.me',
    'cyberghostvpn.com', 'privateinternetaccess.com', 'ipvanish.com', 'vyprvpn.com', 'hola.org', 'holavpn.net', 'urban-vpn.com',
    'betternet.co', 'turbovpn.com', 'innovativeconnecting.com', 'thundervpn.net', 'vpnsuper.net', 'snapvpn.net', 'x-vpn.com',
    'browsec.com', 'zenmate.com', 'speedify.com', 'atlasvpn.com', 'purevpn.com', 'strongvpn.com', 'mullvad.net', 'ivpn.net',
    'privadovpn.com', 'kaspersky-vpn.com', 'cloudflareclient.com', 'warp.plus',
    'dns.google', 'cloudflare-dns.com', 'one.one.one.one', 'dns.quad9.net', 'doh.opendns.com', 'dns.nextdns.io', 'dns.adguard-dns.com'],
};
const VPN_DOMAINS = new Set(SERVICES.vpn);
// خريطة نطاق → خدمة لتسجيل الخدمات التي يستخدمها كل جهاز.
const SERVICE_OF = new Map(Object.entries(SERVICES).flatMap(([key, domains]) => domains.map((domain) => [domain, key])));
const USAGE_WINDOW = 24 * 3_600_000;
// كشف مشاركة الإنترنت: كل نظام يرسل «فحص اتصال» خاصًا به عند اتصاله بالشبكة.
// إذا ظهرت من عنوان MAC واحد فحوص لأنظمة مختلفة، فغالبًا هناك أجهزة أخرى متصلة من خلاله (نقطة اتصال).
const OS_SIGNALS = new Map([
  ['captive.apple.com', 'apple'],
  ['connectivitycheck.gstatic.com', 'android'], ['connectivitycheck.android.com', 'android'],
  ['www.msftconnecttest.com', 'windows'], ['msftconnecttest.com', 'windows'], ['dns.msftncsi.com', 'windows'], ['www.msftncsi.com', 'windows'],
]);
const SHARING_WINDOW = 30 * 60_000;
const OS_NAMES = { apple: 'آبل (آيفون/آيباد)', android: 'أندرويد', windows: 'ويندوز' };

function serviceFor(domain) {
  let target = String(domain || '').toLowerCase().replace(/\.$/, '');
  while (target.includes('.')) {
    const key = SERVICE_OF.get(target);
    if (key) return key;
    target = target.slice(target.indexOf('.') + 1);
  }
  return null;
}

function validDomain(value) {
  if (typeof value !== 'string' || value.length > 253) return null;
  const input = value.trim().toLowerCase().replace(/\.$/, '');
  if (/[^\p{L}\p{M}\p{N}.-]/u.test(input)) return null;
  const domain = domainToASCII(input);
  const labels = domain.split('.');
  return labels.length > 1 && domain.length <= 253 && /[a-z]/.test(labels.at(-1))
    && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? domain : null;
}

function sanitizeRules(rows) {
  const invalid = () => failure(400, 'تحقق من الأجهزة والتطبيقات والنطاقات المختارة.');
  if (!Array.isArray(rows) || rows.length > 16) throw invalid();
  const seen = new Set();
  const rules = rows.map(row => {
    const mac = normalizeMac(row?.mac);
    const domains = row?.domains ?? [];
    if (!mac || seen.has(mac) || !Array.isArray(row.services) || row.services.length > 12
        || row.services.some(key => typeof key !== 'string' || !Object.hasOwn(SERVICES, key))
        || !Array.isArray(domains) || domains.length > 12) throw invalid();
    const services = [...new Set(row.services)].sort();
    const normalized = [...new Set(domains.map(validDomain))].sort();
    if (normalized.includes(null) || (!services.length && !normalized.length)) throw invalid();
    seen.add(mac);
    return { mac, services, domains: normalized };
  }).sort((a, b) => a.mac.localeCompare(b.mac));
  if (Buffer.byteLength(JSON.stringify(rules)) > 7500) throw invalid();
  return rules;
}

function privateAddress(address) {
  if (!net.isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function prefixOf(netmask) {
  if (!net.isIPv4(netmask)) return null;
  const bits = netmask.split('.').map((part) => Number(part).toString(2).padStart(8, '0')).join('');
  return /^1*0*$/.test(bits) ? bits.indexOf('0') === -1 ? 32 : bits.indexOf('0') : null;
}

// يقرأ مخرجات «route print» ويختار البوابة الافتراضية الأقل تكلفة.
function parseDefaultRoutes(text) {
  const routes = [];
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.trim().match(/^0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s*$/);
    if (match && net.isIPv4(match[1]) && net.isIPv4(match[2])) routes.push({ gateway: match[1], address: match[2], metric: Number(match[3]) });
  }
  return routes.sort((a, b) => a.metric - b.metric);
}

// يقرأ جدول «arp -a» (الكلمات قد تكون عربية؛ نعتمد على العنوان والـ MAC فقط).
function parseArp(text) {
  const devices = [];
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.trim().match(/^(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5})\b/i);
    if (match && !/^ff-ff-ff-ff-ff-ff$/i.test(match[2]) && !/^01-00-5e/i.test(match[2])) devices.push({ address: match[1], mac: match[2] });
  }
  return devices;
}

// اكتشاف سريع بأوامر ويندوز الأساسية (أسرع بكثير من أوامر PowerShell التي قد تتجاوز المهلة).
async function quickDiscover(run = promisify(execFile), interfaces = os.networkInterfaces) {
  const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const opts = { windowsHide: true, timeout: 8000, maxBuffer: 262144 };
  const { stdout: routeText } = await run(path.join(system, 'ROUTE.EXE'), ['print', '-4', '0.0.0.0'], opts);
  const local = Object.values(interfaces()).flat().filter((row) => row && row.family === 'IPv4' && !row.internal);
  const route = parseDefaultRoutes(routeText).find((row) => privateAddress(row.gateway) && local.some((item) => item.address === row.address));
  if (!route) return { status: 'unavailable', reason: 'noRoute' };
  const own = local.find((item) => item.address === route.address);
  const prefixLength = Number(String(own.cidr || '').split('/')[1]) || prefixOf(own.netmask);
  let devices = [];
  try { devices = parseArp((await run(path.join(system, 'ARP.EXE'), ['-a', '-N', route.address], opts)).stdout); } catch { /* الجدول اختياري */ }
  return { status: 'available', address: route.address, gateway: route.gateway, prefixLength, servers: [route.gateway], devices };
}

async function discover() {
  try {
    const quick = await quickDiscover();
    if (quick.status === 'available') return quick;
  } catch { /* نرجع لطريقة PowerShell */ }
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await promisify(execFile)(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'Read-LocalFilterPeers.ps1')], { windowsHide: true, timeout: 30000, maxBuffer: 262144 });
  return JSON.parse(stdout);
}

// سبب آخر فشل في تحديد عنوان الكمبيوتر، يظهر كرمز في رسالة الحالة للتشخيص.
let lastSnapshotReason = '';
function rejected(reason) {
  lastSnapshotReason = reason;
  return null;
}

function observedSnapshot(result, interfaces) {
  const { address, gateway, prefixLength } = result || {};
  if (result?.status !== 'available') return rejected(typeof result?.reason === 'string' ? result.reason.slice(0, 20) : 'unavailable');
  if (!privateAddress(address) || !privateAddress(gateway)) return rejected('public');
  if (!Number.isInteger(prefixLength) || prefixLength < 8 || prefixLength > 30
      || !homeNetworkContains({ address, prefixLength }, gateway) || address === gateway) return rejected('subnet');
  const localAddresses = new Set(Object.values(interfaces()).flat().filter(Boolean).map(row => row.address));
  if (!localAddresses.has(address)) return rejected('local');
  const upstream = [...new Set([...(Array.isArray(result.servers) ? result.servers : []), gateway])]
    .filter(ip => net.isIPv4(ip) && !localAddresses.has(ip) && !/^(?:0\.|127\.)/.test(ip)
      && Number(ip.split('.')[0]) < 224).slice(0, 2);
  if (!upstream.length) return rejected('upstream');
  lastSnapshotReason = '';
  const rows = (Array.isArray(result.devices) ? result.devices : []).slice(0, 4096)
    .map(row => ({ address: row?.address, mac: normalizeMac(row?.mac) })).filter(row => row.address !== gateway);
  const clients = onLinkCandidates(address, rows, interfaces);
  return { address, gateway, prefixLength, clients, upstream, capturedAt: Date.now() };
}

function upstreamQuery(query, protocol, address, localAddress) {
  return new Promise((resolve, reject) => {
    const tcp = protocol === 'tcp';
    const socket = tcp ? net.createConnection({ host: address, port: 53, localAddress }) : dgram.createSocket('udp4');
    let finished = false;
    let input = Buffer.alloc(0);
    const timer = setTimeout(() => finish(), 1400);
    function finish(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (tcp) socket.destroy();
      else { try { socket.close(); } catch {} }
      if (result) resolve(result);
      else reject(new Error('Resolver unavailable'));
    }
    socket.on('error', () => finish());
    if (tcp) {
      socket.on('connect', () => {
        const header = Buffer.alloc(2);
        header.writeUInt16BE(query.length);
        socket.write(Buffer.concat([header, query]));
      });
      socket.on('end', () => finish());
      socket.on('data', chunk => {
        if (input.length + chunk.length > 65537) return finish();
        input = Buffer.concat([input, chunk]);
        if (input.length < 2) return;
        const length = input.readUInt16BE(0);
        if (input.length >= length + 2) finish(input.subarray(2, length + 2));
      });
    } else {
      socket.on('message', response => finish(response));
      socket.bind({ address: localAddress, port: 0 }, () => {
        if (finished) return;
        socket.connect(53, address, () => { if (!finished) socket.send(query, error => { if (error) finish(); }); });
      });
    }
  });
}

async function resolveUpstream(query, protocol, snapshot) {
  for (const server of snapshot.upstream) {
    try { return await upstreamQuery(query, protocol, server, snapshot.address); } catch { continue; }
  }
  throw new Error('No DNS response');
}

const rulesVersion = rules => createHash('sha256').update(JSON.stringify(rules)).digest('hex');
const networkBinding = ({ address, gateway, prefixLength }) => `${address}/${prefixLength}|${gateway}`;
// نفس شبكة البيت (نفس الراوتر ونفس حجم الشبكة) حتى لو تغيّر عنوان الكمبيوتر.
const sameHomeNetwork = (binding, snapshot) => typeof binding === 'string'
  && binding.slice(binding.indexOf('/')) === `/${snapshot.prefixLength}|${snapshot.gateway}`;

function createWindowsDnsFilter(db, { readNetwork = discover, openListener = openDnsFilter, resolve = resolveUpstream,
  interfaces = os.networkInterfaces, available = process.platform === 'win32', onVpnAttempt = () => {},
  onSharing = () => {}, osOf = () => null, portalFor = () => false, autoEnable = true } = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS local_dns_filter (id INTEGER PRIMARY KEY CHECK(id=1), settings TEXT NOT NULL)');
  const read = db.prepare('SELECT settings FROM local_dns_filter WHERE id=1');
  const save = db.prepare('INSERT INTO local_dns_filter VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings');
  let settings = SETTINGS;
  let firstRun = false;
  try {
    const saved = JSON.parse(read.get()?.settings || 'null');
    if (saved) settings = { enabled: saved.enabled === true, rules: sanitizeRules(saved.rules), binding: saved.binding };
    else firstRun = true;
  } catch { /* Only valid persisted rules can take effect. */ }
  // أول تشغيل على ويندوز: الفلترة تعمل تلقائيًا دون زر «تفعيل» (المالك يستطيع إيقافها متى شاء).
  if (firstRun && available && autoEnable) {
    settings = { enabled: true, rules: [], binding: undefined };
    try { save.run(JSON.stringify(settings)); } catch { /* يُعاد الحفظ عند أول ضبط */ }
  }
  let snapshot;
  let listener;
  let pendingRefresh;
  let pendingStart;
  let closed = false;
  let status = settings.enabled ? 'waiting' : 'off';
  let message = settings.enabled ? 'بانتظار اتصال كمبيوتر البيت بالشبكة.' : 'فلترة DNS متوقفة.';
  const dnsSeen = new Map();
  // كل جهاز يسأل خادم DNS في الكمبيوتر (لمعرفة هل وصلت الفلترة لأجهزة البيت فعلًا).
  const queriers = new Map();
  let policyByMac = new Map();
  // قواعد «حجب التطبيقات والمواقع» من البرنامج نفسه (لكل جهاز): تُضاف إلى قواعد الفلترة اليدوية ولا تُحفظ هنا.
  let autoPolicies = new Map();

  function compileRules() {
    policyByMac = new Map(settings.rules.map(rule => [rule.mac,
      new Set([...rule.domains, ...rule.services.flatMap(service => SERVICES[service])])]));
    for (const [mac, domains] of autoPolicies) {
      const existing = policyByMac.get(mac) || new Set();
      for (const domain of domains) existing.add(domain);
      policyByMac.set(mac, existing);
    }
  }
  compileRules();

  function setAutoPolicies(list) {
    const next = new Map();
    for (const row of Array.isArray(list) ? list : []) {
      const mac = normalizeMac(row?.mac);
      const domains = Array.isArray(row?.domains) ? row.domains.filter(domain => typeof domain === 'string' && domain.length < 254).map(domain => domain.toLowerCase()) : [];
      if (mac && domains.length) next.set(mac, new Set(domains));
    }
    const changed = next.size !== autoPolicies.size || [...next].some(([mac, domains]) => {
      const previous = autoPolicies.get(mac);
      return !previous || previous.size !== domains.size || [...domains].some(domain => !previous.has(domain));
    });
    autoPolicies = next;
    if (changed) compileRules();
    return changed;
  }

  function report(local, names = new Map()) {
    const devices = [...(snapshot?.clients || [])].map(([address, mac]) => ({ address, mac, name: names.get(mac) || '' }));
    return { status: available ? status : 'unavailable', message: available ? message : 'يحتاج محرك DNS إلى كمبيوتر ويندوز.',
      enabled: settings.enabled, canStart: Boolean(local && available && snapshot && !listener && !pendingStart && !closed),
      canConfigure: Boolean(available && (local || settings.enabled)), address: snapshot?.address, devices, usage: usageReport(), sharing: sharingReport(), coverage: coverageReport(devices),
      relay: { recent: relayedAt > Date.now() - 600000, count: relayedCount },
      autoRules: [...autoPolicies].map(([mac, domains]) => ({ mac, domains: domains.size, name: names.get(mac) || '',
        applied: Boolean(listener) && (queriers.get(mac) || 0) > Date.now() - 600000 })),
      rulesVersion: rulesVersion(settings.rules), rules: settings.rules.map(rule => {
        const address = devices.find(row => row.mac === rule.mac)?.address;
        const last = dnsSeen.get(rule.mac);
        return { ...rule, applied: Boolean(listener && address && last?.address === address && Date.now() - last.at < 180000) };
      }) };
  }

  const signals = new Map();
  const sharingAlerted = new Map();
  function noteSignal(mac, domain) {
    const family = OS_SIGNALS.get(String(domain || '').toLowerCase().replace(/\.$/, ''));
    if (!mac || !family) return;
    const now = Date.now();
    let seen = signals.get(mac);
    if (!seen) {
      if (signals.size >= 512) return;
      signals.set(mac, seen = new Map());
    }
    seen.set(family, now);
    const families = new Set([...seen].filter(([, at]) => now - at < SHARING_WINDOW).map(([name]) => name));
    let own = null;
    try { own = osOf(mac); } catch { own = null; }
    if (own) families.add(own);
    if (families.size < 2 || now - (sharingAlerted.get(mac) || 0) < 3_600_000) return;
    sharingAlerted.set(mac, now);
    try { onSharing(mac, [...families].map((name) => OS_NAMES[name] || name)); } catch { /* التنبيه لا يوقف DNS */ }
  }
  function sharingReport() {
    const now = Date.now();
    return [...sharingAlerted].filter(([, at]) => now - at < 6 * 3_600_000).map(([mac, at]) => ({ mac, at }));
  }

  const usage = new Map();
  function noteUsage(mac, domain, blocked) {
    const service = serviceFor(domain);
    if (!mac || !service) return;
    let seen = usage.get(mac);
    if (!seen) {
      if (usage.size >= 256) return;
      usage.set(mac, seen = new Map());
    }
    const row = seen.get(service) || { count: 0, last: 0, blocked: 0 };
    row.count += 1;
    row.last = Date.now();
    if (blocked) row.blocked += 1;
    seen.set(service, row);
  }

  function coverageReport(devices) {
    const recent = Date.now() - 600000;
    const usingMacs = devices.filter((device) => (queriers.get(device.mac) || 0) > recent).map((device) => device.mac);
    return { using: usingMacs.length, usingMacs, total: devices.length, listening: Boolean(listener) };
  }

  function usageReport() {
    const cutoff = Date.now() - USAGE_WINDOW;
    const result = {};
    for (const [mac, seen] of usage) {
      for (const [service, row] of seen) if (row.last < cutoff) seen.delete(service);
      if (!seen.size) { usage.delete(mac); continue; }
      result[mac] = [...seen].map(([service, row]) => ({ service, ...row })).sort((a, b) => b.count - a.count);
    }
    return result;
  }

  // بوابة التعريف: الأجهزة المطلوب تعريفها تُوجَّه كل أسمائها إلى كمبيوتر FamilyNito.
  function redirectTo(address) {
    if (!snapshot || Date.now() - snapshot.capturedAt > 15000) return null;
    const mac = snapshot.clients.get(address);
    let portal = false;
    try { portal = Boolean(mac && portalFor(mac)); } catch { portal = false; }
    return portal ? snapshot.address : null;
  }
  function clientMac(address) {
    return snapshot?.clients.get(String(address || '').replace(/^::ffff:/, '')) || null;
  }

  function shouldBlock(address, domain) {
    const blocked = decide(address, domain);
    if (snapshot) {
      const mac = snapshot.clients.get(address);
      noteUsage(mac, domain, blocked);
      noteSignal(mac, domain);
    }
    return blocked;
  }

  // طلبات تأتي من عنوان الراوتر نفسه = الراوتر يمرر DNS باسمه (DNS relay) فلا يمكن تمييز الجهاز الذي سأل.
  let relayedAt = 0;
  let relayedCount = 0;
  function decide(address, domain) {
    if (!snapshot || Date.now() - snapshot.capturedAt > 15000) return false;
    if (address === snapshot.gateway) { relayedAt = Date.now(); relayedCount++; }
    const mac = snapshot.clients.get(address);
    if (mac && (queriers.size < 2048 || queriers.has(mac))) queriers.set(mac, Date.now());
    const domains = policyByMac.get(mac);
    if (!domains) return false;
    dnsSeen.set(mac, { address, at: Date.now() });
    let target = domain;
    while (target.includes('.')) {
      if (domains.has(target)) {
        if (VPN_DOMAINS.has(target)) noteVpn(mac, target);
        return true;
      }
      target = target.slice(target.indexOf('.') + 1);
    }
    return false;
  }

  const vpnNoticed = new Map();
  function noteVpn(mac, domain) {
    const now = Date.now();
    if (now - (vpnNoticed.get(mac) ?? 0) < 30 * 60_000) return;
    vpnNoticed.set(mac, now);
    try { onVpnAttempt(mac, domain); } catch { /* Alerts never break DNS answers. */ }
  }

  async function stop() {
    const previous = listener;
    listener = undefined;
    dnsSeen.clear();
    queriers.clear();
    await previous?.close();
  }

  function activate() {
    if (pendingStart) return pendingStart;
    if (closed || listener || !snapshot || !settings.enabled) return Promise.resolve();
    const { address } = snapshot;
    pendingStart = (async () => {
      try {
        const server = await openListener({ address, shouldBlock, redirectTo,
          allowClient: ip => snapshot?.address === address && homeNetworkContains(snapshot, ip),
          resolveQuery: (query, protocol) => {
            if (snapshot?.address !== address) throw new Error('Network changed');
            return resolve(query, protocol, snapshot);
          },
          onError: () => {
            status = 'error';
            message = 'توقفت خدمة DNS. أعد تشغيلها من FamilyNito.';
            void stop();
          },
        });
        if (closed || !settings.enabled || snapshot?.address !== address) { await server.close(); return; }
        listener = server;
        status = 'ready';
        message = 'خادم DNS جاهز. استخدم عنوانه في إعدادات Wi-Fi للجهاز الذي تريد فلترته.';
      } catch (error) {
        status = 'error';
        message = error.code === 'EADDRINUSE' ? 'المنفذ 53 مستخدم على هذا الكمبيوتر. أوقف خدمة DNS الأخرى ثم أعد المحاولة.'
          : 'تعذّر فتح خدمة DNS على عنوان الكمبيوتر.';
      }
    })().finally(() => { pendingStart = null; });
    return pendingStart;
  }

  function refresh() {
    if (!available || closed) return Promise.resolve();
    if (pendingRefresh) return pendingRefresh;
    pendingRefresh = (async () => {
      const previous = snapshot;
      try { snapshot = observedSnapshot(await readNetwork(), interfaces); }
      catch (error) { snapshot = rejected(error?.killed || error?.signal ? 'timeout' : error instanceof SyntaxError ? 'format' : 'script'); }
      if (closed) return;
      if (!snapshot) {
        await stop();
        status = settings.enabled ? 'waiting' : 'off';
        message = `تعذّر تحديد عنوان كمبيوتر البيت على شبكة الراوتر.${lastSnapshotReason ? ` (رمز: ${lastSnapshotReason})` : ''}`;
        return;
      }
      if (listener && (snapshot.address !== previous?.address || snapshot.gateway !== previous?.gateway
          || snapshot.prefixLength !== previous?.prefixLength)) {
        await stop();
        status = 'waiting';
        message = 'تغيّر عنوان الشبكة. يُعاد تشغيل الخدمة تلقائيًا إذا كانت نفس شبكة البيت.';
      }
      if (!settings.enabled) {
        if (!listener) message = 'فلترة DNS متوقفة.';
      } else if (!listener && (status === 'waiting' || status === 'error')) {
        // تشغيل تلقائي دائم: بعد خطأ أو انقطاع أو تغيّر عنوان الكمبيوتر على نفس شبكة البيت.
        // التشغيل التلقائي الأول: لم تُربط الفلترة بشبكة بعد، فنعتمد شبكة البيت الحالية.
        if (!settings.binding || (networkBinding(snapshot) !== settings.binding && sameHomeNetwork(settings.binding, snapshot))) {
          settings = { ...settings, binding: networkBinding(snapshot) };
          save.run(JSON.stringify(settings));
        }
        if (networkBinding(snapshot) === settings.binding) await activate();
        else message = 'فعّل الخدمة من كمبيوتر البيت على الشبكة الحالية، ثم تأكد من عنوان DNS في الجهاز.';
      }
    })().finally(() => { pendingRefresh = null; });
    return pendingRefresh;
  }

  async function configure(fields, local) {
    if (!available || closed) throw failure(503, 'محرك DNS غير متاح.');
    if (typeof fields.enabled !== 'boolean') throw failure(400, 'حدّد حالة فلترة DNS.');
    if (!local && !settings.enabled) throw failure(403, 'شغّل محرك DNS أولًا من كمبيوتر البيت.');
    if (fields.rules !== undefined && fields.rulesVersion !== rulesVersion(settings.rules)) {
      throw failure(409, 'تغيّرت قواعد DNS. حدّث القائمة ثم أعد المحاولة.');
    }
    if (fields.rules !== undefined || (fields.enabled && !listener)) await refresh();
    const rules = fields.rules === undefined ? settings.rules : sanitizeRules(fields.rules);
    const eligible = new Set([...settings.rules.map(row => row.mac), ...(snapshot?.clients.values() || [])]);
    if (rules.some(rule => !eligible.has(rule.mac))) throw failure(409, 'اختر جهازًا ظهر على شبكة البيت.');
    const binding = fields.enabled && local && snapshot ? networkBinding(snapshot) : settings.binding;
    const next = { enabled: fields.enabled, rules, binding };
    save.run(JSON.stringify(next));
    settings = next;
    compileRules();
    if (!next.enabled) {
      await stop();
      status = 'off';
      message = 'فلترة DNS متوقفة.';
    } else if (local && !listener) await activate();
  }

  return { report, configure, refresh, clientMac, setAutoPolicies, async close() {
    closed = true;
    await stop();
    await pendingStart;
  } };
}

module.exports = { createWindowsDnsFilter, sanitizeRules, SERVICES, parseDefaultRoutes, parseArp, quickDiscover };
