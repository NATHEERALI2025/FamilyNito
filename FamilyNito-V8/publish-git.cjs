'use strict';
// Publishes a verified release through the git command line (GitHub Desktop ships one).
// git sends big files in a resilient way, which works on networks that cut one huge API request.
// Order: update bundle first, latest.json second (so nobody sees a half-published release), installer last.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const REPO_URL = 'https://github.com/NATHEERALI2025/FamilyNito.git';
const OLD = /^(FamilyNito-V8-Setup-.*\.exe|FamilyNito-V8-[0-9].*\.fnupdate|SHA256SUMS-.*\.txt)$/;

function findGit(env = process.env, exists = fs.existsSync, list = (dir) => fs.readdirSync(dir)) {
  if (env.FN_GIT) return env.FN_GIT;
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) for (const name of ['git.exe', 'git']) { const file = path.join(dir, name); if (exists(file)) return file; }
  const local = env.LOCALAPPDATA;
  if (local) {
    try {
      const root = path.join(local, 'GitHubDesktop');
      for (const app of list(root).filter((n) => /^app-/.test(n)).sort().reverse()) {
        const file = path.join(root, app, 'resources', 'app', 'git', 'cmd', 'git.exe');
        if (exists(file)) return file;
      }
    } catch { /* not installed */ }
  }
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean)) {
    const file = path.join(base, 'Git', 'cmd', 'git.exe');
    if (exists(file)) return file;
  }
  return null;
}

function publishViaGit({ git, token, releaseDir, version, files, manifest, log = () => {}, url = REPO_URL, branch = 'main', tmpRoot = os.tmpdir(), smallLimit = 8 * 1048576, firstPiece = 10 * 1048576, retryWaitMs = 15000 }) {
  if (!git) throw new Error('git was not found.');
  const work = fs.mkdtempSync(path.join(tmpRoot, 'fn-publish-'));
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'http.postBuffer', GIT_CONFIG_VALUE_0: '524288000',
    GIT_CONFIG_KEY_1: 'http.lowSpeedLimit', GIT_CONFIG_VALUE_1: '0' };
  if (token) {
    env.GIT_CONFIG_COUNT = '3';
    env.GIT_CONFIG_KEY_2 = 'http.extraheader';
    env.GIT_CONFIG_VALUE_2 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  }
  const run = (args, { show = false, input, binary = false } = {}) => {
    const result = spawnSync(git, ['-c', 'diff.renames=false', '-c', 'user.name=FamilyNito Publisher', '-c', 'user.email=publisher@users.noreply.github.com', ...args], { cwd: work, env, encoding: binary ? 'buffer' : 'utf8', input, stdio: show ? ['ignore', 'inherit', 'inherit'] : 'pipe', maxBuffer: 256 * 1024 * 1024 });
    if (result.error) throw new Error(`git could not start: ${result.error.message}`);
    if (result.status !== 0) {
      const text = String(result.stderr || '').replace(/Basic [A-Za-z0-9+/=]+/g, 'Basic ***').trim().slice(-300);
      throw new Error(`git ${args[0]} failed${text ? `: ${text}` : ' (see the message above)'}`);
    }
    return binary ? result.stdout : String(result.stdout || '');
  };
  const rel = (name) => path.join(work, 'release', name);
  const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* ignore */ } };
  // Network steps (fetch...) are repeated until the internet answers: a cut connection must not end the publishing.
  const net = (args, what, tries = 40, binary = false) => {
    for (let attempt = 1; attempt <= tries; attempt += 1) {
      try { return run(args, { binary }); } catch (error) {
        if (attempt === tries) throw error;
        log(`${what} did not work (try ${attempt}/${tries}); waiting ${Math.round(retryWaitMs / 1000)}s...`);
        sleepSync(retryWaitMs);
      }
    }
    return '';
  };
  const fetchHead = () => net(['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', branch], 'Reading GitHub');
  // Nothing of the old release files is downloaded: git works on the file list only (partial clone, nothing checked out).
  const stage = (name) => run(['add', '--sparse', '-f', '--', `release/${name}`]);
  const unstage = (name) => run(['rm', '--cached', '--sparse', '-q', '--ignore-unmatch', '--', `release/${name}`]);
  // Names and object ids only (no sizes: sizes would make git download every old file).
  const remoteFiles = (dir = 'release/') => {
    const out = run(['ls-tree', 'FETCH_HEAD', '--', dir]);
    return out.split('\n').filter(Boolean).map((line) => { const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line); return m ? { oid: m[1], name: path.basename(m[2]) } : null; }).filter(Boolean);
  };
  // tries: how many times to attempt the push; waitMs: pause between attempts (the internet may come back).
  const push = (message, { tries = 3, waitMs = 0, thin = true } = {}) => {
    if (!run(['status', '--porcelain']).trim()) return;
    run(['commit', '-q', '-m', message]);
    for (let attempt = 1; attempt <= tries; attempt += 1) {
      try { log(`Pushing to GitHub (try ${attempt}/${tries}): ${message}`); run(['push', '--progress', ...(thin ? [] : ['--no-thin']), 'origin', `HEAD:${branch}`], { show: true }); return; }
      catch (error) {
        if (attempt === tries) throw error;
        log(`Push failed: ${error.message}${waitMs ? ` - waiting ${Math.round(waitMs / 1000)}s, it continues by itself when the internet is back` : ''}`);
        if (waitMs) sleepSync(waitMs);
        try { run(['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', branch]); run(['rebase', 'FETCH_HEAD']); } catch { /* still offline: try the push again */ }
      }
    }
  };
  // Big file: one push first (--no-thin: git then needs no old file from GitHub). If the connection cannot carry it,
  // send it in growing pieces to a side path (each push only transfers the new part, thanks to git deltas) and resume
  // where it stopped. The last step only renames the finished file into place: nothing big is sent again.
  const pushBig = (name, buffer, message, prepare) => {
    prepare();
    fs.mkdirSync(path.join(work, 'release'), { recursive: true });
    fs.writeFileSync(rel(name), buffer);
    stage(name);
    if (buffer.length < smallLimit) return push(message);
    try { return push(message, { tries: 1, thin: false }); } catch (error) { log(`One big push did not work (${error.message}). Switching to resumable pieces...`); }
    fetchHead();
    run(['reset', '-q', '--hard', 'FETCH_HEAD']);
    const side = `_upload/${name.endsWith('.exe') ? 'installer' : 'bundle'}.part`;
    fs.rmSync(rel(name), { force: true });
    let done = 0;
    const partial = remoteFiles('release/_upload/').find((f) => f.name === path.basename(side));
    if (partial) {
      // Only this one partly uploaded file is downloaded; it also becomes the base so that later pushes send just the new part.
      const have = net(['cat-file', 'blob', partial.oid], 'Getting the uploaded part', 40, true);
      if (have.length > 0 && have.length < buffer.length && have.equals(buffer.subarray(0, have.length))) { done = have.length; log(`Resuming ${name} from ${(done / 1048576).toFixed(1)} MB.`); }
    }
    prepare();
    fs.mkdirSync(path.join(work, 'release', '_upload'), { recursive: true });
    const sizes = [];
    for (let size = firstPiece; size < buffer.length; size = Math.floor(size * 1.45)) if (size > done) sizes.push(size);
    sizes.push(buffer.length);
    for (const size of sizes) {
      fs.writeFileSync(rel(side), buffer.subarray(0, size));
      stage(side);
      push(`${message} (${(size / 1048576).toFixed(0)}/${(buffer.length / 1048576).toFixed(0)} MB)`, { tries: 60, waitMs: retryWaitMs });
    }
    // finished: put the uploaded blob under its real name and drop the side copy (no data is sent)
    const oid = run(['hash-object', rel(side)]).trim();
    run(['update-index', '--add', '--cacheinfo', `100644,${oid},release/${name}`]);
    unstage(side);
    push(`${message} (done)`, { tries: 60, waitMs: retryWaitMs });
    fs.rmSync(rel(side), { force: true });
  };
  try {
    log('Preparing a local copy of the repository (file list only)...');
    run(['init', '-q']);
    run(['remote', 'add', 'origin', url]);
    run(['config', 'core.sparseCheckout', 'true']);
    run(['sparse-checkout', 'init', '--no-cone']);
    run(['sparse-checkout', 'set', '--no-cone', '/__nothing__']);
    fetchHead();
    run(['checkout', '-q', '-B', branch, 'FETCH_HEAD']);
    const bundleName = `FamilyNito-V8-${version}.fnupdate`;
    const installerName = `FamilyNito-V8-Setup-${version}.exe`;
    const byName = new Map(files);
    // 1) the update bundle (what the app downloads) + checksums + notes
    pushBig(bundleName, byName.get(bundleName), `Release ${version}: update bundle`, () => {
      fs.mkdirSync(path.join(work, 'release'), { recursive: true });
      for (const [name, buffer] of files) if (name !== installerName && name !== bundleName) { fs.writeFileSync(rel(name), buffer); stage(name); }
    });
    // 2) latest.json goes live, old bundles/checksums disappear
    fs.mkdirSync(path.join(work, 'release'), { recursive: true });
    fs.writeFileSync(rel('latest.json'), manifest);
    stage('latest.json');
    fetchHead();
    for (const f of remoteFiles()) if (OLD.test(f.name) && !byName.has(f.name) && !/\.exe$/.test(f.name)) unstage(f.name);
    push(`Release ${version}: latest.json`, { tries: 60, waitMs: retryWaitMs });
    // 3) the full installer (for new computers) replaces the old one
    if (byName.has(installerName)) pushBig(installerName, byName.get(installerName), `Release ${version}: installer`, () => {
      for (const f of remoteFiles()) if (/^FamilyNito-V8-Setup-.*\.exe$/.test(f.name) && f.name !== installerName) unstage(f.name);
    });
    else log('Installer not uploaded (updates do not need it; the previous installer stays for new computers).');
    log(`GIT PUBLISH DONE: ${bundleName}`);
    return true;
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* temp folder, harmless */ }
  }
}

module.exports = { findGit, publishViaGit, REPO_URL };
