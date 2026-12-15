'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFingerbankTypes, validFingerbankKey, identify } = require('./device-fingerbank.cjs');

const KEY = 'a1b2c3d4e5f6a7b8c9d0e1f2';

function transport(answers) {
  const calls = [];
  const requestFactory = (url, options, onResponse) => {
    const req = new EventEmitter();
    const answer = answers[calls.length] ?? answers.at(-1);
    calls.push({ url: String(url), options });
    req.destroy = () => {};
    req.end = (body) => {
      calls.at(-1).body = JSON.parse(body.toString());
      setImmediate(() => {
        const res = new EventEmitter();
        res.statusCode = answer.status;
        onResponse(res);
        if (answer.body !== undefined) res.emit('data', Buffer.from(JSON.stringify(answer.body)));
        res.emit('end');
      });
    };
    return req;
  };
  return { calls, options: { requestFactory } };
}

test('Fingerbank names map to FamilyNito device types', () => {
  assert.deepEqual(identify({ device_name: 'Apple iPhone' }).type, 'جوال');
  assert.deepEqual(identify({ device_name: 'Samsung Android' }).type, 'جوال');
  assert.deepEqual(identify({ device_name: 'Sony PlayStation 4' }), { type: 'بلايستيشن', model: 'PlayStation 4' });
  assert.equal(identify({ device_name: 'Generic Android Tablet' }).type, 'لوحي');
  assert.equal(identify({ device: { name: 'x', parents: [{ name: 'Smartphones/PDAs/Tablets' }] }, device_name: 'Unknown' }).type, 'جوال');
  assert.equal(identify({}), null);
});

test('Fingerbank sends only MAC and hostname and stops on a rejected key', async () => {
  assert.equal(validFingerbankKey('short'), false);
  assert.deepEqual(await readFingerbankTypes('bad key', [], transport([{ status: 200 }]).options), { status: 'rejected', devices: [] });
  const ok = transport([{ status: 200, body: { device_name: 'Apple iPhone' } }, { status: 404 }]);
  const peers = [{ mac: 'AA:BB:CC:00:11:22', address: '192.168.1.5', hostname: 'Johns-iPhone' }, { mac: 'AA:BB:CC:00:11:23', address: '192.168.1.6' }];
  const result = await readFingerbankTypes(KEY, peers, ok.options);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.devices, [{ mac: peers[0].mac, address: '192.168.1.5', type: 'جوال', model: null }]);
  assert.deepEqual(ok.calls[0].body, { mac: 'aabbcc001122', hostname: 'Johns-iPhone' });
  assert.deepEqual(ok.calls[1].body, { mac: 'aabbcc001123' });
  assert.match(ok.calls[0].url, /^https:\/\/api\.fingerbank\.org\//u);
  const rejected = transport([{ status: 401 }]);
  assert.equal((await readFingerbankTypes(KEY, peers, rejected.options)).status, 'rejected');
  assert.equal(rejected.calls.length, 1);
  const limited = transport([{ status: 429 }]);
  assert.equal((await readFingerbankTypes(KEY, peers, limited.options)).status, 'limited');
});
