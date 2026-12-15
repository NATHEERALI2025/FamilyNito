'use strict';

const { request } = require('node:http');
const { isIPv4 } = require('node:net');
const { detectedType, modelName } = require('./device-identification.cjs');
const { normalizeMac } = require('./gateway.cjs');

const FING_DEVICES = 'http://127.0.0.1:49090/1/devices';
const TIMEOUT_MS = 8000;
const MAX_BYTES = 1024 * 1024;
const MAX_DEVICES = 4096;
const CATEGORIES = new Map([
  ['MOBILE', 'جوال'], ['TABLET', 'لوحي'], ['COMPUTER', 'كمبيوتر'], ['LAPTOP', 'لابتوب'], ['DESKTOP', 'كمبيوتر'],
  ['TELEVISION', 'تلفزيون'], ['GAME_CONSOLE', 'ألعاب'], ['STREAMING_DONGLE', 'جهاز بث'], ['PRINTER', 'طابعة'],
  ['IP_CAMERA', 'كاميرا'], ['SMART_WATCH', 'ساعة ذكية'], ['ROUTER', 'راوتر'],
]);

function validFingKey(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 64 && !/[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value);
}

function classify({ type, model, make }) {
  const tag = typeof type === 'string' ? type.trim().toUpperCase() : '';
  const category = CATEGORIES.get(tag);
  const modelHints = typeof model === 'string' && model.length <= 120 ? [model] : [];
  if (modelHints.length && typeof make === 'string' && make.length <= 64) modelHints.push(`${make} ${model}`);
  const identified = detectedType({ modelHints }).type;
  if (!category) return !tag || tag === 'GENERIC' || tag === 'UNKNOWN' ? identified : undefined;
  if (!identified || identified === category) return category;
  if ((category === 'لوحي' && identified === 'آيباد') || (category === 'ألعاب' && identified === 'بلايستيشن')) return identified;
  return undefined;
}

function recordUnique(map, key, value) {
  map.set(key, map.has(key) ? null : value);
}

function matchDevices(rows, peers) {
  const peerAddresses = new Map();
  const peerMacs = new Map();
  for (const peer of peers) {
    const mac = normalizeMac(peer?.mac);
    if (!mac || !isIPv4(peer.address)) continue;
    recordUnique(peerAddresses, peer.address, mac);
    recordUnique(peerMacs, mac, peer.address);
  }

  const fingAddresses = new Map();
  const fingMacs = new Map();
  for (const row of rows) {
    if (row?.state !== 'UP') continue;
    const mac = normalizeMac(row.mac);
    if (mac && peerMacs.has(mac)) recordUnique(fingMacs, mac, row);
    if (!Array.isArray(row.ip)) continue;
    for (const address of new Set(row.ip)) {
      if (peerAddresses.has(address)) recordUnique(fingAddresses, address, row);
    }
  }

  const devices = [];
  for (const [address, mac] of peerAddresses) {
    const row = fingMacs.get(mac);
    if (!row || fingAddresses.get(address) !== row || peerMacs.get(mac) !== address) continue;
    const type = classify(row);
    const model = typeof row.model === 'string' ? modelName([row.model], { make: typeof row.make === 'string' ? row.make : undefined }) : null;
    if (type) devices.push({ mac, address, type, ...(model ? { model } : {}) });
  }
  return devices;
}

function readFingTypes(apiKey, peers, { requestFactory = request } = {}) {
  if (!validFingKey(apiKey)) return Promise.resolve({ status: 'rejected', devices: [] });
  if (!Array.isArray(peers) || peers.length > MAX_DEVICES) return Promise.resolve({ status: 'unavailable', devices: [] });

  const url = new URL(FING_DEVICES);
  url.searchParams.set('auth', apiKey);
  return new Promise((resolve) => {
    let req;
    let done = false;
    const deadline = setTimeout(() => finish('unavailable', [], 'timeout'), TIMEOUT_MS);
    function finish(status, devices = [], reason, detail) {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      req?.destroy();
      const code = typeof detail === 'string' ? detail.toLowerCase().replace(/[^a-z0-9]/gu, '').slice(0, 24) : '';
      resolve(reason ? { status, devices, reason, ...(code ? { detail: code } : {}) } : { status, devices });
    }
    try {
      req = requestFactory(url, {
        method: 'GET', agent: false, maxHeaderSize: 8192, insecureHTTPParser: true,
        headers: { Accept: 'application/json', Connection: 'close' },
      }, (res) => {
        res.on('error', (error) => finish('unavailable', [], 'connection', error?.code));
        if (done) return res.destroy();
        if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(res.socket?.remoteAddress)) return finish('unavailable', [], 'address');
        if (res.statusCode === 401 || res.statusCode === 403) return finish('rejected');
        const mime = res.headers['content-type'];
        const length = res.headers['content-length'];
        const encoding = res.headers['content-encoding'];
        if (res.statusCode !== 200) return finish('unavailable', [], `http${res.statusCode}`);
        if ((typeof mime === 'string' && !/^(?:application\/json|text\/(?:plain|json))(?:\s*;|$)/iu.test(mime))
          || (encoding && !/^identity$/iu.test(encoding)) || (length && (!/^\d{1,8}$/u.test(length) || Number(length) > MAX_BYTES))) {
          return finish('unavailable', [], 'format');
        }

        let size = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          if (done) return;
          size += chunk.length;
          if (size > MAX_BYTES) return finish('unavailable', [], 'size');
          chunks.push(chunk);
        });
        res.once('aborted', () => finish('unavailable', [], 'connection', 'aborted'));
        res.once('end', () => {
          if (done) return;
          try {
            const { devices } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
            if (Array.isArray(devices) && devices.length <= MAX_DEVICES) return finish('ready', matchDevices(devices, peers));
          } catch { /* Treat invalid payloads as unavailable. */ }
          finish('unavailable', [], 'format');
        });
      });
      req.on('error', (error) => finish('unavailable', [], 'connection', error?.code));
      req.end();
    } catch { finish('unavailable'); }
  });
}

module.exports = { readFingTypes, validFingKey };
