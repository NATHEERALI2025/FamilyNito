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

test('the download is cut into pieces, survives dropped connections and resumes where it stopped', async () => {
  const pair = generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' });
  const publicPem = pair.publicKey.export({ format: 'pem', type: 'spki' });
  const big = Buffer.concat([fakeInstaller(), require('node:crypto').randomBytes(5 * 1024 * 1024 + 123)]);
  big.writeUInt16LE(0x5a4d, 0);
  const bundle = createUpdate(big, '8.0.36', privatePem);
  const url = 'https://raw.githubusercontent.com/x/y/main/release/FamilyNito-V8-8.0.36.fnupdate';
  const manifest = { version: '8.0.36', file: url, sha256: createHash('sha256').update(bundle).digest('hex'), size: bundle.length };
  const ranges = [];
  let n = 0;
  const fetchImpl = async (u, options = {}) => {
    if (u === 'https://u/latest.json') return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => { const b = Buffer.from(JSON.stringify(manifest)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } };
    const m = /bytes=(\d+)-(\d+)/.exec(options.headers?.range || '');
    ranges.push(options.headers.range);
    n += 1;
    if (n === 2 || n === 3) throw new TypeError('fetch failed'); // the internet drops twice in the middle
    const part = bundle.subarray(Number(m[1]), Number(m[2]) + 1);
    return { ok: true, status: 206, headers: new Headers({ 'content-length': String(part.length) }), arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.length) };
  };
  const launched = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-update-pieces-'));
  const checker = createUpdateChecker({ version: '8.0.35', url: 'https://u/latest.json', publicKey: publicPem, tempDir: dir, fetchImpl, downloadWait: async () => {}, launch: (args) => launched.push(args) });
  await checker.check({ force: true });
  const result = await checker.apply();
  assert.equal(result.status, 'installing', result.message);
  assert.equal(launched.length, 1);
  assert.ok(ranges.length >= 5, 'several pieces were requested');
  assert.equal(ranges[1], ranges[2], 'a failed piece is asked for again from the same place (no restart from zero)');
  assert.equal(ranges[1], ranges[3]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a download that never works fails clearly instead of hanging', async () => {
  const { downloadPieces } = require('./update-check.cjs');
  let tries = 0;
  await assert.rejects(downloadPieces({ fetchImpl: async () => { tries += 1; throw new TypeError('fetch failed'); }, url: 'https://x/y', size: 5000, userAgent: 'x', wait: async () => {}, attempts: 4 }), /انقطع الاتصال/);
  assert.equal(tries, 4);
  await assert.rejects(downloadPieces({ fetchImpl: async () => ({ ok: false, status: 404, headers: new Headers() }), url: 'https://x/y', size: 5000, userAgent: 'x', wait: async () => {}, attempts: 4 }), /404/);
});
