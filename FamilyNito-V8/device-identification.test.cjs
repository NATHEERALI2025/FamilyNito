'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { detectedType, matchInventoryPeer } = require('./device-identification.cjs');

test('device recognition uses positive model or category evidence and declines generic or conflicting signals', () => {
  assert.deepEqual(detectedType({ name: 'HONOR' }), {});
  assert.deepEqual(detectedType({ name: 'HONOR', modelHints: ['unknown', 'HONOR 200 Pro'] }), { type: 'جوال', typeSource: 'model' });
  assert.deepEqual(detectedType({ name: 'HONOR MagicBook X 14' }), { type: 'لابتوب', typeSource: 'name' });
  assert.deepEqual(detectedType({ name: 'iPad14,3' }), { type: 'آيباد', typeSource: 'name' });
  assert.deepEqual(detectedType({ name: 'PS5-Controller' }), {});
  assert.deepEqual(detectedType({ name: 'Fire TV Stick' }), { type: 'جهاز بث', typeSource: 'name' });
  assert.deepEqual(detectedType({ name: 'PlayStation 5' }), { type: 'بلايستيشن', typeSource: 'name' });
  assert.deepEqual(detectedType({ name: 'unknown', typeHint: 'unknown', typeHints: ['3', 'Printer'] }), { type: 'طابعة', typeSource: 'router' });
  assert.deepEqual(detectedType({ name: 'TV', hostname: 'Office laptop printer' }), {});
  assert.deepEqual(detectedType({ name: 'TV', typeHints: ['Television', 'Printer'] }), {});
});

test('supported phone families are distinguished from tablets, accessories and generic Android names', () => {
  for (const name of ['Galaxy S24', 'SM-S938B', 'Redmi Note 14', 'POCO X7 Pro', 'Pixel 8 Pro', 'HONOR X9e']) {
    assert.deepEqual(detectedType({ name }), { type: 'جوال', typeSource: 'name' });
  }
  for (const name of ['Galaxy Tab S10', 'SM-X820', 'Pixel Tablet', 'HONOR Pad X9', 'Redmi Pad']) {
    assert.deepEqual(detectedType({ name }), { type: 'لوحي', typeSource: 'name' });
  }
  for (const name of ['HONOR', 'Redmi', 'Samsung', 'Android-c37e']) assert.deepEqual(detectedType({ name }), {});
  assert.deepEqual(detectedType({ name: 'Galaxy Buds' }), { type: 'سماعة', typeSource: 'name' });
  assert.deepEqual(detectedType({ name: 'HONOR', osHints: ['Android'] }), {});
  assert.deepEqual(detectedType({ name: 'HONOR', osHints: ['Android 14 Mobile'] }), { type: 'جوال', typeSource: 'system' });
  assert.deepEqual(detectedType({ name: 'HONOR', osHints: ['Android TV'] }), { type: 'تلفزيون', typeSource: 'system' });
});

test('verified Huawei model identifiers work as router names and advertised models', () => {
  for (const name of ['BLK-LX9', 'SCA-LX9', 'ADY-LX9']) {
    assert.deepEqual(detectedType({ name }), { type: 'جوال', typeSource: 'name' });
    assert.deepEqual(detectedType({ name: '', modelHints: [`Huawei ${name}`] }), { type: 'جوال', typeSource: 'model' });
  }
  for (const name of ['ABC-LX9', 'BLK-LX90', 'SCA-LX9-printer', 'BC0000000']) {
    assert.notEqual(detectedType({ name }).type, 'جوال');
  }
});

test('browser identification requires exactly one fresh inventory address and a positive device indicator', () => {
  const now = 1800000000000;
  const address = '192.168.1.42';
  const mac = '02:00:00:00:00:41';
  const inventory = { capturedAt: now - 3000, devices: [{ mac, address }] };
  const headers = { 'user-agent': 'Mozilla/5.0 (Linux; Android 15; HONOR) Chrome/120.0 Mobile Safari/537.36' };
  assert.deepEqual(matchInventoryPeer(inventory, address, headers, now), { mac, type: 'جوال' });
  assert.deepEqual(matchInventoryPeer(inventory, address, { 'user-agent': 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }, now), { mac, type: 'آيباد' });
  assert.deepEqual(matchInventoryPeer(inventory, address, { 'user-agent': 'Mozilla/5.0 (Android) CrKey Mobile' }, now), { mac, type: 'جهاز بث' });
  assert.equal(matchInventoryPeer(inventory, '192.168.1.41', headers, now), null);
  assert.equal(matchInventoryPeer(inventory, address, { 'user-agent': 'Android' }, now), null);
  assert.equal(matchInventoryPeer({ ...inventory, capturedAt: now - 25000 }, address, headers, now), null);
  assert.equal(matchInventoryPeer({ ...inventory, capturedAt: now + 3000 }, address, headers, now), null);
  assert.equal(matchInventoryPeer({ ...inventory, devices: [...inventory.devices, { mac: '02:00:00:00:00:42', address }] }, address, headers, now), null);
});

test('model names come only from recognised identifiers, never from guesses', () => {
  const { modelName } = require('./device-identification.cjs');
  const cases = [
    [['iPhone15,2'], 'iPhone 14 Pro'], [['iphone 15 pro max'], 'iPhone 15 Pro Max'], [['iPhone-13'], 'iPhone 13'],
    [['SM-S928B'], 'Galaxy S24 Ultra'], [['galaxy z fold5'], 'Galaxy Z Fold5'], [['galaxy s24+'], 'Galaxy S24+'],
    [['Pixel 8a'], 'Pixel 8a'], [['PS5'], 'PlayStation 5'], [['MacBook-Pro'], 'MacBook Pro'], [['iPad mini'], 'iPad mini'],
    [['iPhone-2'], null], [['Ahmads-iPhone'], null], [['BC0000000'], null], [['DESKTOP-7Q2'], null], [[], null],
  ];
  for (const [hints, expected] of cases) assert.equal(modelName(hints), expected, hints.join());
  assert.equal(modelName(['400 Pro'], { make: 'Honor' }), 'Honor 400 Pro');
  assert.equal(modelName(['<b>x</b>'], { make: 'Evil' }), null);
});
