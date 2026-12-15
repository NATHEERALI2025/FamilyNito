'use strict';

// Fingerbank (api.fingerbank.org): a second, cloud identifier used only for
// connected devices that FamilyNito and Fing could not identify. It receives
// the device MAC address and hostname; the free tier allows 300 requests/hour.

const { request } = require('node:https');
const { detectedType, modelName } = require('./device-identification.cjs');

const ENDPOINT = 'https://api.fingerbank.org/api/v2/combinations/interrogate';
const TIMEOUT_MS = 8000;
const MAX_BYTES = 256 * 1024;
const MAX_PER_SCAN = 25;
// Fingerbank's own wording, tried only when FamilyNito's shared rules found nothing.
const FALLBACK = [
  [/\bipad\b/u, 'آيباد'],
  [/smartphones\/pdas/u, 'جوال'],
  [/tablet/u, 'لوحي'],
  [/\b(?:iphone|ios|android|smartphone|phone)s?\b|smartphones\/pdas/u, 'جوال'],
  [/smart ?tv|television|\btv\b|roku|fire ?tv/u, 'تلفزيون'],
  [/playstation/u, 'بلايستيشن'],
  [/xbox|nintendo|game console|gaming/u, 'ألعاب'],
  [/macbook|laptop|notebook|chromebook/u, 'لابتوب'],
  [/windows|mac ?os|imac|desktop|workstation/u, 'كمبيوتر'],
  [/printer/u, 'طابعة'],
  [/camera/u, 'كاميرا'],
];

function validFingerbankKey(value) {
  return typeof value === 'string' && /^[A-Za-z0-9]{20,80}$/u.test(value);
}

function bareMac(mac) {
  return typeof mac === 'string' ? mac.toLowerCase().replace(/[^0-9a-f]/gu, '') : '';
}

// Fingerbank names look like "Apple iPhone", "Samsung Android", "Sony PlayStation 4";
// its parents look like "Smartphones/PDAs/Tablets". Reuse FamilyNito's own rules.
function identify(payload) {
  const device = payload?.device || {};
  const names = [payload?.device_name, device.name].filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.slice(0, 160));
  const parents = Array.isArray(device.parents) ? device.parents.map((parent) => parent?.name)
    .filter((value) => typeof value === 'string').slice(0, 8) : [];
  if (!names.length) return null;
  const { type } = detectedType({ name: names[0], modelHints: names, typeHints: parents, osHints: names });
  const model = modelName(names) || null;
  if (type) return { type, model };
  const text = [...names, ...parents].join(' ').toLowerCase();
  const fallback = FALLBACK.find(([pattern]) => pattern.test(text));
  return fallback ? { type: fallback[1], model } : null;
}

function interrogate(apiKey, peer, requestFactory) {
  const body = Buffer.from(JSON.stringify({
    mac: bareMac(peer.mac),
    ...(typeof peer.hostname === 'string' && peer.hostname ? { hostname: peer.hostname.slice(0, 64) } : {}),
  }));
  const url = new URL(ENDPOINT);
  url.searchParams.set('key', apiKey);
  return new Promise((resolve) => {
    let req;
    let done = false;
    const deadline = setTimeout(() => finish({ status: 'unavailable' }), TIMEOUT_MS);
    function finish(value) {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      req?.destroy();
      resolve(value);
    }
    try {
      req = requestFactory(url, {
        method: 'GET', agent: false, maxHeaderSize: 8192,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Length': body.length, Connection: 'close' },
      }, (res) => {
        res.on('error', () => finish({ status: 'unavailable' }));
        if (res.statusCode === 401 || res.statusCode === 403) return finish({ status: 'rejected' });
        if (res.statusCode === 404) return finish({ status: 'ready', match: null });
        if (res.statusCode === 429) return finish({ status: 'limited' });
        if (res.statusCode !== 200) return finish({ status: 'unavailable' });
        let size = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BYTES) return finish({ status: 'unavailable' });
          chunks.push(chunk);
        });
        res.once('end', () => {
          try {
            finish({ status: 'ready', match: identify(JSON.parse(Buffer.concat(chunks, size).toString('utf8'))) });
          } catch { finish({ status: 'unavailable' }); }
        });
      });
      req.on('error', () => finish({ status: 'unavailable' }));
      req.end(body);
    } catch { finish({ status: 'unavailable' }); }
  });
}

async function readFingerbankTypes(apiKey, peers, { requestFactory = request } = {}) {
  if (!validFingerbankKey(apiKey)) return { status: 'rejected', devices: [] };
  if (!Array.isArray(peers)) return { status: 'unavailable', devices: [] };
  const devices = [];
  let status = 'ready';
  for (const peer of peers.slice(0, MAX_PER_SCAN)) {
    const answer = await interrogate(apiKey, peer, requestFactory);
    if (answer.status === 'rejected' || answer.status === 'limited') { status = answer.status; break; }
    if (answer.status !== 'ready') { status = 'unavailable'; continue; }
    if (answer.match) devices.push({ mac: peer.mac, address: peer.address, ...answer.match });
  }
  return { status, devices };
}

module.exports = { readFingerbankTypes, validFingerbankKey, identify, MAX_PER_SCAN };
