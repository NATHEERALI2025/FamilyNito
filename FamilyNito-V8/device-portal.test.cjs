'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { identifyFromBrowser, createPortalServer } = require('./device-portal.cjs');
const { redirectReply, question } = require('./local-dns-filter.cjs');

test('browser details identify the phone type and model without personal data', () => {
  assert.deepEqual(identifyFromBrowser({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)' }),
    { type: 'جوال', make: 'Apple', model: null, os: 'iOS', confidence: 'unknown' });
  assert.deepEqual(identifyFromBrowser({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', width: 393, height: 852, ratio: 3 }),
    { type: 'جوال', make: 'Apple', model: 'iPhone 14 Pro / 15 / 15 Pro / 16', os: 'iOS', confidence: 'approx' });
  assert.equal(identifyFromBrowser({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', touch: 5 }).type, 'آيباد');
  const galaxy = identifyFromBrowser({ ua: 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36', model: 'SM-A546E' });
  assert.equal(galaxy.type, 'جوال');
  assert.equal(galaxy.os, 'Android');
  assert.equal(galaxy.model, 'Galaxy A54');
  assert.deepEqual([galaxy.make, galaxy.confidence], ['Samsung', 'confirmed']);
  assert.equal(identifyFromBrowser({ ua: 'Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 Safari/537.36' }).type, 'لوحي');
  assert.equal(identifyFromBrowser({ ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }).type, 'كمبيوتر');
});

test('the portal answers connectivity checks normally for known devices and shows the owner terms to others', async (t) => {
  const accepted = [];
  let portal = true;
  const server = createPortalServer({ isPortal: () => portal, terms: () => 'لا VPN\nالنوم الساعة 10',
    onAccept: async (ip, info) => { accepted.push(info); return { message: 'تم' }; } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await (await fetch(`${base}/hotspot-detect.html`)).text();
  assert.match(page, /أوافق — عرّف جهازي/u);
  assert.match(page, /<li>لا VPN<\/li>/u);
  const reply = await fetch(`${base}/familynito-portal/accept`, { method: 'POST', body: JSON.stringify({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1)' }) });
  assert.deepEqual(await reply.json(), { message: 'تم' });
  assert.deepEqual([accepted[0].make, accepted[0].type], ['Apple', 'جوال']);
  portal = false;
  assert.equal((await fetch(`${base}/generate_204`)).status, 204);
  assert.match(await (await fetch(`${base}/hotspot-detect.html`)).text(), /Success/u);
});

test('portal DNS answers point every name at the FamilyNito computer', () => {
  const name = Buffer.from([7, ...Buffer.from('example'), 3, ...Buffer.from('com'), 0]);
  const query = Buffer.concat([Buffer.from([0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]), name, Buffer.from([0, 1, 0, 1])]);
  const parsed = question(query);
  const answer = redirectReply(query, parsed, '192.168.1.141');
  assert.equal(answer.readUInt16BE(6), 1);
  assert.deepEqual([...answer.subarray(-4)], [192, 168, 1, 141]);
  const aaaa = Buffer.from(query);
  aaaa.writeUInt16BE(28, aaaa.length - 4);
  assert.equal(redirectReply(aaaa, question(aaaa), '192.168.1.141').readUInt16BE(6), 0);
});
