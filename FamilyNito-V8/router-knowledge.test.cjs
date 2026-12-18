'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { recognizeBrand, vendorOf, BRANDS } = require('./router-knowledge.cjs');

test('the IEEE maker table names router manufacturers and ignores private or multicast addresses', () => {
  assert.match(vendorOf('50:28:73:5C:90:A5').name, /Huawei/);
  assert.equal(vendorOf('5028735C90A5').randomized, false);
  assert.deepEqual(vendorOf('aa:bb:cc:dd:ee:ff'), { randomized: true, name: null });
  assert.equal(vendorOf('01:00:5e:00:00:01'), null);
  assert.equal(vendorOf('nonsense'), null);
});

test('brand recognition combines the admin page and the MAC maker', () => {
  const both = recognizeBrand({ pageText: '<title>ZXHN H298A</title>', mac: '' });
  assert.equal(both.brand.id, 'zte');
  assert.equal(both.confidence, 'medium');
  const huawei = recognizeBrand({ pageText: '<script>/api/device/basic_information</script>', mac: '50-28-73-00-00-01' });
  assert.equal(huawei.brand.id, 'huawei');
  assert.equal(huawei.confidence, 'high');
  assert.equal(recognizeBrand({}).brand, null);
  assert.ok(BRANDS.length >= 20);
  assert.ok(BRANDS.every((brand) => brand.id && brand.name && Array.isArray(brand.addresses) && ['connector', 'guide'].includes(brand.support)));
});
