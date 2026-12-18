'use strict';

// قاعدة بيانات التعرّف على الراوترات: تجمع أدلة من صفحة الإدارة ومن الشركة المصنّعة لعنوان MAC البوابة.
// التعرّف هنا لا يمنح أي صلاحية تحكم؛ التحكم يبقى لموصّلات مؤكدة فقط (router-catalog.cjs).
// بيانات الشركات من سجل IEEE العام (MA-L) عبر مشروع silverwind/oui-data (رخصة BSD-2).

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

let vendors = null;
function vendorTable(file = path.join(__dirname, 'oui-vendors.txt.gz')) {
  if (vendors) return vendors;
  vendors = new Map();
  try {
    const text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
    for (const line of text.split('\n')) {
      const tab = line.indexOf('\t');
      if (tab === 6) vendors.set(line.slice(0, 6), line.slice(7, 90));
    }
  } catch { /* بدون الجدول يبقى التعرّف من الصفحة فقط */ }
  return vendors;
}

function normalizeMac(value) {
  const hex = String(value || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return hex.length === 12 ? hex : '';
}

function vendorOf(mac) {
  const hex = normalizeMac(mac);
  if (!hex || hex === '000000000000') return null;
  const first = parseInt(hex.slice(0, 2), 16);
  if (first & 1) return null; // عنوان جماعي
  if (first & 2) return { randomized: true, name: null }; // عنوان عشوائي/محلي لا يدل على الشركة
  const name = vendorTable().get(hex.slice(0, 6).toUpperCase());
  return name ? { randomized: false, name } : null;
}

// support: connector = موصل تحكم مؤكد لبعض موديلاتها، guide = تعرّف وشرح دون تحكم مباشر بعد.
const BRANDS = [
  { id: 'huawei', name: 'هواوي (Huawei)', vendor: /huawei/i, page: /huawei|hilink|\/api\/device\/basic_information|<meta name="csrf_param"/i,
    addresses: ['192.168.8.1', '192.168.3.1', '192.168.100.1', '192.168.1.1'], support: 'connector',
    families: 'راوترات 4G/5G (مثل B315 وH138) وراوترات الواي فاي (AX2/AX3).' },
  { id: 'zte', name: 'زد تي إي (ZTE)', vendor: /\bzte\b/i, page: /\bZTE\b|ZXHN|ZXV10|zte_web|MF\d{3}/i,
    addresses: ['192.168.1.1', '192.168.0.1', '192.168.8.1'], support: 'guide', families: 'راوترات الألياف ZXHN وراوترات 4G/5G MF.' },
  { id: 'nokia', name: 'نوكيا (Nokia)', vendor: /nokia|alcatel-lucent/i, page: /nokia|alcatel|G-240W|G-2425/i,
    addresses: ['192.168.1.254', '192.168.18.1', '192.168.1.1'], support: 'guide', families: 'أجهزة الألياف (ONT) وراوترات Beacon.' },
  { id: 'tplink', name: 'تي بي لينك (TP-Link)', vendor: /tp-link|tplink/i, page: /tp-?link|tplinkwifi|tplinkmodem|archer|deco/i,
    addresses: ['192.168.0.1', '192.168.1.1'], support: 'guide', families: 'Archer وDeco وراوترات 4G.' },
  { id: 'mercusys', name: 'ميركيوسيس (Mercusys)', vendor: /mercusys/i, page: /mercusys|mwlogin/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'dlink', name: 'دي لينك (D-Link)', vendor: /d-link/i, page: /d-?link|dlinkrouter/i, addresses: ['192.168.0.1', '192.168.1.1'], support: 'guide' },
  { id: 'netgear', name: 'نت جير (Netgear)', vendor: /netgear/i, page: /netgear|routerlogin/i, addresses: ['192.168.1.1', '10.0.0.1'], support: 'guide' },
  { id: 'asus', name: 'أسوس (ASUS)', vendor: /asustek/i, page: /asus|asuswrt|router\.asus\.com/i, addresses: ['192.168.50.1', '192.168.1.1'], support: 'guide' },
  { id: 'linksys', name: 'لينكسيس (Linksys)', vendor: /linksys|belkin/i, page: /linksys|smart wi-?fi/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'tenda', name: 'تيندا (Tenda)', vendor: /tenda/i, page: /tenda/i, addresses: ['192.168.0.1'], support: 'guide' },
  { id: 'xiaomi', name: 'شاومي (Xiaomi)', vendor: /xiaomi|beijing xiaomi/i, page: /miwifi|xiaomi/i, addresses: ['192.168.31.1'], support: 'guide' },
  { id: 'mikrotik', name: 'مايكروتك (MikroTik)', vendor: /routerboard|mikrotik/i, page: /routeros|mikrotik|webfig/i, addresses: ['192.168.88.1'], support: 'guide' },
  { id: 'ubiquiti', name: 'يوبيكيوتي (Ubiquiti)', vendor: /ubiquiti/i, page: /ubiquiti|unifi|edgeos|airos/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'avm', name: 'فريتز بوكس (AVM FRITZ!Box)', vendor: /\bavm\b/i, page: /fritz!?box/i, addresses: ['192.168.178.1'], support: 'guide' },
  { id: 'sagemcom', name: 'ساجيم كوم (Sagemcom)', vendor: /sagemcom/i, page: /sagemcom/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'fiberhome', name: 'فايبرهوم (FiberHome)', vendor: /fiberhome/i, page: /fiberhome|AN5506/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'zyxel', name: 'زايكسل (Zyxel)', vendor: /zyxel/i, page: /zyxel/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'cudy', name: 'كودي (Cudy)', vendor: /cudy/i, page: /cudy/i, addresses: ['192.168.10.1'], support: 'guide' },
  { id: 'totolink', name: 'توتو لينك (TOTOLINK)', vendor: /zioncom|totolink/i, page: /totolink/i, addresses: ['192.168.0.1'], support: 'guide' },
  { id: 'openwrt', name: 'أوبن دبليو آر تي (OpenWrt)', vendor: null, page: /luci|openwrt/i, addresses: ['192.168.1.1'], support: 'connector' },
  { id: 'gemtek', name: 'جيمتك (Gemtek) — راوتر موبايلي Connect 4G', vendor: /gemtek/i, page: /gemtek|connect[ _-]?4g|wl-?tfq/i,
    addresses: ['192.168.1.1', '192.168.2.1'], support: 'guide', families: 'راوترات موبايلي Connect 4G القديمة (WLTFQ…).' },
  { id: 'cisco', name: 'سيسكو (Cisco)', vendor: /cisco/i, page: /cisco/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'sercomm', name: 'سيركوم (Sercomm)', vendor: /sercomm/i, page: /sercomm/i, addresses: ['192.168.1.1'], support: 'guide' },
  { id: 'arcadyan', name: 'أركادين (Arcadyan)', vendor: /arcadyan/i, page: /arcadyan/i, addresses: ['192.168.1.1'], support: 'guide' },
];

// مكان إعداد DNS للأجهزة (خادم DHCP) في صفحة الراوتر. الأسماء تقريبية وقد تختلف حسب الإصدار.
const DNS_PATHS = {
  huawei: 'راوترات 4G/5G: الإعدادات المتقدمة ← الشبكة المحلية (LAN/DHCP) ← DNS. راوترات الواي فاي AX: المزيد من الوظائف ← إعدادات الشبكة ← LAN.',
  zte: 'Local Network ← LAN ← DHCP Server ← DNS.',
  nokia: 'Network ← LAN ← DHCP ← DNS.',
  tplink: 'Advanced ← Network ← DHCP Server ← Primary/Secondary DNS.',
  mercusys: 'Advanced ← Network ← DHCP Server ← DNS.',
  asus: 'LAN ← DHCP Server ← DNS Server.',
  mikrotik: 'IP ← DHCP Server ← Networks ← DNS Servers.',
  openwrt: 'Network ← Interfaces ← LAN ← DHCP Server ← Advanced ← DHCP-Options (6,عنوان الكمبيوتر).',
};
const GENERIC_DNS_PATH = 'ابحث في الإعدادات عن «LAN» أو «DHCP» أو «الشبكة المحلية»، وفيها خانة «DNS».';

function brandView(brand) {
  if (!brand) return null;
  const { vendor, page, ...view } = brand;
  return { ...view, dnsPath: DNS_PATHS[brand.id] || GENERIC_DNS_PATH };
}

// معرفة إضافية تُحمَّل من خادم البرنامج (knowledge-update.cjs): كلمات بحث نصية فقط، بدون تعابير نمطية،
// حتى لا يستطيع ملف بعيد تعطيل البرنامج أو إبطاءه.
let extra = { version: 0, updatedAt: null, brands: [], notRouters: [] };
function setExtraKnowledge(knowledge) {
  extra = knowledge && Array.isArray(knowledge.brands) ? knowledge : { version: 0, updatedAt: null, brands: [], notRouters: [] };
}
function knowledgeInfo() {
  return { version: extra.version || 0, updatedAt: extra.updatedAt || null, extraBrands: extra.brands.length, builtIn: BRANDS.length };
}
const hasWord = (text, words) => Boolean(text) && (words || []).some((word) => text.includes(word));
function extraView(entry) {
  const base = BRANDS.find((brand) => brand.id === entry.id);
  const view = base ? brandView(base) : { id: entry.id, name: entry.name, addresses: [], support: 'guide', dnsPath: GENERIC_DNS_PATH };
  return { ...view, ...(entry.name ? { name: entry.name } : {}), ...(entry.addresses?.length ? { addresses: entry.addresses } : {}),
    ...(entry.support ? { support: entry.support } : {}), ...(entry.dnsPath ? { dnsPath: entry.dnsPath } : {}),
    ...(entry.families ? { families: entry.families } : {}) };
}

// يجمع الأدلة: نص صفحة الإدارة أولًا، ثم شركة MAC البوابة.
// أجهزة شبكة ليست راوترات (لا توزّع عناوين ولا يمكن التحكم بالإنترنت منها).
const NOT_ROUTERS = [
  { pattern: /\bDES-?\d{4}|\bDGS-?\d{4}|\bTL-S[GF]\d|\bGS\d{3}|\bswitch\b|سويتش|موزع/i, kind: 'switch',
    message: 'هذا سويتش (موزّع كابلات) وليس راوترًا: يوصل الأجهزة بالكابل فقط، ولا يوزّع الإنترنت ولا يمكن التحكم به. اربط البرنامج بالراوتر الذي يأتي منه الإنترنت.' },
  { pattern: /\brepeater\b|extender|\bRE\d{3}\b|مقوي|مقوّي/i, kind: 'extender',
    message: 'هذا مقوّي إشارة وليس الراوتر الرئيسي. اربط البرنامج بالراوتر الذي يأتي منه الإنترنت.' },
];
function notRouter(text) {
  const value = String(text || '').slice(0, 120);
  const match = NOT_ROUTERS.find((entry) => entry.pattern.test(value));
  if (match) return { kind: match.kind, message: match.message };
  const lower = value.toLowerCase();
  const remote = extra.notRouters.find((entry) => hasWord(lower, entry.words));
  return remote ? { kind: remote.kind, message: remote.message } : null;
}

function recognizeBrand({ pageText = '', mac = '' } = {}) {
  const text = String(pageText).slice(0, 64 * 1024);
  const evidence = [];
  const vendor = vendorOf(mac);
  if (vendor?.name) evidence.push(`الشركة المصنّعة حسب عنوان MAC: ${vendor.name}`);
  const lower = text.toLowerCase();
  const vendorLower = (vendor?.name || '').toLowerCase();
  const builtPage = text ? BRANDS.find((brand) => brand.page.test(text)) : null;
  const extraPage = !builtPage && lower ? extra.brands.find((entry) => hasWord(lower, entry.pageWords)) : null;
  const fromPage = builtPage || extraPage;
  if (fromPage) evidence.push(`صفحة الإدارة تحمل علامة ${fromPage.name}`);
  const builtVendor = vendor?.name ? BRANDS.find((brand) => brand.vendor?.test(vendor.name)) : null;
  const fromVendor = builtVendor || (vendorLower ? extra.brands.find((entry) => hasWord(vendorLower, entry.vendorWords)) : null);
  const brand = fromPage || fromVendor;
  const update = brand && extra.brands.find((entry) => entry.id === brand.id);
  return {
    brand: update ? extraView(update) : brandView(brand),
    vendor: vendor?.name || null,
    randomizedMac: Boolean(vendor?.randomized),
    confidence: fromPage && fromVendor && fromPage.id === fromVendor.id ? 'high' : brand ? 'medium' : 'none',
    evidence,
  };
}

module.exports = { recognizeBrand, vendorOf, notRouter, setExtraKnowledge, knowledgeInfo, BRANDS: BRANDS.map(brandView), GENERIC_DNS_PATH };
