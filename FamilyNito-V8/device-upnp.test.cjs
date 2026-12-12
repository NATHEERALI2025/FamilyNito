'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { detectUpnpTypes } = require('./device-upnp.cjs');

const LOCAL = '192.168.43.3';
const devices = Array.from({ length: 10 }, (_, index) => ({
  address: `192.168.43.${index + 100}`,
  mac: `02:00:00:00:00:${(index + 10).toString(16).padStart(2, '0')}`,
}));
const interfaces = () => ({ WiFi: [{ address: LOCAL, netmask: '255.255.255.0', internal: false }] });

function packet(location, target = 'upnp:rootdevice', extra = '') {
  return Buffer.from(`HTTP/1.1 200 OK\r\nST: ${target}\r\nLOCATION: ${location}\r\n${extra}\r\n`);
}

function fixture(replies, descriptors = new Map()) {
  const calls = [];
  const socket = new EventEmitter();
  socket.bind = (port, local, ready) => { calls.push(['bind', port, local]); ready(); };
  socket.setMulticastInterface = (local) => calls.push(['interface', local]);
  socket.setMulticastTTL = (ttl) => calls.push(['ttl', ttl]);
  socket.close = () => calls.push(['close']);
  socket.send = (message, port, address, callback) => {
    calls.push(['send', port, address, message.toString('ascii')]);
    callback();
    for (const [peer, body, sourcePort = 1900] of replies) socket.emit('message', body, { address: peer, port: sourcePort });
    socket.emit('error', new Error('fixture ends discovery'));
    socket.emit('error', new Error('late fixture error must be handled'));
  };
  function requestFactory(url, options, callback) {
    calls.push(['request', url.href, options.localAddress, options.method]);
    assert.equal(options.agent, false);
    assert.equal(options.headers.Authorization, undefined);
    const content = descriptors.get(url.hostname) || {};
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => {
      const res = new PassThrough();
      res.socket = { remoteAddress: content.peer || url.hostname };
      res.statusCode = content.status || 200;
      res.headers = { 'content-type': 'text/xml; charset=utf-8', ...content.headers };
      callback(res);
      res.end(content.body || '');
    };
    return req;
  }
  return { calls, options: { interfaces, socketFactory: () => socket, requestFactory } };
}

function description(type, name, number = '', extra = '') {
  return `<?xml version="1.0" encoding="UTF-8"?>
    <root xmlns="urn:schemas-upnp-org:device-1-0"><device>
    <deviceType>urn:schemas-upnp-org:device:${type}:1</deviceType>
    <modelName>${name}</modelName><modelNumber>${number}</modelNumber>${extra}
    </device></root>`;
}

const location = (index, path = '/upnp/description.xml') => `http://${devices[index].address}:49152${path}`;

test('one on-link search and bounded ordinary descriptions distinguish hardware from generic services', async () => {
  const replies = devices.slice(0, 6).map(({ address }, index) => [address, packet(location(index))]);
  // Repeated responses do not trigger extra requests. More than six destinations are ignored.
  replies.push([devices[0].address, packet(location(0))], [devices[6].address, packet(location(6))]);
  const descriptors = new Map([
    [devices[0].address, { body: description('MediaRenderer', 'Sony BRAVIA XR') }],
    [devices[1].address, { body: description('Printer', 'HP LaserJet M404') }],
    [devices[2].address, { body: description('MediaRenderer', 'Media Renderer') }],
    [devices[3].address, { body: description('MediaRenderer', 'Sony BRAVIA', 'PlayStation 5') }],
    [devices[4].address, { body: description('Printer', 'Apple TV 4K') }],
    [devices[5].address, { body: description('MediaRenderer', '', '', '<deviceList><device><modelName>Sony BRAVIA</modelName></device></deviceList>') }],
  ]);
  const fake = fixture(replies, descriptors);
  const found = await detectUpnpTypes(LOCAL, devices, fake.options);
  assert.deepEqual(found, [{ ...devices[0], type: 'تلفزيون' }, { ...devices[1], type: 'طابعة' }]);
  assert.deepEqual(fake.calls.slice(0, 3), [['bind', 0, LOCAL], ['interface', LOCAL], ['ttl', 1]]);
  const sends = fake.calls.filter(([kind]) => kind === 'send');
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0].slice(1, 3), [1900, '239.255.255.250']);
  assert.match(sends[0][3], /^M-SEARCH \* HTTP\/1\.1\r\n/);
  assert.match(sends[0][3], /\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: upnp:rootdevice\r\n\r\n$/);
  assert.deepEqual(fake.calls.filter(([kind]) => kind === 'request').map(([, url, addr, method]) => [url, addr, method]),
    devices.slice(0, 6).map((_device, index) => [location(index), LOCAL, 'GET']));
});

test('unsafe or contradictory announcements never trigger a request and HTTP is not redirected', async () => {
  const replies = [
    [devices[0].address, packet(location(1))],
    [devices[0].address, packet('http://1.1.1.1:49152/device.xml')],
    [devices[0].address, packet(location(0, '/root.xml?q=yes'))],
    [devices[0].address, packet(location(0, '/api/action.xml'))],
    [devices[0].address, packet(location(0, '/%2e%2e/device.xml'))],
    [devices[0].address, packet(`http://user@${devices[0].address}:49152/device.xml`)],
    [devices[0].address, packet(location(0).replace('http:', 'https:'))],
    [devices[0].address, packet(location(0), 'ssdp:all')],
    [devices[0].address, packet(location(0), 'upnp:rootdevice', `LOCATION: ${location(0)}\r\n`)],
    [devices[0].address, packet(location(0)), 4444],
    ['192.168.43.21', packet('http://192.168.43.21:49152/device.xml')],
    [devices[1].address, packet(location(1))],
    [devices[1].address, packet(location(1, '/root.xml'))],
    [devices[2].address, packet(location(2))],
    [devices[3].address, packet(location(3))],
    [devices[4].address, packet(location(4))],
    [devices[5].address, packet(location(5))],
  ];
  const descriptors = new Map([
    [devices[2].address, { status: 302, headers: { location: 'http://1.1.1.1/device.xml' } }],
    [devices[3].address, { body: description('MediaRenderer', 'Sony BRAVIA'), peer: devices[4].address }],
    [devices[4].address, { body: '<!DOCTYPE root [<!ENTITY model "Sony BRAVIA">]>' + description('MediaRenderer', '&model;') }],
    [devices[5].address, { body: description('MediaRenderer', 'Sony BRAVIA') + ' '.repeat(32 * 1024) }],
  ]);
  const fake = fixture(replies, descriptors);
  assert.deepEqual(await detectUpnpTypes(LOCAL, devices, fake.options), []);
  assert.deepEqual(fake.calls.filter(([kind]) => kind === 'request').map(([, url]) => url), [2, 3, 4, 5].map((index) => location(index)));
});

test('off-link and ambiguous address or MAC inputs are rejected before opening UDP', async () => {
  let opened = false;
  const options = { interfaces, socketFactory() { opened = true; throw new Error('unexpected socket'); } };
  const candidates = [devices[0], { ...devices[0], mac: devices[1].mac }, devices[2],
    { ...devices[2], address: devices[3].address }, { ...devices[4], address: '192.168.44.5' }];
  assert.deepEqual(await detectUpnpTypes(LOCAL, candidates, options), []);
  assert.deepEqual(await detectUpnpTypes('192.168.44.2', devices, options), []);
  assert.equal(opened, false);
});

test('a description with manufacturer and a recognised model also reports the model name', async () => {
  const replies = [[devices[0].address, packet(location(0))]];
  const descriptors = new Map([[devices[0].address, { body: description('MediaRenderer', 'Sony BRAVIA XR', '', '<manufacturer>Sony</manufacturer>') }]]);
  const fake = fixture(replies, descriptors);
  assert.deepEqual(await detectUpnpTypes(LOCAL, devices, fake.options), [{ ...devices[0], type: 'تلفزيون', model: 'Sony BRAVIA XR' }]);
});
