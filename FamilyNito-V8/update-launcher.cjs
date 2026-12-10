'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { verifyUpdate, compareVersions, readBounded } = require('./update-package.cjs');

function installedFloor(program) {
  const parent = path.dirname(program);
  let version = require(path.join(program, 'package.json')).version;
  for (const directory of fs.readdirSync(parent, { withFileTypes: true })) {
    if (!directory.isDirectory() || !/^V8-[A-F0-9]{16}$/.test(directory.name)) continue;
    try {
      const file = path.join(parent, directory.name, 'package.json');
      const installed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (installed.name === 'familynito-v8' && compareVersions(installed.version, version) > 0) version = installed.version;
    } catch { /* Unrecognized directory. */ }
  }
  return version;
}

function applyUpdate(file) {
  if (!file) throw new Error('اختر ملف تحديث FamilyNito الموقّع.');
  const pub = fs.readFileSync(path.join(__dirname, 'update-public.pem'));
  const result = verifyUpdate(readBounded(file), pub, installedFloor(__dirname));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'family-nito-verified-update-'));
  const installer = path.join(temp, 'FamilyNito-Setup.exe');
  try {
    fs.writeFileSync(installer, result.installer, { flag: 'wx' });
    process.stdout.write(`تم التحقق من توقيع FamilyNito ${result.version}.\n`);
    const installed = spawnSync(installer, [], { windowsHide: false, stdio: 'ignore' });
    if (installed.error || installed.status !== 0) throw new Error('تم التحقق من التحديث، وتعذر اكتمال التثبيت.');
  } finally {
    if (fs.existsSync(installer)) fs.unlinkSync(installer);
    fs.rmdirSync(temp);
  }
}

if (require.main === module) {
  try { applyUpdate(process.argv[2]); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
