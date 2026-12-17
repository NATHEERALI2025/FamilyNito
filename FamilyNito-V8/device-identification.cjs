'use strict';

const { isIPv4 } = require('node:net');
const { networkInterfaces } = require('node:os');

const DEVICE_TYPES = ['جوال', 'لوحي', 'كمبيوتر', 'ألعاب', 'تلفزيون', 'أخرى', 'آيباد', 'طابعة', 'بلايستيشن',
  'جهاز بث', 'كاميرا', 'سماعة', 'ساعة ذكية', 'راوتر', 'لابتوب'];
const HINTS = new Map([
  ['phone', 'جوال'], ['mobile phone', 'جوال'], ['smartphone', 'جوال'], ['iphone', 'جوال'],
  ['smart phone', 'جوال'], ['cell phone', 'جوال'], ['handset', 'جوال'], ['android phone', 'جوال'],
  ['tablet', 'لوحي'], ['ipad', 'آيباد'], ['computer', 'كمبيوتر'], ['pc', 'كمبيوتر'], ['laptop', 'لابتوب'], ['notebook', 'لابتوب'],
  ['television', 'تلفزيون'], ['smart tv', 'تلفزيون'], ['tv', 'تلفزيون'], ['printer', 'طابعة'],
  ['playstation', 'بلايستيشن'], ['game console', 'ألعاب'], ['gaming console', 'ألعاب'],
  ['streaming device', 'جهاز بث'], ['media streaming player', 'جهاز بث'], ['ip camera', 'كاميرا'],
  ['camera', 'كاميرا'], ['smart speaker', 'سماعة'], ['smartwatch', 'ساعة ذكية'], ['router', 'راوتر'],
  ...DEVICE_TYPES.filter((type) => type !== 'أخرى').map((type) => [type, type]),
]);
const MODEL_RULES = [
  ['آيباد', / ipad(?:\d{1,2}(?: \d+)?| mini| air| pro)? /u],
  // Huawei's published model IDs for nova 13, Pura 90s Pro Max, and Pura 70.
  ['جوال', /^ (?:huawei )?(?:blk|sca|ady) lx9 $/u],
  ['جوال', / (?:iphone(?:\d{1,2}(?: \d+)?)?|(?:google )?pixel \d{1,2}[a-z]?|redmi (?:a[1-9][a-z]?|note \d{1,2})|poco [xcfm]\d{1,2}) /u],
  ['جوال', / (?:honor (?:[2-6]00(?: pro| lite| smart)?|x\d{1,2}[a-z]?|magic (?:v\d{0,2}|\d{1,2})(?: pro| lite)?|magic\d{1,2})) /u],
  ['جوال', / (?:galaxy (?:[sa]\d{2}|z (?:fold|flip)\d*)|sm [asfmg]\d{3}[a-z0-9]{0,7}) /u],
  ['جوال', / (?:oppo reno\d{1,2}|oppo (?:find [xn]\d{1,2}|a\d{2,3}[a-z]?)|oneplus (?:nord \d{1,2}|\d{1,2})|vivo [yvx]\d{1,3}[a-z]?) /u],
  ['لوحي', / (?:galaxy tab|honor pad|magicpad\d*|redmi pad|poco pad|pixel tablet|sm [xtp]\d{3}[a-z0-9]{0,7}) /u],
  ['لابتوب', / (?:macbook(?:air|pro)?\d*|chromebook|magicbook|thinkpad|ideapad|zenbook|vivobook|matebook) /u],
  ['تلفزيون', / (?:bravia|samsung smart tv|lg oled tv) /u],
  ['طابعة', / (?:laserjet|officejet|deskjet|ecotank|brother (?:mfc|dcp|hl) [a-z0-9]+) /u],
  ['بلايستيشن', / (?:playstation(?: [345])?|ps[345]|ps [345]) /u],
  ['ألعاب', / (?:xbox|nintendo switch) /u],
  ['جهاز بث', / (?:chromecast|apple tv|appletv\d*(?: \d+)?|fire tv stick) /u],
  ['كاميرا', / (?:ip camera|network camera|reolink (?:argus|rlc)|tapo c\d{3}) /u],
  ['سماعة', / (?:homepod|galaxy buds|honor earbuds|soundbar) /u],
  ['ساعة ذكية', / (?:apple watch|galaxy watch|honor watch) /u],
  ['راوتر', / (?:openwrt|mikrotik routerboard|unifi dream machine|fritz box) /u],
];
const NAME_RULES = [
  ['آيباد', / (?:آيباد|ايباد) /u], ['جوال', / (?:smartphone|mobile phone|phone|جوال|هاتف|ايفون|آيفون) /u],
  ['لوحي', / (?:tablet|لوحي) /u], ['لابتوب', / (?:laptop|notebook|لابتوب|لاب توب) /u], ['كمبيوتر', / (?:computer|desktop|windows pc|كمبيوتر|حاسوب) /u],
  ['تلفزيون', / (?:tv|television|تلفزيون|تلفاز|شاشة ذكية) /u], ['طابعة', / (?:printer|طابعة) /u],
  ['بلايستيشن', / (?:بلايستيشن|بلاي ستيشن) /u], ['ألعاب', / (?:gaming console|game console|ألعاب) /u],
  ['كاميرا', / (?:كاميرا مراقبة|كاميرا شبكة) /u], ['راوتر', / (?:wi fi router|راوتر) /u],
];
const SYSTEM_RULES = [
  ['جوال', / (?:android (?:phone|smartphone|mobile)(?: \d{1,2})?|android \d{1,2} mobile|windows phone) /u],
  ['لوحي', / (?:android tablet) /u], ['آيباد', / (?:ipados) /u],
  ['تلفزيون', / (?:android tv|google tv|hbbtv|tizen tv|webos tv) /u],
];
const ACCESSORY = / (?:controller|dualshock|dualsense|headset|remote|cover|ريموت|جراب) /u;
const STREAMING_TV_NAME = /\b(?:apple tv|fire tv stick)\b/gu;

function normalize(value) {
  return typeof value === 'string' ? value.slice(0, 100).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
}

function matchesTypes(values, rules) {
  const matches = new Set();
  for (const value of values) {
    const name = ` ${normalize(value)} `;
    if (ACCESSORY.test(name)) continue;
    for (const [type, pattern] of rules) {
      if (pattern.test(type === 'تلفزيون' ? name.replace(STREAMING_TV_NAME, '') : name)) matches.add(type);
    }
  }
  return matches;
}

function detectedType({ name, hostname, typeHint, typeHints = [], modelHints = [], osHints = [] }) {
  const categories = new Set([typeHint, ...typeHints].map((value) => HINTS.get(normalize(value))).filter(Boolean));
  const raw = hostname || name;
  const models = matchesTypes(modelHints, MODEL_RULES);
  const systems = matchesTypes(osHints, SYSTEM_RULES);
  const names = matchesTypes([raw], [...MODEL_RULES, ...NAME_RULES]);
  if (categories.size > 1 || models.size > 1 || systems.size > 1) return {};
  const [category] = categories;
  const [model] = models;
  const [system] = systems;
  const direct = new Set([category, model, system].filter(Boolean));
  if (direct.has('آيباد')) direct.delete('لوحي');
  if (direct.size > 1) return {};
  if (model) return { type: model, typeSource: 'model' };
  if (system === 'آيباد' && category === 'لوحي') return { type: system, typeSource: 'system' };
  if (category) return { type: category, typeSource: 'router' };
  if (names.size > 1) return {};
  const [named] = names;
  if (system && named && system !== named) return {};
  if (system) return { type: system, typeSource: 'system' };
  return named ? { type: named, typeSource: 'name' } : {};
}

function browserDeviceType(headers) {
  const agent = typeof headers['user-agent'] === 'string' ? headers['user-agent'].slice(0, 512) : '';
  if (/\bPlayStation\s+[345]\b/i.test(agent)) return 'بلايستيشن';
  if (/\bCrKey\b/i.test(agent)) return 'جهاز بث';
  if (/\b(?:HbbTV|Smart[- ]TV|Android TV)\b/i.test(agent)) return 'تلفزيون';
  if (/\biPad\b/i.test(agent)) return 'آيباد';
  if (/\biPhone\b/i.test(agent)) return 'جوال';
  if (/\bAndroid\b/i.test(agent) && /\bMobile\b/i.test(agent)) return 'جوال';
  if (/\b(?:Windows NT|CrOS)\b/i.test(agent) && !/\bMobile\b/i.test(agent)) return 'كمبيوتر';
  return null;
}

function matchInventoryPeer(inventory, address, headers, now = Date.now()) {
  if (!isIPv4(address) || !inventory || !Number.isSafeInteger(inventory.capturedAt)
      || inventory.capturedAt > now + 2000 || now - inventory.capturedAt >= 25_000) return null;
  const matching = inventory.devices.filter((device) => device.address === address);
  const type = browserDeviceType(headers);
  return type && matching.length === 1 ? { mac: matching[0].mac, type } : null;
}

function privateAddress(value) {
  if (!isIPv4(value)) return false;
  const [a, b] = value.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function addressNumber(value) {
  return value.split('.').reduce((number, octet) => number * 256 + Number(octet), 0);
}

function onLinkCandidates(local, devices, interfaces = networkInterfaces) {
  const eligible = new Map();
  if (!privateAddress(local) || !Array.isArray(devices) || devices.length > 4096) return eligible;
  const matching = Object.values(interfaces()).flat().filter((row) => row && row.address === local && row.internal === false);
  if (matching.length !== 1 || !isIPv4(matching[0].netmask)) return eligible;
  const mask = addressNumber(matching[0].netmask);
  const hostMask = ~mask >>> 0;
  if (!mask || (hostMask & (hostMask + 1)) !== 0 || hostMask <= 1) return eligible;
  const network = (addressNumber(local) & mask) >>> 0;
  const broadcast = (network | hostMask) >>> 0;
  const addresses = new Map();
  const macs = new Map();
  for (const device of devices) {
    const { mac, address } = device || {};
    if (typeof mac !== 'string' || !/^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/u.test(mac)
      || mac === '00:00:00:00:00:00' || (Number.parseInt(mac.slice(0, 2), 16) & 1)
      || !privateAddress(address) || address === local) continue;
    const number = addressNumber(address);
    if (number <= network || number >= broadcast) continue;
    if (!addresses.has(address)) addresses.set(address, mac);
    else if (addresses.get(address) !== mac) addresses.set(address, null);
    if (!macs.has(mac)) macs.set(mac, address);
    else if (macs.get(mac) !== address) macs.set(mac, null);
  }
  for (const [address, mac] of addresses) if (mac && macs.get(mac) === address) eligible.set(address, mac);
  return eligible;
}

module.exports = { DEVICE_TYPES, detectedType, matchInventoryPeer, onLinkCandidates };

// ---------- اسم الموديل المعروض ----------
// يحوّل ما يعلنه الجهاز (معرّف أبل، رمز سامسونج، اسم Fing...) إلى اسم موديل مفهوم، ولا يخمّن إن لم يتعرّف عليه.
const APPLE_IDS = new Map(Object.entries({
  'iphone12,1': 'iPhone 11', 'iphone12,3': 'iPhone 11 Pro', 'iphone12,5': 'iPhone 11 Pro Max', 'iphone12,8': 'iPhone SE',
  'iphone13,1': 'iPhone 12 mini', 'iphone13,2': 'iPhone 12', 'iphone13,3': 'iPhone 12 Pro', 'iphone13,4': 'iPhone 12 Pro Max',
  'iphone14,4': 'iPhone 13 mini', 'iphone14,5': 'iPhone 13', 'iphone14,2': 'iPhone 13 Pro', 'iphone14,3': 'iPhone 13 Pro Max',
  'iphone14,6': 'iPhone SE', 'iphone14,7': 'iPhone 14', 'iphone14,8': 'iPhone 14 Plus', 'iphone15,2': 'iPhone 14 Pro',
  'iphone15,3': 'iPhone 14 Pro Max', 'iphone15,4': 'iPhone 15', 'iphone15,5': 'iPhone 15 Plus', 'iphone16,1': 'iPhone 15 Pro',
  'iphone16,2': 'iPhone 15 Pro Max', 'iphone17,3': 'iPhone 16', 'iphone17,4': 'iPhone 16 Plus', 'iphone17,1': 'iPhone 16 Pro',
  'iphone17,2': 'iPhone 16 Pro Max', 'iphone17,5': 'iPhone 16e',
  'iphone18,1': 'iPhone 17 Pro', 'iphone18,2': 'iPhone 17 Pro Max', 'iphone18,3': 'iPhone 17', 'iphone18,4': 'iPhone Air',
  'iphone11,8': 'iPhone XR', 'iphone11,2': 'iPhone XS', 'iphone11,6': 'iPhone XS Max', 'iphone10,3': 'iPhone X', 'iphone10,6': 'iPhone X',
  'iphone10,1': 'iPhone 8', 'iphone10,4': 'iPhone 8', 'iphone10,2': 'iPhone 8 Plus', 'iphone10,5': 'iPhone 8 Plus',
}));
const SAMSUNG_CODES = new Map(Object.entries({
  s901: 'Galaxy S22', s906: 'Galaxy S22+', s908: 'Galaxy S22 Ultra', s911: 'Galaxy S23', s916: 'Galaxy S23+', s918: 'Galaxy S23 Ultra',
  s921: 'Galaxy S24', s926: 'Galaxy S24+', s928: 'Galaxy S24 Ultra', s931: 'Galaxy S25', s936: 'Galaxy S25+', s938: 'Galaxy S25 Ultra',
  f936: 'Galaxy Z Fold4', f946: 'Galaxy Z Fold5', f956: 'Galaxy Z Fold6', f721: 'Galaxy Z Flip4', f731: 'Galaxy Z Flip5', f741: 'Galaxy Z Flip6',
  a146: 'Galaxy A14', a156: 'Galaxy A15', a256: 'Galaxy A25', a346: 'Galaxy A34', a356: 'Galaxy A35', a546: 'Galaxy A54', a556: 'Galaxy A55',
  s991: 'Galaxy S21', s996: 'Galaxy S21+', s998: 'Galaxy S21 Ultra', g990: 'Galaxy S21 FE', s711: 'Galaxy S23 FE', s721: 'Galaxy S24 FE',
  s937: 'Galaxy S25 Edge', f966: 'Galaxy Z Fold7', f766: 'Galaxy Z Flip7', a055: 'Galaxy A05', a057: 'Galaxy A05s', a065: 'Galaxy A06',
  a135: 'Galaxy A13', a137: 'Galaxy A13', a145: 'Galaxy A14', a155: 'Galaxy A15', a165: 'Galaxy A16', a166: 'Galaxy A16',
  a235: 'Galaxy A23', a245: 'Galaxy A24', a336: 'Galaxy A33', a536: 'Galaxy A53', a266: 'Galaxy A26', a366: 'Galaxy A36', a566: 'Galaxy A56',
  m146: 'Galaxy M14', m156: 'Galaxy M15', m346: 'Galaxy M34', m356: 'Galaxy M35',
  x200: 'Galaxy Tab A8', x110: 'Galaxy Tab A9', x210: 'Galaxy Tab A9+', x710: 'Galaxy Tab S9', x810: 'Galaxy Tab S9+', x910: 'Galaxy Tab S9 Ultra',
  x620: 'Galaxy Tab S9 FE', x520: 'Galaxy Tab S10 FE', x820: 'Galaxy Tab S10+', x920: 'Galaxy Tab S10 Ultra',
}));
const title = (value) => value.replace(/\s+/g, ' ').trim();
const cap = (word) => word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : '';
const MODEL_PATTERNS = [
  [/\biphone ?((?:[6-9]|1[0-7]))(?: ?(pro max|pro|plus|mini)|(e))?\b/i,
    (m) => title(`iPhone ${m[1]}${m[3] ? 'e' : m[2] ? ' ' + m[2].split(' ').map((w) => w.toLowerCase() === 'mini' ? 'mini' : cap(w)).join(' ') : ''}`)],
  [/\biphone ?se\b/i, () => 'iPhone SE'],
  [/\bipad ?(pro|air|mini)?\b/i, (m) => title(`iPad ${m[1] ? (m[1].toLowerCase() === 'mini' ? 'mini' : cap(m[1])) : ''}`)],
  [/\bmacbook ?(air|pro)?\b/i, (m) => title(`MacBook ${cap(m[1])}`)],
  [/\bimac\b/i, () => 'iMac'],
  [/\bapple ?watch\b/i, () => 'Apple Watch'],
  [/\bgalaxy ?(z ?fold|z ?flip|s|a|note|tab ?s|tab ?a) ?(\d{1,2})(\+| ?(?:ultra|plus|fe)\b)?/i, (m) => {
    const line = m[1].toLowerCase().replace(/\s+/g, '');
    const name = { zfold: 'Z Fold', zflip: 'Z Flip', s: 'S', a: 'A', note: 'Note', tabs: 'Tab S', taba: 'Tab A' }[line];
    const extra = (m[3] || '').trim().toLowerCase();
    return `Galaxy ${name}${m[2]}${extra === '+' || extra === 'plus' ? '+' : extra === 'ultra' ? ' Ultra' : extra === 'fe' ? ' FE' : ''}`;
  }],
  [/\bsm ?([sfagmx]\d{3})/i, (m) => SAMSUNG_CODES.get(m[1].toLowerCase()) || null],
  [/\bredmi ?note ?(\d{1,2})(?: ?(pro\+|pro plus|pro|s))?(?!\w)/i, (m) => title(`Redmi Note ${m[1]}${m[2] ? ' ' + (m[2].toLowerCase().startsWith('pro') ? (m[2].includes('+') || /plus/i.test(m[2]) ? 'Pro+' : 'Pro') : 'S') : ''}`)],
  [/\bredmi ?(\d{1,2}[a-z]?)\b/i, (m) => `Redmi ${m[1].toUpperCase()}`],
  [/\bpoco ?([xfmc]\d{1,2})(?: ?(pro|gt))?\b/i, (m) => title(`POCO ${m[1].toUpperCase()}${m[2] ? ' ' + (m[2].toLowerCase() === 'gt' ? 'GT' : 'Pro') : ''}`)],
  [/\bxiaomi ?(\d{2})(?: ?(t pro|ultra|pro|t))?\b/i, (m) => title(`Xiaomi ${m[1]}${m[2] ? ' ' + m[2].split(' ').map((w) => w.toLowerCase() === 't' ? 'T' : cap(w)).join(' ') : ''}`)],
  [/\bhonor ?(x\d{1,2}[a-z]?|magic ?\d(?: ?(?:pro|lite))?|\d{2,3}(?: ?(?:pro|lite))?)\b/i, (m) => title(`HONOR ${m[1].replace(/^x/i, 'X').replace(/magic/i, 'Magic').replace(/pro/i, 'Pro').replace(/lite/i, 'Lite')}`)],
  [/\bhuawei ?(p\d{2}|mate ?\d{2}|nova ?\d{1,2})(?: ?(pro\+?|lite))?(?!\w)/i, (m) => title(`HUAWEI ${m[1].replace(/^p/i, 'P').replace(/mate/i, 'Mate').replace(/nova/i, 'nova')}${m[2] ? ' ' + cap(m[2]) : ''}`)],
  [/\b(?:oppo ?)?reno ?(\d{1,2})(?: ?(pro\+?|f|z))?(?!\w)/i, (m) => title(`OPPO Reno${m[1]}${m[2] ? ' ' + (m[2].length > 1 ? cap(m[2]) : m[2].toUpperCase()) : ''}`)],
  [/\bvivo ?([xyvt]\d{1,3}[a-z]?)\b/i, (m) => `vivo ${m[1].toUpperCase()}`],
  [/\brealme ?(\d{1,2}|c\d{2}|gt ?\d?)(?: ?(pro\+?|pro))?(?!\w)/i, (m) => title(`realme ${m[1].toUpperCase()}${m[2] ? ' ' + cap(m[2]) : ''}`)],
  [/\boneplus ?(\d{1,2}[rt]?|nord ?\w{0,6})\b/i, (m) => title(`OnePlus ${/^\d/.test(m[1]) ? m[1].toUpperCase() : cap(m[1])}`)],
  [/\bpixel ?(\d{1,2})(?: ?(pro xl|pro fold|pro|xl)|(a))?\b/i, (m) => title(`Pixel ${m[1]}${m[3] ? 'a' : m[2] ? ' ' + m[2].split(' ').map((w) => w.toLowerCase() === 'xl' ? 'XL' : cap(w)).join(' ') : ''}`)],
  [/\b(?:playstation ?|ps ?)([345])\b/i, (m) => `PlayStation ${m[1]}`],
  [/\bxbox ?series ?([xs])\b/i, (m) => `Xbox Series ${m[1].toUpperCase()}`],
  [/\bnintendo ?switch\b/i, () => 'Nintendo Switch'],
  [/\bapple ?tv\b/i, () => 'Apple TV'], [/\bchromecast\b/i, () => 'Chromecast'], [/\bhomepod ?(mini)?\b/i, (m) => m[1] ? 'HomePod mini' : 'HomePod'],
];

function modelName(hints = [], { make } = {}) {
  for (const raw of hints) {
    if (typeof raw !== 'string' || !raw || raw.length > 120) continue;
    const text = raw.replace(/[_-]+/g, ' ');
    const apple = APPLE_IDS.get(text.trim().toLowerCase());
    if (apple) return apple;
    for (const [pattern, format] of MODEL_PATTERNS) {
      const match = text.match(pattern);
      const value = match && format(match);
      if (value) return value.slice(0, 40);
    }
  }
  // اسم صريح من Fing (الشركة + الموديل) يُعرض كما هو إذا كان نصًا نظيفًا قصيرًا
  const [first] = hints;
  if (make && typeof first === 'string' && /^[\p{L}\p{N} +.-]{2,32}$/u.test(first) && /^[\p{L}\p{N} &.-]{2,24}$/u.test(make)) {
    const label = first.toLowerCase().startsWith(make.toLowerCase()) ? first : `${make} ${first}`;
    return title(label).slice(0, 40);
  }
  return null;
}

module.exports.modelName = modelName;

// الشركة المصنّعة من اسم الموديل.
const MAKERS = [
  [/^(?:iphone|ipad|macbook|imac|mac|apple|homepod)/i, 'Apple'], [/^galaxy/i, 'Samsung'], [/^pixel|^chromecast/i, 'Google'],
  [/^(?:redmi|poco|xiaomi)/i, 'Xiaomi'], [/^honor/i, 'HONOR'], [/^huawei/i, 'HUAWEI'], [/^oppo/i, 'OPPO'], [/^vivo/i, 'vivo'],
  [/^realme/i, 'realme'], [/^oneplus/i, 'OnePlus'], [/^playstation/i, 'Sony'], [/^xbox/i, 'Microsoft'], [/^nintendo/i, 'Nintendo'],
];
function makerOf(model) {
  const text = String(model || '').trim();
  return MAKERS.find(([pattern]) => pattern.test(text))?.[1] || null;
}
module.exports.makerOf = makerOf;

// مجموعة الآيفون من مقاس الشاشة (تقريبي): آبل لا تعطي المتصفح رقم الموديل.
const IPHONE_SCREENS = new Map([
  ['375x667@2', 'iPhone SE / 6 / 7 / 8'], ['414x736@3', 'iPhone 6 Plus / 7 Plus / 8 Plus'],
  ['375x812@3', 'iPhone X / XS / 11 Pro / 12 mini / 13 mini'], ['414x896@2', 'iPhone XR / 11'], ['414x896@3', 'iPhone XS Max / 11 Pro Max'],
  ['390x844@3', 'iPhone 12 / 12 Pro / 13 / 13 Pro / 14 / 16e'], ['428x926@3', 'iPhone 12 Pro Max / 13 Pro Max / 14 Plus'],
  ['393x852@3', 'iPhone 14 Pro / 15 / 15 Pro / 16'], ['430x932@3', 'iPhone 14 Pro Max / 15 Plus / 15 Pro Max / 16 Plus'],
  ['402x874@3', 'iPhone 16 Pro / 17 / 17 Pro'], ['440x956@3', 'iPhone 16 Pro Max / 17 Pro Max'], ['420x912@3', 'iPhone Air'],
]);
function iphoneFamily(width, height, ratio) {
  const short = Math.round(Math.min(Number(width), Number(height)));
  const long = Math.round(Math.max(Number(width), Number(height)));
  const scale = Math.round(Number(ratio));
  return IPHONE_SCREENS.get(`${short}x${long}@${scale}`) || null;
}
module.exports.iphoneFamily = iphoneFamily;
