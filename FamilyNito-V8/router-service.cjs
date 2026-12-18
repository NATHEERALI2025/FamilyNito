'use strict';

const { spawn } = require('node:child_process');
const { createCipheriv, createDecipheriv, hkdfSync, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const { isIPv4 } = require('node:net');
const { networkInterfaces } = require('node:os');
const path = require('node:path');
const { createGateway: defaultGateway, normalizeMac } = require('./gateway.cjs');
const { identifyRouter } = require('./router-catalog.cjs');

const MODELS = new Set(['B315s-936', 'H138-380', 'B535-932a', 'HUAWEI-LTE', 'WS7100 V2']);
const ERRORS = new Set(['invalidInput', 'identityMismatch', 'loginFailed', 'unavailable']);
const CONTEXT = Buffer.from('FamilyNito managed Huawei connector configuration v1');
const MAX_CONFIG_BYTES = 8192;
const MAX_READY_LENGTH = 2048;
const START_LIMIT = 25000;
const STOP_LIMIT = 3000;

function failure(code = 'unavailable') {
  const safeCode = ERRORS.has(code) ? code : 'unavailable';
  return Object.assign(new Error(safeCode), { code: safeCode });
}

function encode(config, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce).setAAD(CONTEXT);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);
  return ['v1', nonce, cipher.getAuthTag(), encrypted].map((part) => (
    typeof part === 'string' ? part : part.toString('base64url')
  )).join('.');
}

function decode(value, key) {
  if (!/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/u.test(value)) throw failure();
  const [nonce, tag, ciphertext] = value.split('.').slice(1).map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, nonce).setAAD(CONTEXT).setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8'));
}

function ownMac(localAddress, interfaces) {
  const matches = new Set(Object.values(interfaces() || {}).flat().filter((entry) => (
    entry && entry.address === localAddress && !entry.internal
  )).map((entry) => normalizeMac(entry.mac)));
  return matches.size === 1 ? matches.values().next().value : null;
}

function saveConfig(filename, file, config, key) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  let created = false;
  try {
    const descriptor = fs.openSync(file, 'wx', 0o600);
    created = true;
    try {
      fs.writeFileSync(descriptor, encode(config, key));
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    fs.renameSync(file, filename);
  } finally {
    if (created) {
      try { fs.unlinkSync(file); } catch { /* The temporary file may already be renamed. */ }
    }
  }
}

function startWorker(python, script, cwd, input) {
  const child = spawn(python, ['-B', script], {
    cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const gone = Promise.withResolvers();
  const startup = Promise.withResolvers();
  const worker = { ready: startup.promise, gone: gone.promise, exited: false, stop };
  let shutdown;
  let partial = '';
  const deadline = setTimeout(() => startup.reject(failure()), START_LIMIT);

  function exited() {
    worker.exited = true;
    clearTimeout(deadline);
    startup.reject(failure());
    gone.resolve();
  }

  function stop() {
    if (!shutdown) shutdown = new Promise((resolve) => {
      clearTimeout(deadline);
      startup.reject(failure());
      if (worker.exited) return resolve();
      if (!child.stdin.destroyed) child.stdin.end();
      const killTimer = setTimeout(() => {
        try { child.kill(); } catch { /* The worker may already be exiting. */ }
      }, STOP_LIMIT);
      const finishTimer = setTimeout(resolve, STOP_LIMIT + 1000);
      gone.promise.then(() => {
        clearTimeout(killTimer);
        clearTimeout(finishTimer);
        resolve();
      });
    });
    return shutdown;
  }

  child.once('error', exited);
  child.once('close', exited);
  child.stdin.on('error', () => startup.reject(failure()));
  child.stdout.setEncoding('utf8');
  child.stdout.on('error', () => startup.reject(failure()));
  child.stdout.on('data', function onData(chunk) {
    const newline = chunk.indexOf('\n');
    partial += newline === -1 ? chunk : chunk.slice(0, newline);
    if (newline === -1 && partial.length <= MAX_READY_LENGTH) return;
    child.stdout.removeListener('data', onData);
    child.stdout.resume();
    clearTimeout(deadline);
    try {
      if (partial.length > MAX_READY_LENGTH) throw failure();
      const reply = JSON.parse(partial);
      if (reply?.ok === false) throw failure(reply.code);
      if (reply?.ok !== true || !Number.isInteger(reply.port) || reply.port < 1024 || reply.port > 65535) throw failure();
      if (reply.model !== input.model) throw failure('identityMismatch');
      startup.resolve(reply.port);
    } catch (error) {
      startup.reject(failure(error?.code));
    } finally { partial = ''; }
  });
  child.stdin.write(`${JSON.stringify(input)}\n`, 'utf8');
  return worker;
}

function createRouterService(directory, storageKey, validateTarget, {
  root = path.join(__dirname, 'router-auth', 'python'),
  interfaces = networkInterfaces,
  createGateway = defaultGateway,
} = {}) {
  const runtime = path.resolve(root);
  const python = path.join(runtime, 'python.exe');
  const script = path.join(runtime, 'familynito_huawei_service.py');
  if (!fs.existsSync(python) || !fs.existsSync(script)) return null;

  const base = path.resolve(directory, 'managed-router');
  const configFile = path.join(base, 'configuration');
  const key = Buffer.from(hkdfSync('sha256', storageKey, Buffer.alloc(0), CONTEXT, 32));
  const workers = new Set();
  let pending = null;
  let active = null;
  let closing = false;

  function configured() { return fs.existsSync(configFile); }

  function readConfig() {
    try {
      if (fs.statSync(configFile).size > MAX_CONFIG_BYTES) throw failure();
      return decode(fs.readFileSync(configFile, 'utf8'), key);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw failure();
    }
  }

  async function start(input, authorize, restoring) {
    if (closing || pending) throw failure();
    const target = validateTarget(input);
    if (!target || !isIPv4(target.address) || !isIPv4(target.localAddress) || !MODELS.has(target.model)) {
      throw failure('invalidInput');
    }
    const protectedMac = ownMac(target.localAddress, interfaces);
    if (!protectedMac || (restoring && input.protectedMac !== protectedMac)) throw failure('invalidInput');
    const { username, password } = input;
    if (typeof username !== 'string' || !username.trim() || username.trim().length > 64
      || typeof password !== 'string' || !password || password.length > 256
      || /[\u0000-\u001f\u007f]/u.test(`${username}${password}`)) throw failure('invalidInput');

    const cancel = Promise.withResolvers();
    pending = { cancel };
    let worker;
    let committed = false;
    try {
      const config = { address: target.address, model: target.model, protectedMac, username: username.trim(), password };
      const inventoryId = restoring ? (/^[a-f0-9]{32}$/.test(input.inventoryId) ? input.inventoryId : null)
        : randomBytes(16).toString('hex');
      const token = randomBytes(32).toString('base64url');
      const stateDirectory = path.join(base, `${target.model}-${target.address}`);
      fs.mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
      worker = startWorker(python, script, runtime, { ...config, localAddress: target.localAddress, token, stateDirectory });
      workers.add(worker);
      worker.gone.then(() => workers.delete(worker));
      const disconnected = Promise.race([cancel.promise, worker.gone]).then(() => { throw failure(); });
      const port = await Promise.race([worker.ready, disconnected]);
      const gateway = createGateway({ url: `http://127.0.0.1:${port}`, password: token,
        protectedMacs: [protectedMac], managed: true });
      const report = await Promise.race([gateway.read(), disconnected]);
      if (!report?.ready) throw failure();
      const identity = identifyRouter(report.router?.model);
      if (report.router?.host !== target.address || identity.confidence !== 'exact' || identity.model !== target.model) {
        throw failure('identityMismatch');
      }
      if (!await Promise.race([authorize(), disconnected]) || closing || worker.exited) throw failure();
      if (!restoring) saveConfig(configFile, `${configFile}.${randomBytes(12).toString('hex')}.tmp`, { ...config, inventoryId }, key);
      const previous = active;
      active = worker;
      committed = true;
      if (previous) previous.stop();
      return { gateway, report, inventoryId, localAddress: target.localAddress };
    } catch (error) {
      throw failure(error?.code);
    } finally {
      if (worker && !committed) await worker.stop();
      pending = null;
    }
  }

  async function restore() {
    const config = readConfig();
    return config ? start(config, () => true, true) : null;
  }

  async function close() {
    closing = true;
    pending?.cancel.resolve();
    await Promise.all([...workers].map((worker) => worker.stop()));
    active = null;
  }

  return { connect: (input, stillAuthorized = () => true) => start(input, stillAuthorized, false), restore, close, configured };
}

module.exports = { createRouterService };
