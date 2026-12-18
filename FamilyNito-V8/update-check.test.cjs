'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, generateKeyPairSync } = require('node:crypto');
const { createUpdate } = require('./update-package.cjs');
const { createUpdateChecker, validateManifest } = require('./update-check.cjs');

function fakeInstaller() {
  const buffer = Buffer.alloc(2048, 7);
  buffer.writeUInt16LE(0x5a4d, 0);
  return buffer;
}

function responses(map) {
  return async (url) => {
    const entry = map[url];
    if (!entry) return { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
    const body = Buffer.isBuffer(entry) ? entry : Buffer.from(JSON.stringify(entry));
    return { ok: true, status: 200, headers: new Headers({ 'content-length': String(body.length) }), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) };
  };
}

test('manifest validation rejects foreign links and bad versions', () => {
  const good = { version: '8.0.36', file: 'https://raw.githubusercontent.com/x/y/main/release/FamilyNito-V8-8.0.36.fnupdate', sha256: 'a'.repeat(64), size: 10 };
  assert.equal(validateManifest(good).version, '8.0.36');
  assert.throws(() => validateManifest({ ...good, version: '9.0.0' }));
  assert.throws(() => validateManifest({ ...good, file: 'http://example.com/a.fnupdate' }));
  assert.throws(() => validateManifest({ ...good, file: 'https://example.com/a.exe' }));
  assert.throws(() => validateManifest({ ...good, sha256: 'zz' }));
  assert.throws(() => validateManifest({ ...good, size: 0 }));
});

test('check reports a newer release once a day and keeps the result on disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-update-'));
  const file = path.join(dir, 'update-state.json');
  let clock = 1_000_000;
  let calls = 0;
  const manifest = { version: '8.0.36', file: 'https://raw.githubusercontent.com/x/y/main/release/u.fnupdate', sha256: 'b'.repeat(64), size: 2048, notes: 'إصلاحات' };
  const fetchImpl = async (url, options) => { calls++; return responses({ 'https://u/latest.json': manifest })(url, options); };
  const checker = createUpdateChecker({ version: '8.0.35', file, url: 'https://u/latest.json', fetchImpl, now: () => clock });
  const first = await checker.check();
  assert.equal(first.available, true);
  assert.equal(first.latest, '8.0.36');
  assert.equal(first.notes, 'إصلاحات');
  await checker.check();
  assert.equal(calls, 1, 'لا يُعاد الفحص قبل مرور يوم');
  clock += 25 * 60 * 60 * 1000;
  await checker.check();
  assert.equal(calls, 2);
  const reloaded = createUpdateChecker({ version: '8.0.35', file, url: 'https://u/latest.json', fetchImpl, now: () => clock });
  assert.equal(reloaded.info().available, true);
  const upToDate = createUpdateChecker({ version: '8.0.36', url: 'https://u/latest.json', fetchImpl, now: () => clock });
  assert.equal((await upToDate.check()).available, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('check failures are reported without breaking the last known state', async () => {
  const checker = createUpdateChecker({ version: '8.0.35', url: 'https://u/latest.json', fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  const result = await checker.check();
  assert.equal(result.available, false);
  assert.match(result.error, /GitHub/);
});

test('apply downloads, verifies the pinned signature and sha256, then launches the installer', async () => {
  const pair = generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' });
  const publicPem = pair.publicKey.export({ format: 'pem', type: 'spki' });
  const bundle = createUpdate(fakeInstaller(), '8.0.36', privatePem);
  const url = 'https://raw.githubusercontent.com/x/y/main/release/FamilyNito-V8-8.0.36.fnupdate';
  const manifest = { version: '8.0.36', file: url, sha256: createHash('sha256').update(bundle).digest('hex'), size: bundle.length };
  const launched = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-update-apply-'));
  const checker = createUpdateChecker({ version: '8.0.35', url: 'https://u/latest.json', publicKey: publicPem, tempDir: dir,
    fetchImpl: responses({ 'https://u/latest.json': manifest, [url]: bundle }), launch: (args) => launched.push(args) });
  await checker.check({ force: true });
  const seen = [];
  const unsubscribe = checker.subscribe ? checker.subscribe(info => seen.push(info.progress)) : () => {};
  const result = await checker.apply();
  unsubscribe();
  assert.equal(result.status, 'installing', result.message);
  assert.equal(result.progress, 100, 'the bar reaches 100% when the installer is launched');
  assert.ok(seen.some(p => p > 0 && p <= 85), 'download progress is reported before verification');
  assert.equal(launched.length, 1);
  assert.ok(launched[0][1].endsWith('FamilyNito-V8-8.0.36.fnupdate'));
  assert.ok(fs.existsSync(launched[0][1]));
  fs.rmSync(dir, { recursive: true, force: true });

  // بصمة مختلفة في latest.json → يُرفض قبل التثبيت
  const tampered = createUpdateChecker({ version: '8.0.35', url: 'https://u/latest.json', publicKey: publicPem, tempDir: os.tmpdir(),
    fetchImpl: responses({ 'https://u/latest.json': { ...manifest, sha256: 'c'.repeat(64) }, [url]: bundle }), launch: () => assert.fail('must not launch') });
  await tampered.check({ force: true });
  assert.equal((await tampered.apply()).status, 'failed');

  // مفتاح آخر → التوقيع لا يُقبل
  const other = generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' });
  const wrongKey = createUpdateChecker({ version: '8.0.35', url: 'https://u/latest.json', publicKey: other, tempDir: os.tmpdir(),
    fetchImpl: responses({ 'https://u/latest.json': manifest, [url]: bundle }), launch: () => assert.fail('must not launch') });
  await wrongKey.check({ force: true });
  const rejected = await wrongKey.apply();
  assert.equal(rejected.status, 'failed');
  assert.match(rejected.message, /توقيع/);
});
