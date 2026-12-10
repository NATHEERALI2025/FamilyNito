'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { createUpdate, verifyUpdate } = require('./update-package.cjs');

function fixture() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const installer = Buffer.alloc(1024, 35);
  installer.write('MZ');
  const bundle = createUpdate(installer, '8.0.4', privateKey.export({ format: 'pem', type: 'pkcs8' }));
  return { installer, bundle, pub: publicKey.export({ format: 'pem', type: 'spki' }) };
}

test('a real Ed25519 signed update verifies against its pinned key and exact installer bytes', () => {
  const { installer, bundle, pub } = fixture();
  assert.deepEqual(verifyUpdate(bundle, pub, '8.0.3'), { version: '8.0.4', installer });
  const otherKey = fixture().pub;
  assert.throws(() => verifyUpdate(bundle, otherKey, '8.0.3'), /توقيع التحديث/);
});

test('an update with changed metadata or executable bytes is rejected before launching', () => {
  const { bundle, pub } = fixture();
  const manifestChanged = Buffer.from(bundle);
  manifestChanged[30] ^= 2;
  assert.throws(() => verifyUpdate(manifestChanged, pub, '8.0.3'), /توقيع التحديث/);
  const installerChanged = Buffer.from(bundle);
  installerChanged[installerChanged.length - 1] ^= 2;
  assert.throws(() => verifyUpdate(installerChanged, pub, '8.0.3'), /تطابق التوقيع/);
  assert.throws(() => verifyUpdate(Buffer.from('unsigned'), pub, '8.0.3'), /ملف تحديث/);
});

test('the version floor rejects the installed version and downgrades', () => {
  const { bundle, pub } = fixture();
  assert.throws(() => verifyUpdate(bundle, pub, '8.0.4'), /إصدارًا أحدث/);
  assert.throws(() => verifyUpdate(bundle, pub, '8.1.0'), /إصدارًا أحدث/);
});
