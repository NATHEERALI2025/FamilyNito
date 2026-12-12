'use strict';

const { createSocket } = require('node:dgram');
const { request } = require('node:http');
const { networkInterfaces } = require('node:os');
const { detectedType, onLinkCandidates, modelName } = require('./device-identification.cjs');

const MULTICAST = '239.255.255.250';
const SSDP_PORT = 1900;
const TARGET = 'upnp:rootdevice';
const QUERY = Buffer.from([
  'M-SEARCH * HTTP/1.1', `HOST: ${MULTICAST}:${SSDP_PORT}`, 'MAN: "ssdp:discover"', 'MX: 1', `ST: ${TARGET}`, '', '',
].join('\r\n'), 'ascii');
const DISCOVERY_MS = 1200;
const HTTP_MS = 900;
const MAX_REPLIES = 64;
const MAX_LOCATIONS = 6;
const MAX_REPLY_BYTES = 4096;
const MAX_XML_BYTES = 32 * 1024;
const DESCRIPTOR_PATH = /^\/(?:[a-z0-9_-]{1,32}\/){0,3}(?:desc(?:ription)?|root(?:desc(?:ription)?|device)?|device(?:[-_]?desc(?:ription)?)?|upnp(?:[-_]?desc(?:ription)?)?|dmr|dms)\.xml$/iu;
const XML_FIELDS = new Set(['deviceType', 'modelName', 'modelNumber', 'manufacturer']);
const UPNP_XML_NAMESPACE = /^urn:schemas-upnp-org:device-1-[01]$/u;

function descriptorLocation(packet, address) {
  if (!Buffer.isBuffer(packet) || packet.length > MAX_REPLY_BYTES) return null;
  const text = packet.toString('latin1');
  if (/[^\x20-\x7e\r\n]/u.test(text) || !text.endsWith('\r\n\r\n')) return null;
  const [status, ...lines] = text.slice(0, -4).split('\r\n');
  if (!/^HTTP\/1\.1 200(?: [\x20-\x7e]*)?$/u.test(status) || lines.length > 32) return null;
  const headers = new Map();
  for (const line of lines) {
    const entry = /^([a-z0-9-]+): *(.*)$/iu.exec(line);
    if (!entry) return null;
    const key = entry[1].toLowerCase();
    if (headers.has(key)) return null;
    headers.set(key, entry[2].trim());
  }
  if (headers.get('st')?.toLowerCase() !== TARGET) return null;
  const location = /^http:\/\/([0-9.]+)(?::([1-9][0-9]{0,4}))?(\/[^?#]*)$/u.exec(headers.get('location') || '');
  if (!location || location[1] !== address || Number(location[2] || 80) > 65535 || !DESCRIPTOR_PATH.test(location[3])) return null;
  return new URL(location[0]);
}

function discoverLocations(local, candidates, socketFactory) {
  let socket;
  try { socket = socketFactory('udp4'); } catch { return Promise.resolve([]); }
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
      if (finished || !mac || peer.port !== SSDP_PORT) return;
      if (++replies > MAX_REPLIES) return finish();
      const url = descriptorLocation(packet, peer.address);
      if (!url) return;
      if (found.has(peer.address)) {
        if (found.get(peer.address)?.url.href !== url.href) found.set(peer.address, null);
      } else if (found.size < MAX_LOCATIONS) found.set(peer.address, { mac, address: peer.address, url });
    });
    try {
      socket.bind(0, local, () => {
        if (finished) return;
        try {
          socket.setMulticastInterface(local);
          socket.setMulticastTTL(1);
          socket.send(QUERY, SSDP_PORT, MULTICAST, (error) => { if (error) finish(); });
        } catch { finish(); }
      });
    } catch { finish(); }
  });
}

function readDescriptor(target, localAddress, requestFactory) {
  return new Promise((resolve) => {
    let req;
    let done = false;
    const deadline = setTimeout(() => finish(null), HTTP_MS);
    function finish(body) {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      req?.destroy();
      resolve(body);
    }
    try {
      req = requestFactory(target.url, {
        localAddress, method: 'GET', agent: false, maxHeaderSize: 8192,
        headers: { Accept: 'application/xml, text/xml', Connection: 'close' },
      }, (res) => {
        res.on('error', () => finish(null));
        const contentType = res.headers['content-type'];
        const length = res.headers['content-length'];
        const encoding = res.headers['content-encoding'];
        if (done || res.statusCode !== 200 || res.socket?.remoteAddress !== target.address
          || typeof contentType !== 'string' || !/^(?:application|text)\/xml(?:\s*;|$)/iu.test(contentType)
          || (encoding && (typeof encoding !== 'string' || encoding.toLowerCase() !== 'identity'))
          || (length && (!/^\d{1,8}$/u.test(length) || Number(length) > MAX_XML_BYTES))) {
          res.destroy();
          return finish(null);
        }
        let count = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          if (done) return;
          count += chunk.length;
          if (count > MAX_XML_BYTES) return finish(null);
          chunks.push(chunk);
        });
        res.once('aborted', () => finish(null));
        res.once('end', () => { if (!done) finish(Buffer.concat(chunks, count)); });
      });
      req.on('error', () => finish(null));
      req.end();
    } catch { finish(null); }
  });
}

function decodeField(text) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  if (/&(?!amp;|lt;|gt;|quot;|apos;)/u.test(text)) return null;
  return text.replace(/&(amp|lt|gt|quot|apos);/gu, (_match, entity) => entities[entity]).trim();
}

function descriptorFields(packet) {
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(packet);
  const tokens = /<!--[\s\S]*?-->|<\?xml\s+[^<>?]*\?>|<\/?[^<>]+>|[^<]+/gy;
  const tags = [];
  const result = {};
  let prefix;
  let namespace;
  let seenDevice = false;
  let position = 0;
  let field = null;
  while (position < xml.length) {
    const token = tokens.exec(xml)?.[0];
    if (!token) return null;
    const previous = position;
    position = tokens.lastIndex;
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('<?xml')) {
      if (previous !== 0 || !/^<\?xml\s+version\s*=\s*(['"])1\.0\1(?:\s+encoding\s*=\s*(['"])utf-8\2)?(?:\s+standalone\s*=\s*(['"])(?:yes|no)\3)?\s*\?>$/iu.test(token)) return null;
      continue;
    }
    if (!token.startsWith('<')) {
      if (!tags.length && token.trim()) return null;
      if (field) field.text += token;
      continue;
    }
    const closing = /^<\/([a-z0-9_.:-]+)\s*>$/iu.exec(token);
    if (closing) {
      if (tags.pop() !== closing[1]) return null;
      if (field) {
        const value = decodeField(field.text);
        if (value === null || value.length > 120) return null;
        result[field.key] = value;
        field = null;
      }
      continue;
    }
    if (field || tags.length >= 32) return null;
    const opening = /^<([A-Za-z_][a-z0-9_.:-]*)((?:\s+[A-Za-z_][a-z0-9_.:-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>$/iu.exec(token);
    if (!opening) return null;
    const [, tag, attrs, selfClosing] = opening;
    const namespaces = [...attrs.matchAll(/\s+(xmlns(?::[a-z0-9_.-]+)?)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)]
      .map(([, name, double, single]) => [name, double ?? single]);
    const declared = new Map(namespaces);
    if (declared.size !== namespaces.length) return null;
    if (!tags.length) {
      const root = /^(?:([a-zA-Z_][a-zA-Z0-9_.-]*):)?root$/u.exec(tag);
      if (!root || prefix !== undefined || selfClosing) return null;
      prefix = root[1] ? `${root[1]}:` : '';
      namespace = root[1] ? `xmlns:${root[1]}` : 'xmlns';
      if (!UPNP_XML_NAMESPACE.test(declared.get(namespace))) return null;
    } else if (declared.has(namespace) && !UPNP_XML_NAMESPACE.test(declared.get(namespace))) return null;
    if (tags.length === 1 && tag === `${prefix}device`) {
      if (seenDevice || selfClosing) return null;
      seenDevice = true;
    }
    if (tags.length === 2 && tags[1] === `${prefix}device` && tag.startsWith(prefix)) {
      const key = tag.slice(prefix.length);
      if (XML_FIELDS.has(key)) {
        if (Object.hasOwn(result, key)) return null;
        if (selfClosing) result[key] = '';
        else field = { key, text: '' };
      }
    }
    if (!selfClosing) tags.push(tag);
  }
  return !tags.length && seenDevice ? result : null;
}

function classify(packet) {
  if (!packet?.length) return null;
  try {
    const fields = descriptorFields(packet);
    if (!fields || !/^urn:[a-z\d.-]+:device:[a-z\d_-]+:\d{1,4}$/iu.test(fields.deviceType || '')) return null;
    const types = new Set([fields.modelName, fields.modelNumber]
      .map((model) => detectedType({ modelHints: [model] }).type).filter(Boolean));
    if (types.size !== 1) return null;
    const type = types.values().next().value;
    const printer = /^urn:schemas-upnp-org:device:printer(?:basic|enhanced)?:/iu.test(fields.deviceType);
    const media = /^urn:schemas-upnp-org:device:media(?:renderer|server):/iu.test(fields.deviceType);
    if ((printer && type !== 'طابعة') || (media && type === 'طابعة')) return null;
    const model = modelName([fields.modelName, fields.modelNumber].filter(Boolean), { make: fields.manufacturer || undefined });
    return model ? { type, model } : { type };
  } catch { return null; }
}

async function detectUpnpTypes(localAddress, activeDevices, {
  interfaces = networkInterfaces,
  socketFactory = createSocket,
  requestFactory = request,
} = {}) {
  const candidates = onLinkCandidates(localAddress, activeDevices, interfaces);
  if (!candidates.size) return [];
  const locations = await discoverLocations(localAddress, candidates, socketFactory);
  const typed = await Promise.all(locations.map(async (target) => {
    const found = classify(await readDescriptor(target, localAddress, requestFactory));
    return found ? { mac: target.mac, address: target.address, ...found } : null;
  }));
  return typed.filter(Boolean);
}

module.exports = { detectUpnpTypes };
