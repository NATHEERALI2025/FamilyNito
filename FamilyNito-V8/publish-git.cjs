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

function publishViaGit({ git, token, releaseDir, version, files, manifest, log = () => {}, url = REPO_URL, branch = 'main', tmpRoot = os.tmpdir() }) {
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
  const run = (args, { show = false } = {}) => {
    const result = spawnSync(git, ['-c', 'user.name=FamilyNito Publisher', '-c', 'user.email=publisher@users.noreply.github.com', ...args], { cwd: work, env, encoding: 'utf8', stdio: show ? ['ignore', 'inherit', 'inherit'] : 'pipe', maxBuffer: 64 * 1024 * 1024 });
    if (result.error) throw new Error(`git could not start: ${result.error.message}`);
    if (result.status !== 0) {
      const text = String(result.stderr || '').replace(/Basic [A-Za-z0-9+/=]+/g, 'Basic ***').trim().slice(-300);
      throw new Error(`git ${args[0]} failed${text ? `: ${text}` : ' (see the message above)'}`);
    }
    return String(result.stdout || '');
  };
  const rel = (name) => path.join(work, 'release', name);
  const push = (message) => {
    run(['add', '-f', '-A', 'release']); // -f: the repo .gitignore hides *.exe and *.fnupdate
    if (!run(['status', '--porcelain']).trim()) return;
    run(['commit', '-q', '-m', message]);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try { log(`Pushing to GitHub (try ${attempt}/3): ${message}`); run(['push', '--progress', 'origin', `HEAD:${branch}`], { show: true }); return; }
      catch (error) {
        if (attempt === 3) throw error;
        log(`Push failed: ${error.message}`);
        run(['fetch', '-q', '--depth', '1', 'origin', branch]);
        run(['rebase', 'FETCH_HEAD']);
      }
    }
  };
  try {
    log('Preparing a local copy of the repository (release folder only)...');
    run(['init', '-q']);
    run(['remote', 'add', 'origin', url]);
    run(['sparse-checkout', 'init', '--cone']);
    run(['sparse-checkout', 'set', 'release']);
    run(['fetch', '-q', '--depth', '1', 'origin', branch]);
    run(['checkout', '-q', '-B', branch, 'FETCH_HEAD']);
    fs.mkdirSync(path.join(work, 'release'), { recursive: true });
    const bundleName = `FamilyNito-V8-${version}.fnupdate`;
    const installerName = `FamilyNito-V8-Setup-${version}.exe`;
    const byName = new Map(files);
    // 1) the update bundle (what the app downloads) + checksums + notes
    for (const [name, buffer] of files) if (name !== installerName) fs.writeFileSync(rel(name), buffer);
    push(`Release ${version}: update bundle`);
    // 2) latest.json goes live, old bundles/checksums disappear
    fs.writeFileSync(rel('latest.json'), manifest);
    for (const name of fs.readdirSync(path.join(work, 'release'))) if (OLD.test(name) && !byName.has(name) && !/\.exe$/.test(name)) fs.rmSync(rel(name));
    push(`Release ${version}: latest.json`);
    // 3) the full installer (for new computers) replaces the old one
    for (const name of fs.readdirSync(path.join(work, 'release'))) if (/^FamilyNito-V8-Setup-.*\.exe$/.test(name) && name !== installerName) fs.rmSync(rel(name));
    fs.writeFileSync(rel(installerName), byName.get(installerName));
    push(`Release ${version}: installer`);
    log(`GIT PUBLISH DONE: ${bundleName}`);
    return true;
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* temp folder, harmless */ }
  }
}

module.exports = { findGit, publishViaGit, REPO_URL };
