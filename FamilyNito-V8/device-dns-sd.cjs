'use strict';

const { randomInt } = require('node:crypto');
const { createSocket } = require('node:dgram');
const { networkInterfaces } = require('node:os');
const { detectedType, onLinkCandidates, modelName } = require('./device-identification.cjs');

const MULTICAST = '224.0.0.251';
const MDNS_PORT = 5353;
const DISCOVERY_MS = 650;
const MAX_PACKET = 8192;
const MAX_RECORDS = 128;
const MAX_REPLIES = 128;
const PTR = 12, SRV = 33, TXT = 16, A = 1;
const SERVICES = ['_ipp._tcp.local', '_ipps._tcp.local', '_googlecast._tcp.local', '_airplay._tcp.local']
  .map((name) => name.split('.'));
// rpmd: رقم موديل آبل الداخلي الذي يعلنه الآيفون لخدمات المشاركة (مثل iPhone14,5).
const MODEL_FIELDS = new Set(['md', 'model', 'product', 'ty', 'rpmd', 'devicemodel']);
const LABEL_FIELDS = new Set(['fn', 'name']);

function queryPacket(id) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id);
  header.writeUInt16BE(SERVICES.length, 4);
  const questions = SERVICES.map((labels) => Buffer.concat([
    ...labels.map((label) => Buffer.from(String.fromCharCode(label.length) + label, 'ascii')),
    Buffer.from([0, 0, PTR, 0, 1]),
  ]));
  return Buffer.concat([header, ...questions]);
}

function invalid() { throw new Error('Invalid DNS-SD response'); }

function readName(packet, offset, end = packet.length) {
  let next;
  let expandedLength = 1;
  const labels = [];
  for (let steps = 0; steps < 64; steps++) {
    if (offset >= end) invalid();
    const length = packet[offset];
    if (length === 0) return { labels, next: next ?? offset + 1 };
    if ((length & 0xc0) === 0xc0) {
      if (offset + 2 > end) invalid();
      const pointer = ((length & 0x3f) << 8) + packet[offset + 1];
      if (pointer < 12 || pointer >= offset) invalid();
      next ??= offset + 2;
      offset = pointer;
      end = packet.length;
      continue;
    }
    expandedLength += length + 1;
    if (length > 63 || expandedLength > 255 || offset + length + 1 > end) invalid();
    const label = packet.toString('latin1', offset + 1, offset + length + 1);
    if (/[\u0000-\u001f\u007f]/u.test(label)) invalid();
    labels.push(label);
    offset += length + 1;
  }
  return invalid();
}

function labelKey(labels) { return labels.join('\u0000').replace(/[A-Z]/g, (letter) => letter.toLowerCase()); }

const SERVICE_KEYS = new Set(SERVICES.map(labelKey));

function readText(packet, start, end) {
  const values = [];
  for (let offset = start; offset < end;) {
    const length = packet[offset++];
    if (offset + length > end) invalid();
    const field = packet.toString('utf8', offset, offset + length);
    offset += length;
    const match = /^([a-z_]+)=([^\u0000-\u001f\u007f\uFFFD]{1,100})$/iu.exec(field);
    if (match) values.push([match[1].toLowerCase(), match[2]]);
  }
  return values;
}

function readRecord(packet, position) {
  const name = readName(packet, position);
  const offset = name.next;
  if (offset + 10 > packet.length) invalid();
  const type = packet.readUInt16BE(offset);
  const cls = packet.readUInt16BE(offset + 2) & 0x7fff;
  const ttl = packet.readUInt32BE(offset + 4);
  const start = offset + 10;
  const end = start + packet.readUInt16BE(offset + 8);
  if (end > packet.length) invalid();
  const result = { next: end, record: null };
  if (cls !== 1 || ttl === 0) return result;
  const owner = labelKey(name.labels);
  if (type === PTR || type === SRV) {
    if (type === SRV && (end - start < 7 || packet.readUInt16BE(start + 4) === 0)) invalid();
    const target = readName(packet, start + (type === SRV ? 6 : 0), end);
    if (target.next !== end || !target.labels.length) invalid();
    result.record = { owner, type, value: labelKey(target.labels), labels: target.labels };
  } else if (type === A) {
    if (end - start !== 4) invalid();
    result.record = { owner, type, value: [...packet.subarray(start, end)].join('.') };
  } else if (type === TXT) {
    result.record = { owner, type, value: readText(packet, start, end) };
  }
  return result;
}

function parseResponse(packet, id) {
  if (!Buffer.isBuffer(packet) || packet.length < 12 || packet.length > MAX_PACKET || packet.readUInt16BE(0) !== id) return [];
  // Response only. A truncated, non-standard or error response is not complete evidence.
  if ((packet.readUInt16BE(2) & 0xfa0f) !== 0x8000) return [];
  const questions = packet.readUInt16BE(4);
  const sections = [packet.readUInt16BE(6), packet.readUInt16BE(8), packet.readUInt16BE(10)];
  if (questions > SERVICES.length || sections.reduce((sum, count) => sum + count, 0) > MAX_RECORDS) return [];
  let offset = 12;
  for (let index = 0; index < questions; index++) {
    const name = readName(packet, offset);
    offset = name.next;
    if (offset + 4 > packet.length || !SERVICE_KEYS.has(labelKey(name.labels))
      || packet.readUInt16BE(offset) !== PTR || (packet.readUInt16BE(offset + 2) & 0x7fff) !== 1) invalid();
    offset += 4;
  }
  const records = [];
  for (const [section, count] of sections.entries()) {
    for (let index = 0; index < count; index++) {
      const { next, record } = readRecord(packet, offset);
      if (record && section !== 1) records.push(record);
      offset = next;
    }
  }
  if (offset !== packet.length) invalid();
  return records;
}

function inferredTypes(pointer, texts) {
  const fields = texts.flatMap(({ value }) => value);
  const models = fields.filter(([key]) => MODEL_FIELDS.has(key)).map(([, value]) => value);
  if (models.length) return models.map((model) => detectedType({ modelHints: [model] }).type);
  const label = Buffer.from(pointer.labels[0], 'latin1').toString('utf8');
  const labels = [label, ...fields.filter(([key]) => LABEL_FIELDS.has(key)).map(([, value]) => value)];
  return labels.filter((name) => !name.includes('\uFFFD')).map((name) => detectedType({ name }).type);
}

function responseTypes(packet, id, address) {
  const records = parseResponse(packet, id);
  const types = new Set();
  const models = new Set();
  for (const pointer of records) {
    if (pointer.type !== PTR || !SERVICE_KEYS.has(pointer.owner)
      || labelKey(pointer.labels.slice(1)) !== pointer.owner) continue;
    const instance = records.filter(({ owner }) => owner === pointer.value);
    const services = instance.filter(({ type }) => type === SRV);
    const targets = new Set(services.map(({ value }) => value));
    if (targets.size !== 1 || services.some(({ labels }) => labels.length < 2 || labelKey(labels.slice(-1)) !== 'local')) continue;
    const target = targets.values().next().value;
    const addresses = new Set(records.filter(({ type, owner }) => type === A && owner === target).map(({ value }) => value));
    if (addresses.size !== 1 || !addresses.has(address)) continue;
    const texts = instance.filter(({ type }) => type === TXT);
    for (const type of inferredTypes(pointer, texts)) if (type) types.add(type);
    const model = modelName(texts.flatMap(({ value }) => value).filter(([key]) => MODEL_FIELDS.has(key)).map(([, value]) => value));
    if (model) models.add(model);
  }
  if (models.size === 1) types.model = models.values().next().value;
  return types;
}

async function detectAdvertisedTypes(localAddress, activeDevices, {
  interfaces = networkInterfaces,
  socketFactory = createSocket,
} = {}) {
  const candidates = onLinkCandidates(localAddress, activeDevices, interfaces);
  if (![...candidates.values()].some(Boolean)) return [];
  const id = randomInt(1, 65_536);
  const query = queryPacket(id);
  let socket;
  try { socket = socketFactory('udp4'); } catch { return []; }
  return new Promise((resolve) => {
    const found = new Map();
    let finished = false;
    let replies = 0;
    const deadline = setTimeout(finish, DISCOVERY_MS);

    function finish() {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      try { socket.close(); } catch { /* The socket may not have bound. */ }
      resolve([...found.values()].filter(Boolean));
    }

    socket.on('error', finish);
    socket.on('message', (packet, peer) => {
      const mac = candidates.get(peer.address);
      if (finished || !mac || peer.port !== MDNS_PORT) return;
      if (++replies > MAX_REPLIES) return finish();
      try {
        const types = responseTypes(packet, id, peer.address);
        if (!types.size) return;
        const type = types.values().next().value;
        if (types.size > 1 || (found.has(mac) && found.get(mac)?.type !== type)) found.set(mac, null);
        else if (!found.has(mac)) found.set(mac, { mac, address: peer.address, type, ...(types.model ? { model: types.model } : {}) });
      } catch { /* DNS packets from malformed or unrecognized devices are ignored. */ }
    });
    try {
      socket.bind(0, localAddress, () => {
        if (finished) return;
        try {
          socket.setMulticastInterface(localAddress);
          socket.setMulticastTTL(1);
          socket.send(query, MDNS_PORT, MULTICAST, (error) => { if (error) finish(); });
        } catch { finish(); }
      });
    } catch { finish(); }
  });
}

module.exports = { detectAdvertisedTypes };
