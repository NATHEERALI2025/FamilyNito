'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const CHECK_ERRORS = new Set(['identityMismatch', 'loginFailed', 'unavailable', 'invalidInput']);
const STEP = /^[A-Za-z0-9:._ -]{1,60}$/;

// Only short status/count markers from the connector are kept, so the report can be shown or photographed safely.
function safeSteps(steps) {
  return Array.isArray(steps) ? steps.filter((step) => typeof step === 'string' && STEP.test(step)).slice(0, 24) : [];
}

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
          return resolve({ ok: true, model, deviceCount: result.deviceCount, steps: safeSteps(result.steps) });
        }
        if (result?.ok === false && CHECK_ERRORS.has(result.code)) {
          return resolve({ ok: false, code: result.code, steps: safeSteps(result.steps) });
        }
      } catch { /* A partial or invalid worker response cannot confirm the router. */ }
      resolve({ ok: false, code: 'unavailable' });
    });
    child.stdin.on('error', (error) => {
      if (error.code !== 'EPIPE') child.kill();
    });
    child.stdin.end(JSON.stringify({ address, model, localAddress, username, password }) + '\n', 'utf8');
  });
}

module.exports = { createRouterVerifier, safeSteps };
