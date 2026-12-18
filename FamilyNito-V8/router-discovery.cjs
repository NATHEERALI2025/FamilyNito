'use strict';

const { execFile } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');
const { isIPv4 } = require('node:net');
const { networkInterfaces } = require('node:os');
const path = require('node:path');
const { identifyRouter } = require('./router-catalog.cjs');
const { recognizeBrand } = require('./router-knowledge.cjs');

const PROBE_TIMEOUT = 950;
const MAX_PAGE_BYTES = 32 * 1024;
const AUTH_SUPPORTED_MODELS = new Set(['B315s-936', 'H138-380', 'B535-932a', 'HUAWEI-LTE', 'WS7100 V2']);
const MODEL_FIELDS = ['modelnumber', 'modelname', 'device_model', 'devicemodel', 'model', 'devicename', 'productclass', 'friendlyname'];
function parseDefaultRoutes(output) {
  // The active IPv4 rows have a source IP column. Persistent routes do not.
  return output.split(/\r?\n/).flatMap(line => {
    const row = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s*$/.exec(line);
    if (!row || !isIPv4(row[1]) || !isIPv4(row[2])) return [];
    return [{ address: row[1], localAddress: row[2], metric: Number(row[3]) }];
  }).sort((first, second) => first.metric - second.metric);
}

function defaultRoutes() {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const route = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'route.exe');
  return new Promise((resolve) => {
    execFile(route, ['PRINT', '-4', '0.0.0.0'], {
      windowsHide: true, timeout: 3000, maxBuffer: 16 * 1024,
    }, (error, stdout) => resolve(error ? [] : parseDefaultRoutes(stdout)));
  });
}

// يقرأ عنوان MAC للبوابة من جدول ARP في ويندوز (بعد فحص الصفحة يكون العنوان موجودًا في الجدول).
function gatewayMac(address) {
  if (process.platform !== 'win32' || !isIPv4(address)) return Promise.resolve('');
  const arp = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ARP.EXE');
  return new Promise((resolve) => {
    execFile(arp, ['-a', address], { windowsHide: true, timeout: 3000, maxBuffer: 16 * 1024 }, (error, stdout) => {
      if (error) return resolve('');
      const row = String(stdout).split(/\r?\n/).map((line) => line.trim().split(/\s+/))
        .find((parts) => parts[0] === address && /^[0-9a-f]{2}(?:-[0-9a-f]{2}){5}$/i.test(parts[1] || ''));
      resolve(row ? row[1] : '');
    });
  });
}

function privateAddress(address) {
  if (!isIPv4(address)) return false;
  const [first, second] = address.split('.').map(Number);
  return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}

function ipv4Number(address) {
  return address.split('.').reduce((value, octet) => value * 256 + Number(octet), 0);
}

function localInterface(address, entries, alias) {
  if (!privateAddress(address) || entries.some((entry) => entry.address === address)) return null;
  const remote = ipv4Number(address);
  for (const entry of entries) {
    if (entry.internal || !privateAddress(entry.address) || !isIPv4(entry.netmask)
      || (alias && entry.name.toLowerCase() !== alias.toLowerCase())) continue;
    const mask = ipv4Number(entry.netmask);
    const hostMask = ~mask >>> 0;
    if (!mask || (hostMask & (hostMask + 1)) !== 0) continue;
    const network = ipv4Number(entry.address) & mask;
    if (((remote & mask) >>> 0) === (network >>> 0) && remote > (network >>> 0)
      && remote < ((network | hostMask) >>> 0)) return entry.address;
  }
  return null;
}

function interfaceEntries(interfaces) {
  return Object.entries(interfaces() || {})
    .flatMap(([name, entries]) => (entries || []).map((entry) => ({ ...entry, name })));
}

function validateRouterAuthTarget(input, deps = {}) {
  const { address, model } = input || {};
  const target = typeof address === 'string' ? address.trim() : '';
  if (!privateAddress(target) || typeof model !== 'string' || model.length > 80) return null;
  const identity = identifyRouter(model);
  // 'family' تُقبل لموصّل عائلة هواوي LTE وحده: يتحقق الموصّل من الموديل الفعلي عند الدخول.
  const familyConnector = identity.confidence === 'family' && identity.model === 'HUAWEI-LTE';
  if ((identity.confidence !== 'exact' && !familyConnector) || identity.status !== 'connector' || !AUTH_SUPPORTED_MODELS.has(identity.model)) return null;
  const localAddress = localInterface(target, interfaceEntries(deps.interfaces || networkInterfaces));
  return localAddress ? { address: target, model: identity.model, localAddress } : null;
}

function probePage(url, { localAddress }) {
  return new Promise((resolve) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, {
      method: 'GET', localAddress, agent: false, maxHeaderSize: 8192,
      headers: { Accept: 'text/html, application/xhtml+xml, application/xml, application/json, text/plain', Connection: 'close' },
    });
    let finished = false;
    let received = false;
    const timer = setTimeout(() => finish(''), PROBE_TIMEOUT);
    function finish(text) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      request.destroy();
      resolve({ received, text });
    }
    request.on('response', (response) => {
      received = true;
      const contentType = response.headers['content-type'] || 'text/html';
      if (response.statusCode < 200 || response.statusCode >= 300
        || !/^(text\/(html|plain|xml)|application\/(xhtml\+xml|xml|json))(?:;|$)/i.test(contentType)) return finish('');
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        const bytes = chunk.subarray(0, MAX_PAGE_BYTES - size);
        chunks.push(bytes);
        size += bytes.length;
        if (size >= MAX_PAGE_BYTES) finish(Buffer.concat(chunks, size).toString('utf8'));
      });
      response.on('end', () => finish(Buffer.concat(chunks, size).toString('utf8')));
      response.on('error', () => finish(''));
    });
    request.on('error', () => finish(''));
    request.end();
  });
}

function modelLabel(value) {
  return typeof value === 'string' && value.length <= 120
    ? value.replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').trim() : '';
}

function observedPage(text) {
  const title = /<title\b[^>]*>([^<]{1,120})<\/title\s*>/i.exec(text)?.[1];
  const identity = identifyRouter(modelLabel(title));
  return identity.id === 'unknown' ? null : identity;
}

function reportedModel(text) {
  const payload = text.trim();
  const fields = new Map();
  const xml = /^(?:<\?xml[^?]*\?>\s*)?<response(?:\s[^>]*)?>([\s\S]*?)<\/response\s*>$/i.exec(payload);
  if (xml) {
    const body = xml[1].replace(/<!--[\s\S]*?-->/g, '');
    for (const key of MODEL_FIELDS) {
      const field = new RegExp(`<${key}>\\s*([^<]{1,120})\\s*</${key}>`, 'i').exec(body);
      if (field) fields.set(key, field[1]);
    }
  } else if (payload.startsWith('{')) {
    try {
      const json = JSON.parse(payload);
      const response = json.response ?? json;
      if (response && typeof response === 'object' && !Array.isArray(response)) {
        for (const [key, value] of Object.entries(response)) fields.set(key.toLowerCase(), value);
      }
    } catch { return null; }
  }
  for (const key of MODEL_FIELDS) {
    const label = modelLabel(fields.get(key));
    if (!label) continue;
    const identity = identifyRouter(label);
    if (identity.id === 'huawei-lte-family') return { ...identity, name: /huawei/i.test(label) ? label : `Huawei ${label}` };
    if (identity.id !== 'unknown') return identity;
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]{2,79}$/.test(label)
      || (key === 'devicename' && !label.split(/\s+/).some((part) => /[a-z]/i.test(part) && /\d/.test(part)))) continue;
    return { ...identity, name: label, model: label, confidence: 'reported-model',
      details: 'أبلغ الراوتر عن هذا الاسم. لا يوجد موصل تحكم مؤكد لهذا الموديل في الدليل.' };
  }
  return null;
}

function manualIdentity(model) {
  const name = typeof model === 'string' ? model.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80) : '';
  if (!name) return null;
  const identity = identifyRouter(name);
  return { ...identity, model: identity.model || name };
}

async function inspectRouter({ address, model } = {}, deps = {}) {
  const manual = manualIdentity(model);
  const result = {
    address: null, reachable: false, detection: manual ? 'manual' : 'none',
    identity: manual || identifyRouter(''), reason: 'no-gateway', managementUrl: null,
  };
  const configured = typeof address === 'string' ? address.trim() : address;
  const interfaces = interfaceEntries(deps.interfaces || networkInterfaces);

  let localAddress;
  if (configured !== undefined && configured !== null && configured !== '') {
    localAddress = localInterface(configured, interfaces);
    if (!localAddress) return { ...result, reason: 'invalid-address' };
    result.address = configured;
  } else {
    const routes = await (deps.defaultRoutes || defaultRoutes)();
    for (const route of routes) {
      if (interfaces.some((item) => item.address === route.address)) continue;
      const candidates = route.localAddress ? interfaces.filter((item) => item.address === route.localAddress) : interfaces;
      localAddress = localInterface(route.address, candidates, route.interface);
      if (localAddress) {
        result.address = route.address;
        break;
      }
    }
    if (!result.address) return result;
  }

  const probe = deps.probe || probePage;
  let observed;
  let pageText = '';
  result.managementUrl = `http://${result.address}/`;
  for (const protocol of ['http:', 'https:']) {
    const url = new URL(`${protocol}//${result.address}/`);
    const page = await probe(url, { localAddress });
    if (!page?.received) continue;
    result.reachable = true;
    result.managementUrl = url.href;
    if (!pageText) pageText = page.text || '';
    const info = await probe(new URL('/api/device/basic_information', url), { localAddress });
    let identity = reportedModel(info?.received ? info.text || '' : '')
      || reportedModel(page.text || '') || observedPage(page.text || '');
    // راوترات هواوي بنظام HarmonyOS (مثل AX3) تكشف بعض معلوماتها من مسار آخر.
    if (!identity && /<meta name="csrf_param"/i.test(page.text || '')) {
      const device = await probe(new URL('/api/system/deviceinfo', url), { localAddress });
      identity = reportedModel(device?.received ? device.text || '' : '');
    }
    if (identity?.confidence === 'exact' || identity?.confidence === 'reported-model') {
      observed = identity;
      break;
    }
    if (!observed) observed = identity;
  }
  if (result.reachable) {
    const mac = await (deps.gatewayMac || gatewayMac)(result.address).catch(() => '');
    const known = recognizeBrand({ pageText, mac });
    result.brand = known.brand;
    result.vendor = known.vendor;
    result.evidence = known.evidence;
  }
  const modelReported = observed?.confidence === 'exact' || observed?.confidence === 'reported-model';
  if (modelReported || (observed && !manual)) {
    const matchesFamily = manual?.id === 'huawei-ax3-family' && observed.id === 'huawei-ws7100-v2';
    const sameModel = manual && (manual.id !== 'unknown' && manual.id === observed.id
      || manual.model?.toLowerCase() === observed.model?.toLowerCase());
    const conflict = manual && modelReported && !sameModel && !matchesFamily;
    result.detection = conflict ? 'conflict' : 'reported';
    result.identity = observed;
    result.reason = conflict ? 'conflict' : 'reported';
  } else {
    result.reason = result.reachable ? 'unidentified' : 'unreachable';
  }
  return result;
}

module.exports = { inspectRouter, parseDefaultRoutes, validateRouterAuthTarget };
