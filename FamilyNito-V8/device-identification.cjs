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
