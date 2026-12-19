'use strict';
// Publishes a signed FamilyNito release to GitHub (used by Build-Hybrid.ps1 after the build).
// Order matters: installer + update bundle first, latest.json LAST, so nobody ever sees a half-published release.
// Messages are English on purpose: the Windows console cannot display Arabic correctly.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { verifyUpdate } = require('./update-package.cjs');

const REPO = 'NATHEERALI2025/FamilyNito';
const BRANCH = 'main';
const MAX_FILE = 95 * 1024 * 1024; // GitHub Contents API limit is 100 MB

function sha256(buffer) { return createHash('sha256').update(buffer).digest('hex'); }

// "fetch failed" alone says nothing: add the real cause (certificate, DNS, reset, timeout...).
function explain(error) {
  const cause = error && error.cause;
  const code = (cause && (cause.code || cause.message)) || error.code || '';
  let hint = '';
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ISSUER/i.test(code)) hint = ' (a network filter/antivirus is re-signing HTTPS traffic)';
  else if (/ENOTFOUND|EAI_AGAIN/i.test(code)) hint = ' (DNS cannot resolve api.github.com)';
  else if (/ECONNRESET|EPIPE|UND_ERR_SOCKET|UND_ERR_CLOSED/i.test(code)) hint = ' (the connection was cut during upload; slow or unstable upload)';
  else if (/ETIMEDOUT|ECONNREFUSED|TIMEOUT|UND_ERR_CONNECT/i.test(code)) hint = ' (cannot reach GitHub; firewall or proxy?)';
  return `${error.message}${code ? ` [${code}]` : ''}${hint}`;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createPublisher({ token, api = 'https://api.github.com', raw = 'https://raw.githubusercontent.com', fetchImpl = fetch, log = () => {}, wait = sleep, retries = 4 } = {}) {
  if (!token) throw new Error('No GitHub token. Run Setup-GitHub-Publish.cmd once.');
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'FamilyNito-Publisher', 'X-GitHub-Api-Version': '2022-11-28' };

  async function call(method, url, body) {
    let last;
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      try {
        const response = await fetchImpl(url, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body ? JSON.stringify(body) : undefined });
        if (response.status >= 500 || response.status === 429) { last = new Error(`GitHub answered ${response.status}`); await wait(1500 * attempt); continue; }
        return response;
      } catch (error) { last = error; log(`Network problem (try ${attempt}/${retries}): ${explain(error)}`); await wait(3000 * attempt); }
    }
    throw new Error(last ? explain(last) : 'GitHub request failed');
  }

  async function check() {
    const response = await call('GET', `${api}/repos/${REPO}`);
    if (response.status === 401) throw new Error('The GitHub token was rejected (expired or wrong). Run Setup-GitHub-Publish.cmd again.');
    if (response.status === 404) throw new Error('The token cannot see the FamilyNito repository. Create the token for that repository only.');
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const data = await response.json();
    if (data.permissions && data.permissions.push === false) throw new Error('The token has no write permission. It needs Contents: Read and write.');
    return true;
  }

  async function shaOf(file) {
    const response = await call('GET', `${api}/repos/${REPO}/contents/${file}?ref=${BRANCH}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Could not read ${file} (${response.status})`);
    const data = await response.json();
    return Array.isArray(data) ? null : data.sha;
  }

  async function put(file, buffer, message) {
    if (buffer.length > MAX_FILE) throw new Error(`${file} is too large for the GitHub API.`);
    log(`Uploading ${file} (${(buffer.length / 1048576).toFixed(1)} MB)...`);
    const sha = await shaOf(file);
    const body = { message, content: buffer.toString('base64'), branch: BRANCH };
    if (sha) body.sha = sha;
    const response = await call('PUT', `${api}/repos/${REPO}/contents/${file}`, body);
    if (!response.ok) throw new Error(`Upload of ${file} failed (${response.status}) ${(await response.text()).slice(0, 200)}`);
    log(`UPLOADED ${file}`);
  }

  async function listRelease() {
    const response = await call('GET', `${api}/repos/${REPO}/contents/release?ref=${BRANCH}`);
    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data) ? data : [];
  }

  async function remove(file, sha, message) {
    const response = await call('DELETE', `${api}/repos/${REPO}/contents/${file}`, { message, sha, branch: BRANCH });
    if (!response.ok && response.status !== 404) throw new Error(`Could not delete ${file} (${response.status})`);
    log(`REMOVED ${file}`);
  }

  async function waitLive(version, size) {
    for (let attempt = 1; attempt <= 24; attempt += 1) {
      try {
        const latest = await fetchImpl(`${raw}/${REPO}/${BRANCH}/release/latest.json?t=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'FamilyNito-Publisher' } });
        if (latest.ok && JSON.parse(await latest.text()).version === version) {
          const head = await fetchImpl(`${raw}/${REPO}/${BRANCH}/release/FamilyNito-V8-${version}.fnupdate`, { method: 'HEAD', headers: { 'User-Agent': 'FamilyNito-Publisher' } });
          if (head.ok && Number(head.headers.get('content-length')) === size) return true;
        }
      } catch { /* try again */ }
      await wait(5000);
    }
    return false;
  }

  return { check, put, shaOf, listRelease, remove, waitLive };
}

// Reads the local release folder and refuses anything that is not a consistent, correctly signed release.
function prepareRelease(releaseDir, version, publicKeyPem, withInstaller = process.env.FN_PUBLISH_INSTALLER === '1') {
  const names = {
    installer: `FamilyNito-V8-Setup-${version}.exe`,
    bundle: `FamilyNito-V8-${version}.fnupdate`,
    readme: `README-${version}.md`,
  };
  const read = (name) => fs.readFileSync(path.join(releaseDir, name));
  const updateExeName = `FamilyNito-V8-Update-${version}.exe`;   // light update package (no Node.js / router tools)
  const hasUpdateExe = fs.existsSync(path.join(releaseDir, updateExeName));
  const installer = withInstaller || !hasUpdateExe ? read(names.installer) : null;
  const bundle = read(names.bundle);
  const manifestBuffer = read('latest.json');
  const manifest = JSON.parse(manifestBuffer.toString('utf8').replace(/^\uFEFF/, ''));
  if (manifest.version !== version) throw new Error(`latest.json is for ${manifest.version}, not ${version}.`);
  if (manifest.sha256 !== sha256(bundle) || manifest.size !== bundle.length) throw new Error('latest.json does not match the update bundle.');
  if (typeof manifest.file !== 'string' || !manifest.file.endsWith(`/release/${names.bundle}`)) throw new Error('latest.json points to a different file.');
  const verified = verifyUpdate(bundle, publicKeyPem, '8.0.0');
  if (verified.version !== version) throw new Error('The signed bundle is for a different version.');
  const expected = hasUpdateExe ? read(updateExeName) : installer;
  if (sha256(verified.installer) !== sha256(expected)) throw new Error('The installer inside the signed bundle differs from the installer file.');
  // The installer is only for brand-new computers and is as big as the update itself, so by default it is NOT uploaded
  // again (halves the upload time). FN_PUBLISH_INSTALLER=1 uploads it too.
  const sums = Buffer.from(`${withInstaller ? `${sha256(installer)}  ${names.installer}\n` : ''}${sha256(bundle)}  ${names.bundle}\n`, 'utf8');
  const files = [
    ...(withInstaller ? [[names.installer, installer]] : []), [names.bundle, bundle], [`SHA256SUMS-${version}.txt`, sums],
  ];
  if (fs.existsSync(path.join(releaseDir, names.readme))) files.push([names.readme, read(names.readme)]);
  return { files, manifest: manifestBuffer, bundleSize: bundle.length, sums };
}

async function publish({ releaseDir, version, publicKeyPem, publisher, log = () => {}, viaGit = null }) {
  const prepared = prepareRelease(releaseDir, version, publicKeyPem);
  log('Release files verified (hash + signature).');
  await publisher.check();
  log('GitHub token OK (write access confirmed).');
  if (viaGit) {
    try {
      viaGit({ files: prepared.files, manifest: prepared.manifest });
      return { live: await publisher.waitLive(version, prepared.bundleSize) };
    } catch (error) { log(`git publishing failed (${error.message}); trying the GitHub API instead...`); }
  }
  for (const [name, buffer] of prepared.files) await publisher.put(`release/${name}`, buffer, `Release ${version}: ${name}`);
  await publisher.put('release/latest.json', prepared.manifest, `Release ${version}: latest.json`);
  // Clean old installers/bundles/checksums (keep the new version and all READMEs).
  const keep = new Set(prepared.files.map(([name]) => name).concat('latest.json'));
  for (const entry of await publisher.listRelease()) {
    const old = /^(FamilyNito-V8-Setup-.*\.exe|FamilyNito-V8-[0-9].*\.fnupdate|SHA256SUMS-.*\.txt)$/.test(entry.name) && (prepared.files.some(([n]) => /\.exe$/.test(n)) || !/\.exe$/.test(entry.name));
    if (old && !keep.has(entry.name)) {
      try { await publisher.remove(`release/${entry.name}`, entry.sha, `Remove old release file ${entry.name}`); } catch (error) { log(`Could not remove ${entry.name}: ${error.message}`); }
    }
  }
  const live = await publisher.waitLive(version, prepared.bundleSize);
  return { live };
}

module.exports = { createPublisher, prepareRelease, publish, REPO };

if (require.main === module) {
  const releaseDir = process.argv[2];
  const version = process.argv[3];
  const log = (line) => console.log(line);
  (async () => {
    if (!releaseDir || !/^8\.\d+\.\d+$/.test(version || '')) throw new Error('Usage: node publish-github.cjs <release-dir> <version>');
    const publicKeyPem = fs.readFileSync(path.join(__dirname, 'update-public.pem'), 'utf8');
    const publisher = createPublisher({
      token: process.env.FN_GITHUB_TOKEN, api: process.env.FN_GITHUB_API || undefined, raw: process.env.FN_GITHUB_RAW || undefined, log,
    });
    const { findGit, publishViaGit } = require('./publish-git.cjs');
    const git = process.env.FN_TRANSPORT === 'api' ? null : findGit();
    if (git) log(`Using git for the upload: ${git}`); else log('git not found; using the GitHub API.');
    const viaGit = git ? ({ files, manifest }) => publishViaGit({ git, token: process.env.FN_GITHUB_TOKEN, releaseDir, version, files, manifest, log, url: process.env.FN_GIT_URL || undefined }) : null;
    const result = await publish({ releaseDir, version, publicKeyPem, publisher, log, viaGit });
    console.log(result.live ? `PUBLISHED: ${version} is live on GitHub.` : `PUBLISHED: ${version} uploaded; GitHub is still refreshing its cache (it will appear within minutes).`);
  })().catch((error) => { console.error(`PUBLISH FAILED: ${error.message}`); process.exit(1); });
}
