'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { detectAdvertisedTypes } = require('./device-dns-sd.cjs');

const LOCAL = '192.168.50.4';
const devices = Array.from({ length: 10 }, (_, index) => ({
  address: `192.168.50.${index + 11}`,
  mac: `02:00:00:00:00:${String(index + 10)}`,
}));
const interfaces = () => ({ Wifi: [{ address: LOCAL, netmask: '255.255.255.0', internal: false }] });

function nameBytes(name) {
  return Buffer.concat([...name.split('.').map((label) => {
    const bytes = Buffer.from(label);
    return Buffer.concat([Buffer.from([bytes.length]), bytes]);
  }), Buffer.from([0])]);
}

function record(name, type, value, ttl = 120) {
  const metadata = Buffer.alloc(10);
  metadata.writeUInt16BE(type, 0);
  metadata.writeUInt16BE(1, 2);
  metadata.writeUInt32BE(ttl, 4);
  metadata.writeUInt16BE(value.length, 8);
  return Buffer.concat([Buffer.isBuffer(name) ? name : nameBytes(name), metadata, value]);
}

function txtBytes(values) {
  return Buffer.concat(values.map((value) => {
    const text = Buffer.from(value);
    return Buffer.concat([Buffer.from([text.length]), text]);
  }));
}

function response(query, address, {
  service = '_ipp._tcp.local', label = 'Service', texts = [], evidenceAddress = address,
  flags = 0x8400, wrongId = false, compressed = false, omitAddress = false, malformed = false,
  ttl = 120,
} = {}) {
  const header = Buffer.from(query.subarray(0, 12));
  if (wrongId) header.writeUInt16BE((query.readUInt16BE() + 1) % 65_536, 0);
  header.writeUInt16BE(flags, 2);
  header.writeUInt16BE(compressed ? query.readUInt16BE(4) : 0, 4);
  const instance = `${label}.${service}`;
  const srvPrefix = Buffer.from([0, 0, 0, 0, 2, 119]);
  const target = 'device.local';
  // The first question is IPP; the compressed answer owner refers to its name.
  const ptr = record(compressed ? Buffer.from([0xc0, 0x0c]) : service, 12, nameBytes(instance), ttl);
  const srv = record(instance, 33, Buffer.concat([srvPrefix, nameBytes(target)]), ttl);
  const txt = record(instance, 16, malformed ? Buffer.from([15, 1]) : txtBytes(texts), ttl);
  const addresses = omitAddress ? [] : [record(target, 1, Buffer.from(evidenceAddress.split('.').map(Number)), ttl)];
  header.writeUInt16BE(1, 6);
  header.writeUInt16BE(2 + addresses.length, 10);
  return Buffer.concat([header, compressed ? query.subarray(12) : Buffer.alloc(0), ptr, srv, txt, ...addresses]);
}

test('only one local legacy query and complete, current-peer model or explicit-name evidence', async () => {
  const calls = [];
  const socket = new EventEmitter();
  socket.bind = (port, address, ready) => { calls.push(['bind', port, address]); ready(); };
  socket.setMulticastInterface = (address) => calls.push(['interface', address]);
  socket.setMulticastTTL = (ttl) => calls.push(['ttl', ttl]);
  socket.close = () => calls.push(['close']);
  socket.send = (query, port, address, done) => {
    calls.push(['send', port, address]);
    assert.equal(query.readUInt16BE(2), 0);
    assert.equal(query.readUInt16BE(4), 4);
    for (const name of ['_ipp', '_ipps', '_googlecast', '_airplay']) assert.ok(query.includes(name));
    done();
    const send = (index, fields, sourcePort = 5353) => {
      const source = devices[index].address;
      socket.emit('message', response(query, source, fields), { address: source, port: sourcePort });
    };
    send(0, { compressed: true, texts: ['ty=HP LaserJet M404'] });
    send(1, { service: '_googlecast._tcp.local', texts: ['md=Sony BRAVIA XR'] });
    send(2, { service: '_ipps._tcp.local' });
    send(3, { service: '_airplay._tcp.local', texts: ['md=Apple TV', 'fn=Living Room TV'] });
    send(4, { service: '_airplay._tcp.local', label: 'Samsung Smart TV', omitAddress: true });
    send(5, { texts: ['ty=HP LaserJet M404'], evidenceAddress: devices[4].address });
    send(6, { texts: ['ty=HP LaserJet M404'], wrongId: true });
    send(7, { label: 'Office Printer', malformed: true });
    send(8, { service: '_airplay._tcp.local', label: 'Samsung Smart TV' });
    send(9, { label: 'Office Printer' }, 53);
    send(9, { label: 'Office Printer', flags: 0x8600 });
    send(9, { label: 'Office Printer', ttl: 0 });
    send(9, { service: '_airplay._tcp.local', texts: ['md=Unknown Model', 'fn=Living room TV'] });
  };
  const found = await detectAdvertisedTypes(LOCAL, devices, { interfaces, socketFactory: () => socket });
  assert.deepEqual(calls, [['bind', 0, LOCAL], ['interface', LOCAL], ['ttl', 1], ['send', 5353, '224.0.0.251'], ['close']]);
  assert.deepEqual(found, [
    { ...devices[0], type: 'طابعة' }, { ...devices[1], type: 'تلفزيون' }, { ...devices[3], type: 'جهاز بث', model: 'Apple TV' },
    { ...devices[8], type: 'تلفزيون' },
  ]);
});

test('uncertain address and point-to-point or absent adapter do not open a socket', async () => {
  let opened = 0;
  const socketFactory = () => { opened++; throw new Error('unexpected socket'); };
  const conflicting = { ...devices[0], mac: devices[1].mac };
  const offLink = { ...devices[0], address: '192.168.60.11' };
  assert.deepEqual(await detectAdvertisedTypes(LOCAL, [devices[0], conflicting, offLink], { interfaces, socketFactory }), []);
  assert.deepEqual(await detectAdvertisedTypes(LOCAL, devices, { interfaces: () => ({}), socketFactory }), []);
  assert.deepEqual(await detectAdvertisedTypes('127.0.0.1', devices, { interfaces, socketFactory }), []);
  const pointToPoint = () => ({ Test: [{ address: LOCAL, netmask: '255.255.255.254', internal: false }] });
  assert.deepEqual(await detectAdvertisedTypes(LOCAL, devices, { interfaces: pointToPoint, socketFactory }), []);
  assert.equal(opened, 0);
});
