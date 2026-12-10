'use strict';

const { createHash, createPublicKey, sign, verify } = require('node:crypto');
const { readFileSync, statSync } = require('node:fs');

const MAGIC = Buffer.from('FNUPD001');
const HEADER = MAGIC.length + 4;
const MAX_MANIFEST = 4096;
const MAX_INSTALLER = 128 * 1024 * 1024;
const SIGNATURE = 64;
const PRODUCT = 'FamilyNito V8 for Windows x64';

function versionParts(value) {
  if (typeof value !== 'string' || !/^8\.(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})$/.test(value)) {
    throw new Error('إصدار FamilyNito في ملف التحديث غير صالح.');
  }
  return value.split('.').map(Number);
}

function compareVersions(first, second) {
  const a = versionParts(first);
  const b = versionParts(second);
  return a[1] - b[1] || a[2] - b[2];
}

function sha256(data) { return createHash('sha256').update(data).digest('hex'); }

function checkInstaller(installer) {
  if (!Buffer.isBuffer(installer) || installer.length < 512 || installer.length > MAX_INSTALLER || installer.readUInt16LE(0) !== 0x5a4d) {
    throw new Error('الملف التنفيذي داخل التحديث غير صالح.');
  }
}

function createUpdate(installer, version, privateKey) {
  checkInstaller(installer);
  versionParts(version);
  if (createPublicKey(privateKey).asymmetricKeyType !== 'ed25519') throw new Error('مفتاح إصدار التحديث غير مدعوم.');
  const manifest = Buffer.from(JSON.stringify({ product: PRODUCT, version, length: installer.length, sha256: sha256(installer) }));
  const header = Buffer.alloc(HEADER);
  MAGIC.copy(header);
  header.writeUInt32BE(manifest.length, MAGIC.length);
  return Buffer.concat([header, manifest, sign(null, Buffer.concat([header, manifest]), privateKey), installer]);
}

function verifyUpdate(bundle, publicKey, currentVersion) {
  versionParts(currentVersion);
  if (!Buffer.isBuffer(bundle) || bundle.length <= HEADER + SIGNATURE || bundle.length > MAX_INSTALLER + MAX_MANIFEST + HEADER + SIGNATURE
      || !bundle.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('اختر ملف تحديث FamilyNito الموقّع.');
  const size = bundle.readUInt32BE(MAGIC.length);
  const manifestEnd = HEADER + size;
  if (!size || size > MAX_MANIFEST || bundle.length < manifestEnd + SIGNATURE) throw new Error('بنية ملف التحديث غير صالحة.');
  const trusted = createPublicKey(publicKey);
  if (trusted.asymmetricKeyType !== 'ed25519' || !verify(null, bundle.subarray(0, manifestEnd), trusted,
    bundle.subarray(manifestEnd, manifestEnd + SIGNATURE))) throw new Error('تعذر التحقق من توقيع التحديث.');
  let manifest;
  try { manifest = JSON.parse(bundle.subarray(HEADER, manifestEnd)); }
  catch { throw new Error('بيانات التحديث غير صالحة.'); }
  const installer = bundle.subarray(manifestEnd + SIGNATURE);
  checkInstaller(installer);
  if (manifest?.product !== PRODUCT || manifest.length !== installer.length || manifest.sha256 !== sha256(installer)) {
    throw new Error('ملفات التحديث لا تطابق التوقيع.');
  }
  if (compareVersions(manifest.version, currentVersion) <= 0) throw new Error('اختر إصدارًا أحدث من الإصدار المثبّت.');
  return { version: manifest.version, installer };
}

function readBounded(file) {
  if (!statSync(file).isFile() || statSync(file).size > MAX_INSTALLER + MAX_MANIFEST + HEADER + SIGNATURE) {
    throw new Error('ملف التحديث أكبر من الحجم المسموح أو غير صالح.');
  }
  return readFileSync(file);
}

module.exports = { createUpdate, verifyUpdate, compareVersions, readBounded };
