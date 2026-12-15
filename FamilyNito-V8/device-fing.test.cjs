'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { readFingTypes, validFingKey } = require('./device-fing.cjs');

const KEY = 'local+key?&#%';
const peers = Array.from({ length: 12 }, (_, index) => ({
  mac: `02:00:00:00:00:${(index + 16).toString(16)}`,
  address: `192.168.10.${index + 20}`,
}));

function fingRow(index, type, fields = {}) {
  const { mac, address } = peers[index];
  return { mac, ip: [address], state: 'UP', type, ...fields };
}

function transport({ devices = [], body = JSON.stringify({ networkId: 'wifi-fixture', devices }),
  status = 200, headers = {}, remoteAddress = '127.0.0.1', failure, incomplete = false } = {}) {
  const calls = [];
  let closed = false;
  const requestFactory = (url, options, respond) => {
    calls.push({ url, options });
    const req = new EventEmitter();
    const res = new PassThrough();
    req.destroy = () => { closed = true; res.destroy(); };
    req.end = () => {
      if (failure) return req.emit('error', failure);
      res.statusCode = status;
      res.socket = { remoteAddress };
      res.headers = { 'content-type': 'application/json; charset=utf-8', ...headers };
      respond(res);
      if (incomplete) res.write(body);
      else res.end(body);
    };
    return req;
  };
  return { calls, options: { requestFactory }, get closed() { return closed; } };
}

test('Fing uses one documented local GET and returns only IP and MAC matched categories', async () => {
  const fixture = transport({ devices: [
    fingRow(0, 'MOBILE', { mac: peers[0].mac.toUpperCase().replaceAll(':', '-'), ip: ['fe80::1', peers[0].address] }),
    fingRow(1, 'TABLET', { make: 'Apple', model: 'iPad Air', name: 'Untrusted label', contactId: 'secret-contact' }),
    fingRow(2, 'GAME_CONSOLE', { model: 'PlayStation 5' }),
    fingRow(3, 'STREAMING_DONGLE', { model: 'Chromecast' }),
    fingRow(4, 'UNKNOWN', { make: 'Honor', model: '400 Pro' }),
    fingRow(5, 'TELEVISION', { model: 'PlayStation 5' }),
    fingRow(6, 'WIFI_EXTENDER', { model: 'OpenWrt' }),
    fingRow(7, 'UNKNOWN', { name: 'iPhone' }),
    fingRow(8, 'PRINTER', { state: 'DOWN' }),
    fingRow(9, 'PRINTER', { ip: ['192.168.10.029'] }),
    fingRow(10, 'LAPTOP', { mac: peers[11].mac }),
  ] });
  assert.deepEqual(await readFingTypes(KEY, peers, fixture.options), {
    status: 'ready', devices: [['جوال'], ['آيباد', 'iPad Air'], ['بلايستيشن', 'PlayStation 5'], ['جهاز بث', 'Chromecast'], ['جوال', 'Honor 400 Pro']]
      .map(([type, model], index) => ({ ...peers[index], type, ...(model ? { model } : {}) })),
  });
  assert.equal(fixture.calls.length, 1);
  const [{ url, options }] = fixture.calls;
  assert.equal(url.origin, 'http://127.0.0.1:49090');
  assert.equal(url.pathname, '/1/devices');
  assert.deepEqual([...url.searchParams], [['auth', KEY]]);
  assert.equal(options.method, 'GET');
  assert.equal(options.agent, false);
  assert.equal(fixture.closed, true);
});

test('Fing rejects ambiguous active IP or MAC ownership across either device list', async () => {
  const fixture = transport({ devices: [
    fingRow(0, 'MOBILE'),
    fingRow(0, 'TABLET', { ip: ['192.168.10.99'] }),
    fingRow(1, 'COMPUTER'),
    fingRow(1, 'TELEVISION', { mac: '02:01:02:03:04:05' }),
    fingRow(2, 'COMPUTER'),
    fingRow(2, 'PRINTER', { mac: 'malformed' }),
    fingRow(3, 'COMPUTER'),
    fingRow(4, 'TELEVISION'),
    fingRow(5, 'PRINTER', { ip: [peers[5].address, peers[5].address] }),
    fingRow(5, 'TABLET', { state: 'DOWN' }),
  ] });
  const ambiguousPeers = [...peers, { ...peers[3], mac: '02:12:34:56:78:90' }, { ...peers[4], address: '192.168.10.50' }];
  assert.deepEqual(await readFingTypes(KEY, ambiguousPeers, fixture.options), {
    status: 'ready', devices: [{ ...peers[5], type: 'طابعة' }],
  });
});

test('Fing validates keys and handles auth, malformed data, redirects and oversized bodies without returning secrets', async () => {
  assert.equal(validFingKey('a1234567'), true);
  assert.equal(validFingKey('a'.repeat(64)), true);
  const wrongKeys = ['short', 'a'.repeat(65), 'local key', 'local\u0000key', 'local\u202ekey', null];
  const unopened = transport();
  for (const key of wrongKeys) {
    assert.equal(validFingKey(key), false);
    assert.deepEqual(await readFingTypes(key, peers, unopened.options), { status: 'rejected', devices: [] });
  }
  assert.equal(unopened.calls.length, 0);

  const failures = [
    [401, 'rejected', { body: KEY }],
    [403, 'rejected', {}],
    [302, 'unavailable', { headers: { location: `https://example.test/?auth=${KEY}` } }],
    [503, 'unavailable', {}],
    [200, 'unavailable', { body: '[invalid' }],
    [200, 'unavailable', { body: '{"devices":null}' }],
    [200, 'unavailable', { headers: { 'content-type': 'text/html' } }],
    [200, 'unavailable', { headers: { 'content-encoding': 'gzip' } }],
    [200, 'unavailable', { headers: { 'content-length': '1048577' } }],
    [200, 'unavailable', { body: ' '.repeat(1048577) }],
    [200, 'unavailable', { remoteAddress: '192.168.10.1' }],
    [200, 'unavailable', { failure: new Error(KEY) }],
  ];
  for (const [status, expected, fields] of failures) {
    const fixture = transport({ status, ...fields });
    const { reason, ...reading } = await readFingTypes(KEY, peers, fixture.options);
    assert.deepEqual(reading, { status: expected, devices: [] });
    assert.equal(reason === undefined || /^[a-z0-9]{1,16}$/u.test(reason), true);
    assert.equal(String(reason).includes(KEY), false);
    assert.equal(fixture.calls.length, 1);
    assert.equal(fixture.closed, true);
  }
});

test('the Fing deadline covers a response that has started sending its body', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fixture = transport({ body: '{"devices":[', incomplete: true });
  const result = readFingTypes(KEY, peers, fixture.options);
  t.mock.timers.tick(7999);
  assert.equal(fixture.closed, false);
  t.mock.timers.tick(1);
  assert.equal(fixture.closed, true);
  assert.deepEqual(await result, { status: 'unavailable', devices: [], reason: 'timeout' });
});
