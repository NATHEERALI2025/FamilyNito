'use strict';

const fs = require('node:fs');
const { createPublicKey, generateKeyPairSync } = require('node:crypto');
const { createUpdate, readBounded } = require('./update-package.cjs');

const [action, installer, version, destination] = process.argv.slice(2);
if (action === 'generate') {
  const pair = generateKeyPairSync('ed25519');
  process.stdout.write(pair.privateKey.export({ format: 'pem', type: 'pkcs8' }));
} else if (action === 'public') {
  process.stdout.write(createPublicKey(fs.readFileSync(0)).export({ format: 'pem', type: 'spki' }));
} else if (action === 'sign' && installer && version && destination) {
  const signed = createUpdate(readBounded(installer), version, fs.readFileSync(0));
  fs.writeFileSync(destination, signed, { flag: 'wx' });
} else {
  throw new Error('Use generate, public, or sign <installer.exe> <version> <update.fnupdate>.');
}
