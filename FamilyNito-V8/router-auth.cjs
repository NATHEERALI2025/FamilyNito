'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const CHECK_ERRORS = new Set(['identityMismatch', 'loginFailed', 'unavailable', 'invalidInput']);

function createRouterVerifier(root = path.join(__dirname, 'router-auth', 'python')) {
  const python = path.join(root, 'python.exe');
  const script = path.join(root, 'familynito_router_check.py');
  if (!fs.existsSync(python) || !fs.existsSync(script)) return null;

  return ({ address, model, localAddress, username, password }) => new Promise((resolve) => {
    const child = execFile(python, ['-B', script], {
      windowsHide: true, cwd: root, timeout: 24_000, maxBuffer: 8192, encoding: 'utf8',
    }, (error, output) => {
      if (error) return resolve({ ok: false, code: 'unavailable' });
      try {
        const result = JSON.parse(output);
        if (result?.ok === true && result.model === model && Number.isInteger(result.deviceCount)
          && result.deviceCount >= 0 && result.deviceCount <= 4096) {
          return resolve({ ok: true, model, deviceCount: result.deviceCount });
        }
        if (result?.ok === false && CHECK_ERRORS.has(result.code)) return resolve({ ok: false, code: result.code });
      } catch { /* A partial or invalid worker response cannot confirm the router. */ }
      resolve({ ok: false, code: 'unavailable' });
    });
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') child.kill();
    });
    child.stdin.end(JSON.stringify({ address, model, localAddress, username, password }) + '\n', 'utf8');
  });
}

module.exports = { createRouterVerifier };
