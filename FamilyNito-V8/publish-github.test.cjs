'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, generateKeyPairSync } = require('node:crypto');
const { createUpdate } = require('./update-package.cjs');
const { createPublisher, prepareRelease, publish } = require('./publish-github.cjs');
process.env.FN_PUBLISH_INSTALLER = '1';   // most tests cover the full release; one test below covers the default (no installer)
process.env.GIT_ALLOW_PROTOCOL = 'file:https:http:ssh'; // tests use a local "GitHub"; git may lazily fetch tiny files (like .gitignore) from it

const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');
function fakeInstaller(fill) { const b = Buffer.alloc(4096, fill); b.writeUInt16LE(0x5a4d, 0); return b; }

function releaseFolder(version = '8.0.42') {
  const pair = generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' });
  const publicPem = pair.publicKey.export({ format: 'pem', type: 'spki' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-publish-'));
  const installer = fakeInstaller(9);
  const bundle = createUpdate(installer, version, privatePem);
  fs.writeFileSync(path.join(dir, `FamilyNito-V8-Setup-${version}.exe`), installer);
  fs.writeFileSync(path.join(dir, `FamilyNito-V8-${version}.fnupdate`), bundle);
  fs.writeFileSync(path.join(dir, `README-${version}.md`), '# notes');
  const manifest = { version, file: `https://raw.githubusercontent.com/NATHEERALI2025/FamilyNito/main/release/FamilyNito-V8-${version}.fnupdate`, sha256: sha(bundle), size: bundle.length, notes: 'x', publishedAt: '2026-12-19T00:00:00Z' };
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(manifest));
  return { dir, publicPem, privatePem, bundle };
}

// In-memory GitHub: contents API + raw host.
function fakeGithub(initial = {}, options = {}) {
  const files = new Map(Object.entries(initial).map(([name, content]) => [name, { content: Buffer.from(content), sha: sha(Buffer.from(content)).slice(0, 12) }]));
  const calls = [];
  const response = (status, body, extra = {}) => ({ status, ok: status >= 200 && status < 300, json: async () => body, text: async () => typeof body === 'string' ? body : JSON.stringify(body), headers: { get: (k) => extra[k.toLowerCase()] ?? null } });
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    const u = new URL(url);
    calls.push(`${method} ${u.pathname}`);
    if (init.headers?.Authorization && init.headers.Authorization !== 'Bearer good') return response(401, {});
    if (u.host === 'raw.githubusercontent.com') {
      const file = files.get(u.pathname.replace('/NATHEERALI2025/FamilyNito/main/', ''));
      if (!file) return response(404, '');
      return method === 'HEAD' ? response(200, '', { 'content-length': String(file.content.length) }) : response(200, file.content.toString());
    }
    const repo = '/repos/NATHEERALI2025/FamilyNito';
    if (u.pathname === repo) return response(200, { permissions: { push: options.push !== false } });
    if (u.pathname === `${repo}/contents/release` && method === 'GET') {
      return response(200, [...files.entries()].filter(([n]) => n.startsWith('release/')).map(([n, f]) => ({ name: n.slice(8), sha: f.sha })));
    }
    const m = u.pathname.match(/^\/repos\/NATHEERALI2025\/FamilyNito\/contents\/(.+)$/);
    if (!m) return response(404, {});
    const name = decodeURIComponent(m[1]);
    if (method === 'GET') return files.has(name) ? response(200, { sha: files.get(name).sha }) : response(404, {});
    const body = JSON.parse(init.body);
    if (method === 'PUT') {
      if (options.failOn && name.endsWith(options.failOn)) return response(422, 'boom');
      if (files.has(name) && body.sha !== files.get(name).sha) return response(409, {});
      const content = Buffer.from(body.content, 'base64');
      files.set(name, { content, sha: sha(content).slice(0, 12) });
      return response(201, {});
    }
    if (method === 'DELETE') { files.delete(name); return response(200, {}); }
    return response(405, {});
  };
  return { fetchImpl, files, calls };
}

test('a signed release is uploaded with latest.json last and old release files are removed', async () => {
  const { dir, publicPem } = releaseFolder();
  const gh = fakeGithub({ 'release/FamilyNito-V8-Setup-8.0.41.exe': 'old', 'release/FamilyNito-V8-8.0.41.fnupdate': 'old', 'release/SHA256SUMS-8.0.41.txt': 'old', 'release/README-8.0.41.md': 'keep me', 'release/latest.json': JSON.stringify({ version: '8.0.41' }) });
  const publisher = createPublisher({ token: 'good', fetchImpl: gh.fetchImpl, wait: async () => {} });
  const result = await publish({ releaseDir: dir, version: '8.0.42', publicKeyPem: publicPem, publisher });
  assert.equal(result.live, true);
  const puts = gh.calls.filter((c) => c.startsWith('PUT'));
  assert.match(puts.at(-1), /latest\.json$/, 'latest.json is the last upload');
  assert.ok(gh.files.has('release/FamilyNito-V8-Setup-8.0.42.exe') && gh.files.has('release/FamilyNito-V8-8.0.42.fnupdate') && gh.files.has('release/SHA256SUMS-8.0.42.txt'));
  assert.equal(JSON.parse(gh.files.get('release/latest.json').content).version, '8.0.42');
  assert.ok(!gh.files.has('release/FamilyNito-V8-Setup-8.0.41.exe') && !gh.files.has('release/FamilyNito-V8-8.0.41.fnupdate') && !gh.files.has('release/SHA256SUMS-8.0.41.txt'), 'old release files are removed');
  assert.ok(gh.files.has('release/README-8.0.41.md'), 'old notes are kept');
});

test('nothing is uploaded when the bundle was signed with another key or does not match latest.json', async () => {
  const { dir } = releaseFolder();
  const other = generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' });
  assert.throws(() => prepareRelease(dir, '8.0.42', other), /توقيع/);
  const { dir: dir2, publicPem } = releaseFolder();
  const manifest = JSON.parse(fs.readFileSync(path.join(dir2, 'latest.json'), 'utf8'));
  fs.writeFileSync(path.join(dir2, 'latest.json'), JSON.stringify({ ...manifest, sha256: 'a'.repeat(64) }));
  assert.throws(() => prepareRelease(dir2, '8.0.42', publicPem), /does not match/);
  const gh = fakeGithub();
  await assert.rejects(publish({ releaseDir: dir2, version: '8.0.42', publicKeyPem: publicPem, publisher: createPublisher({ token: 'good', fetchImpl: gh.fetchImpl, wait: async () => {} }) }));
  assert.equal(gh.calls.length, 0, 'GitHub is not even contacted');
});

test('if an upload fails, latest.json is never changed', async () => {
  const { dir, publicPem } = releaseFolder();
  const gh = fakeGithub({ 'release/latest.json': JSON.stringify({ version: '8.0.41' }) }, { failOn: '.fnupdate' });
  const publisher = createPublisher({ token: 'good', fetchImpl: gh.fetchImpl, wait: async () => {}, retries: 1 });
  await assert.rejects(publish({ releaseDir: dir, version: '8.0.42', publicKeyPem: publicPem, publisher }), /Upload of release\/FamilyNito-V8-8\.0\.42\.fnupdate failed/);
  assert.equal(JSON.parse(gh.files.get('release/latest.json').content).version, '8.0.41');
});

test('a wrong token or a token without write permission is explained clearly', async () => {
  const gh = fakeGithub();
  await assert.rejects(createPublisher({ token: 'bad', fetchImpl: gh.fetchImpl, wait: async () => {} }).check(), /rejected/);
  const readOnly = fakeGithub({}, { push: false });
  await assert.rejects(createPublisher({ token: 'good', fetchImpl: readOnly.fetchImpl, wait: async () => {} }).check(), /Contents: Read and write/);
  assert.throws(() => createPublisher({}), /Setup-GitHub-Publish/);
});

test('a network failure is explained with its real cause and retried', async () => {
  const lines = [];
  let tries = 0;
  const failing = async () => { tries += 1; const error = new TypeError('fetch failed'); error.cause = { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }; throw error; };
  const publisher = createPublisher({ token: 'good', fetchImpl: failing, wait: async () => {}, retries: 2, log: (l) => lines.push(l) });
  await assert.rejects(publisher.check(), /UNABLE_TO_VERIFY_LEAF_SIGNATURE.*re-signing HTTPS/);
  assert.equal(tries, 2);
  assert.ok(lines.some((l) => /Network problem \(try 1\/2\)/.test(l)));
});

test('publishing through git pushes bundle, then latest.json, then installer, and removes old files', { skip: !require('node:child_process').spawnSync('git', ['--version']).status === 0 }, () => {
  const { spawnSync } = require('node:child_process');
  const { publishViaGit, findGit } = require('./publish-git.cjs');
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-gitremote-'));
  const bare = path.join(base, 'remote.git');
  const seed = path.join(base, 'seed');
  fs.mkdirSync(bare); git(bare, 'init', '-q', '--bare', '-b', 'main'); git(bare, 'config', 'uploadpack.allowFilter', 'true'); git(bare, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  fs.mkdirSync(path.join(seed, 'release'), { recursive: true }); fs.writeFileSync(path.join(seed, 'app.txt'), 'x'); fs.writeFileSync(path.join(seed, '.gitignore'), '*.exe\n*.fnupdate\n');
  fs.writeFileSync(path.join(seed, 'release', 'latest.json'), '{"version":"8.0.41"}');
  fs.writeFileSync(path.join(seed, 'release', 'FamilyNito-V8-Setup-8.0.41.exe'), 'old');
  fs.writeFileSync(path.join(seed, 'release', 'FamilyNito-V8-8.0.41.fnupdate'), 'old');
  fs.writeFileSync(path.join(seed, 'release', 'SHA256SUMS-8.0.41.txt'), 'old');
  fs.writeFileSync(path.join(seed, 'release', 'README-8.0.41.md'), 'keep');
  git(seed, 'init', '-q', '-b', 'main'); git(seed, 'add', '-A');
  git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed'); git(seed, 'push', '-q', bare, 'main');
  const { dir, publicPem } = releaseFolder('8.0.42');
  const prepared = prepareRelease(dir, '8.0.42', publicPem);
  const lines = [];
  publishViaGit({ git: 'git', token: 'secret-token', releaseDir: dir, version: '8.0.42', files: prepared.files, manifest: prepared.manifest, log: (l) => lines.push(l), url: `file://${bare}`, tmpRoot: base });
  const log = git(bare, 'log', '--format=%s', 'main').stdout.trim().split('\n');
  assert.deepEqual(log.slice(0, 3), ['Release 8.0.42: installer', 'Release 8.0.42: latest.json', 'Release 8.0.42: update bundle']);
  const tree = git(bare, 'ls-tree', '-r', '--name-only', 'main').stdout.trim().split('\n');
  assert.ok(tree.includes('release/FamilyNito-V8-8.0.42.fnupdate') && tree.includes('release/FamilyNito-V8-Setup-8.0.42.exe') && tree.includes('release/README-8.0.41.md') && tree.includes('app.txt'));
  assert.ok(!tree.some((n) => /8\.0\.41\.(fnupdate|txt)$/.test(n) && !/README/.test(n)) && !tree.includes('release/FamilyNito-V8-Setup-8.0.41.exe'));
  assert.equal(JSON.parse(git(bare, 'show', 'main:release/latest.json').stdout).version, '8.0.42');
  assert.ok(!lines.join('\n').includes('secret-token'));
  assert.equal(findGit({ FN_GIT: 'C:\\x\\git.exe' }), 'C:\\x\\git.exe');
  assert.equal(findGit({ LOCALAPPDATA: 'L', PATH: '' }, (f) => f === path.join('L', 'GitHubDesktop', 'app-4.0.1', 'resources', 'app', 'git', 'cmd', 'git.exe'), () => ['app-4.0.0', 'app-4.0.1']), path.join('L', 'GitHubDesktop', 'app-4.0.1', 'resources', 'app', 'git', 'cmd', 'git.exe'));
});

test('a push that keeps failing is sent in resumable pieces and continues after a drop', () => {
  const { spawnSync } = require('node:child_process');
  const { publishViaGit } = require('./publish-git.cjs');
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-gitresume-'));
  const bare = path.join(base, 'remote.git');
  fs.mkdirSync(bare); git(bare, 'init', '-q', '--bare', '-b', 'main'); git(bare, 'config', 'uploadpack.allowFilter', 'true'); git(bare, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const seed = path.join(base, 'seed'); fs.mkdirSync(path.join(seed, 'release'), { recursive: true });
  fs.writeFileSync(path.join(seed, '.gitignore'), '*.exe\n*.fnupdate\n'); fs.writeFileSync(path.join(seed, 'release', 'latest.json'), '{"version":"8.0.41"}');
  git(seed, 'init', '-q', '-b', 'main'); git(seed, 'add', '-A'); git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'seed'); git(seed, 'push', '-q', bare, 'main');
  // the "network": rejects the first push, and the 3rd one (a retry inside the pieces)
  const counter = path.join(base, 'count');
  fs.writeFileSync(path.join(bare, 'hooks', 'pre-receive'), `#!/bin/sh\nn=$(cat "${counter.replace(/\\/g, '/')}" 2>/dev/null || echo 0)\nn=$((n+1))\necho $n > "${counter.replace(/\\/g, '/')}"\nif [ $n -eq 1 ] || [ $n -eq 3 ]; then echo "simulated drop" >&2; exit 1; fi\nexit 0\n`, { mode: 0o755 });
  const { dir, publicPem, bundle } = releaseFolder('8.0.42');
  // make the bundle big enough to need several pieces (the signature is not re-checked here)
  const big = Buffer.concat([bundle, require('node:crypto').randomBytes(60000)]);
  const files = [[`FamilyNito-V8-8.0.42.fnupdate`, big], ['FamilyNito-V8-Setup-8.0.42.exe', fakeInstaller(3)]];
  const lines = [];
  publishViaGit({ git: 'git', releaseDir: dir, version: '8.0.42', files, manifest: Buffer.from('{"version":"8.0.42"}'), log: (l) => lines.push(l), url: `file://${bare}`, tmpRoot: base, smallLimit: 1000, firstPiece: 20000, retryWaitMs: 10 });
  assert.ok(lines.some((l) => /Switching to resumable pieces/.test(l)));
  const names = git(bare, 'log', '--format=%s', 'main').stdout;
  assert.match(names, /update bundle \(\d+\/\d+ MB\)/);
  const remoteBundle = spawnSync('git', ['show', 'main:release/FamilyNito-V8-8.0.42.fnupdate'], { cwd: bare, maxBuffer: 1e8 }).stdout;
  assert.ok(remoteBundle.equals(big));
  assert.equal(JSON.parse(git(bare, 'show', 'main:release/latest.json').stdout).version, '8.0.42');
  assert.ok(lines.some((l) => /Push failed/.test(l)));
  const tree = git(bare, 'ls-tree', '-r', '--name-only', 'main').stdout;
  assert.ok(!/_upload/.test(tree), 'the side copy used for the pieces is removed at the end');
  assert.match(git(bare, 'log', '--format=%s', 'main').stdout, /update bundle \(done\)/);
});

test('by default the big installer is not uploaded again (updates only need the bundle)', () => {
  const { dir, publicPem } = releaseFolder();
  const withIt = prepareRelease(dir, '8.0.42', publicPem, true);
  const without = prepareRelease(dir, '8.0.42', publicPem, false);
  assert.ok(withIt.files.some(([n]) => /Setup-.*\.exe$/.test(n)));
  assert.ok(!without.files.some(([n]) => /\.exe$/.test(n)), 'no installer in the upload list');
  assert.ok(without.files.some(([n]) => /\.fnupdate$/.test(n)));
  assert.doesNotMatch(without.sums.toString(), /Setup/);
});

test('a light update package (separate small exe inside the signed bundle) is accepted, and a mismatch is refused', () => {
  const { dir, publicPem, privatePem } = releaseFolder();
  const slim = fakeInstaller(5);   // different bytes from the full installer, like the real light installer
  fs.writeFileSync(path.join(dir, 'FamilyNito-V8-8.0.42.fnupdate'), createUpdate(slim, '8.0.42', privatePem));
  const bundle = fs.readFileSync(path.join(dir, 'FamilyNito-V8-8.0.42.fnupdate'));
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ version: '8.0.42', file: 'https://raw.githubusercontent.com/NATHEERALI2025/FamilyNito/main/release/FamilyNito-V8-8.0.42.fnupdate', sha256: sha(bundle), size: bundle.length, notes: 'x', publishedAt: '2026-12-19T00:00:00Z' }));
  assert.throws(() => prepareRelease(dir, '8.0.42', publicPem, false), /differs/, 'without the light exe file the bundle does not match the full installer');
  fs.writeFileSync(path.join(dir, 'FamilyNito-V8-Update-8.0.42.exe'), slim);
  const ok = prepareRelease(dir, '8.0.42', publicPem, false);
  assert.ok(ok.files.some(([n]) => n.endsWith('.fnupdate')));
  assert.ok(!ok.files.some(([n]) => /\.exe$/.test(n)));
});
