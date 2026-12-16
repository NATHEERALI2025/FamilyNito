'use strict';

const dgram = require('node:dgram');
const net = require('node:net');

const MAX_QUERY = 4096;
const MAX_UDP_RESPONSE = 1232;
const MAX_TCP_CLIENTS = 48;
const MAX_PENDING = 96;

function question(packet) {
  if (packet.length < 17 || packet.readUInt16BE(4) !== 1) return null;
  const labels = [];
  let offset = 12;
  while (offset < packet.length) {
    const length = packet[offset++];
    if (length === 0) {
      if (offset + 4 > packet.length) return null;
      return { domain: labels.join('.').toLowerCase(), end: offset + 4, type: packet.readUInt16BE(offset),
        class: packet.readUInt16BE(offset + 2) };
    }
    if (length > 63 || offset + length > packet.length || offset + length > 266) return null;
    const label = packet.toString('latin1', offset, offset + length);
    if (!/^[!-~]+$/.test(label) || label.includes('.')) return null;
    labels.push(label);
    offset += length;
  }
  return null;
}

function reply(query, parsed, code, truncated = false) {
  const packet = Buffer.from(query.subarray(0, parsed.end));
  const clientBits = query.readUInt16BE(2) & 0x0110;
  packet.writeUInt16BE(0x8080 | clientBits | (truncated ? 0x0200 : 0) | code, 2);
  packet.fill(0, 6, 12);
  return packet;
}

// جواب يوجّه الاسم إلى عنوان كمبيوتر FamilyNito (بوابة التعريف).
function redirectReply(query, parsed, ipv4) {
  const packet = reply(query, parsed, 0);
  if (parsed.type !== 1) return packet;
  packet.writeUInt16BE(1, 6);
  const answer = Buffer.alloc(16);
  answer.writeUInt16BE(0xc00c, 0);
  answer.writeUInt16BE(1, 2);
  answer.writeUInt16BE(1, 4);
  answer.writeUInt32BE(5, 6);
  answer.writeUInt16BE(4, 10);
  ipv4.split('.').forEach((part, index) => { answer[12 + index] = Number(part); });
  return Buffer.concat([packet, answer]);
}

function responseMatches(query, original, response) {
  if (!Buffer.isBuffer(response) || response.length > 65535 || response.length < 17
      || (response.readUInt16BE(2) & 0xf800) !== 0x8000 || response.readUInt16BE(0) !== query.readUInt16BE(0)) return false;
  const received = question(response);
  return received?.domain === original.domain && received.type === original.type && received.class === original.class;
}

function dnsFrame(packet) {
  const size = Buffer.alloc(2);
  size.writeUInt16BE(packet.length);
  return Buffer.concat([size, packet]);
}

function listen(endpoint, start) {
  return new Promise((resolve, reject) => {
    function waiting(error) {
      endpoint.removeListener('listening', ready);
      reject(error);
    }
    function ready() {
      endpoint.removeListener('error', waiting);
      resolve();
    }
    endpoint.once('error', waiting);
    endpoint.once('listening', ready);
    start();
  });
}

async function openDnsFilter({ address, port = 53, shouldBlock, allowClient, resolveQuery, redirectTo = () => null, onError = () => {} }) {
  const udp = dgram.createSocket('udp4');
  const tcp = net.createServer();
  const sockets = new Set();
  let pending = 0;
  let closing;
  let ready = false;

  async function answer(query, ip, protocol) {
    if (query.length < 17 || query.length > MAX_QUERY || (query.readUInt16BE(2) & 0xf800) !== 0) return null;
    const parsed = question(query);
    if (!parsed || parsed.class !== 1) return null;
    const redirect = redirectTo(ip, parsed.domain);
    if (redirect && net.isIPv4(redirect)) return redirectReply(query, parsed, redirect);
    if (shouldBlock(ip, parsed.domain)) return reply(query, parsed, 3);
    if (pending >= MAX_PENDING) return reply(query, parsed, 2);
    pending++;
    try {
      const response = await resolveQuery(query, protocol);
      if (!responseMatches(query, parsed, response)) return reply(query, parsed, 2);
      return protocol === 'udp' && response.length > MAX_UDP_RESPONSE ? reply(query, parsed, 0, true) : response;
    } catch { return reply(query, parsed, 2); }
    finally { pending--; }
  }

  udp.on('message', async (query, { address: ip, port: sender }) => {
    if (closing || !allowClient(ip)) return;
    const response = await answer(query, ip, 'udp');
    if (response && !closing) udp.send(response, sender, ip, () => {});
  });
  tcp.on('connection', socket => {
    const ip = socket.remoteAddress;
    if (closing || sockets.size >= MAX_TCP_CLIENTS || !allowClient(ip)) { socket.destroy(); return; }
    sockets.add(socket);
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let input = Buffer.alloc(0);
    let inflight = 0;
    socket.on('data', chunk => {
      if (input.length + chunk.length > MAX_QUERY * 4) { socket.destroy(); return; }
      input = Buffer.concat([input, chunk]);
      while (input.length >= 2) {
        const length = input.readUInt16BE(0);
        if (length < 17 || length > MAX_QUERY) { socket.destroy(); return; }
        if (input.length < length + 2) return;
        if (inflight >= 8 || !allowClient(ip)) { socket.destroy(); return; }
        const query = input.subarray(2, length + 2);
        input = input.subarray(length + 2);
        inflight++;
        void answer(query, ip, 'tcp').then(response => {
          if (!response) socket.destroy();
          else if (!socket.destroyed) socket.write(dnsFrame(response));
        }).finally(() => { inflight--; });
      }
    });
  });

  function close() {
    if (closing) return closing;
    closing = Promise.all([
      new Promise(resolve => { try { udp.close(resolve); } catch { resolve(); } }),
      new Promise(resolve => tcp.close(() => resolve())),
    ]);
    for (const socket of sockets) socket.destroy();
    return closing;
  }
  function notice(error) {
    if (ready && !closing) onError(error);
  }
  udp.on('error', notice);
  tcp.on('error', notice);
  try {
    await listen(udp, () => udp.bind({ address, port, exclusive: true }));
    const actualPort = udp.address().port;
    await listen(tcp, () => tcp.listen({ host: address, port: actualPort, exclusive: true }));
    ready = true;
    return { port: actualPort, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { openDnsFilter, redirectReply, question };
