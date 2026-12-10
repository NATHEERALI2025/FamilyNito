'use strict';

const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { Access } = require('./access.cjs');
const { Engine } = require('./engine.cjs');
const { FamilyCommunication } = require('./family-communication.cjs');
const { FamilyBackup } = require('./backup.cjs');

const TIME = Date.parse('2026-12-03T13:00:00Z');
const OWNER = { role: 'owner' };
const ROUTER = { model: 'Fixture legacy router', host: '192.0.2.10' };
const MAC = '02:00:00:00:88:01';
const PASSWORD = 'backup test password phrase';
const KEY = Buffer.alloc(32, 12);

function fixture(db) {
  const engine = new Engine(db);
  new Access(db, 'backup test owner password', KEY);
  const communication = new FamilyCommunication(db, KEY);
  db.exec(`CREATE TABLE IF NOT EXISTS access_notices(device_id INTEGER);
    CREATE TABLE IF NOT EXISTS notification_subscriptions(device_id INTEGER)`);
  return { engine, backup: new FamilyBackup(db, engine, communication) };
}

async function snapshot(f) {
  const person = f.engine.act('person.add', { n: 'فرد اختباري' }, OWNER, TIME).id;
  return { person, file: await f.backup.save(PASSWORD, TIME) };
}

function addManaged(engine, person, { managed = true, pending, router = ROUTER } = {}) {
  engine.act('device.add', { n: 'جهاز اختباري', p: person, mac: MAC }, OWNER, TIME);
  engine.observe([{ mac: MAC, canControl: true, paused: managed, explicitPaused: managed,
    router: JSON.stringify([ROUTER.model, ROUTER.host]) }], TIME);
  engine.transaction((state) => {
    Object.assign(state.observations[MAC], { managed, restorePaused: false,
      restoreRouter: router ? JSON.stringify([router.model, router.host]) : null,
      pendingLegacy: pending === undefined ? undefined : { paused: pending, assignmentVersion: 1 } });
  });
}

function connector() {
  let paused = true;
  const writes = [];
  const read = ({ router = ROUTER, ready = true, known = true, canControl = true, explicitPaused = paused } = {}) => ({
    router, ready, devices: [{ mac: MAC, known, canControl, currentPaused: paused, explicitPaused }],
  });
  return {
    read, writes,
    setObserved(value) { paused = value; },
    async setPaused(mac, desired) {
      writes.push({ mac, desired });
      paused = desired;
      return read();
    },
  };
}

test('an omitted managed device is repaired only upon matching router confirmation after backup review', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'familynito-backup-orphan-'));
  const filename = join(directory, 'test.sqlite');
  let db = new DatabaseSync(filename);
  t.after(() => {
    db?.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(filename + suffix, { force: true });
    rmdirSync(directory);
  });
  let f = fixture(db);
  const old = await snapshot(f);
  addManaged(f.engine, old.person);
  const fake = connector();
  assert.deepEqual(f.engine.legacyRestorePlan(TIME), [{ mac: MAC, paused: false }]);
  await f.backup.restore(old.file, PASSWORD, TIME + 1000);
  assert.equal(f.engine.read().devices.length, 0);
  assert.deepEqual(f.backup.cleanupIntents(fake.read()), []);
  assert.deepEqual(fake.writes, []);

  db.close();
  db = new DatabaseSync(filename);
  f = fixture(db);
  assert.deepEqual(f.backup.cleanupSummary(), [{ mac: MAC, paused: false, status: 'pending' }]);
  f.backup.resume();
  for (const mismatch of [{ router: { ...ROUTER, host: '192.0.2.11' } }, { canControl: false }, { known: false },
    { ready: false }, { explicitPaused: false }]) {
    assert.deepEqual(f.backup.cleanupIntents(fake.read(mismatch)), []);
  }
  const [intent] = f.backup.cleanupIntents(fake.read());
  assert.equal(intent.alreadyRestored, false);
  assert.equal(intent.paused, false);
  await fake.setPaused(intent.mac, intent.paused);
  const [verified] = f.backup.cleanupIntents(fake.read());
  assert.equal(verified.alreadyRestored, true);
  f.backup.confirmCleanup(verified);
  assert.deepEqual(fake.writes, [{ mac: MAC, desired: false }]);
  assert.deepEqual(f.backup.cleanupSummary(), []);
});

test('a re-adopted address cancels older repair without programming the connector', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const f = fixture(db);
  const old = await snapshot(f);
  addManaged(f.engine, old.person);
  await f.backup.restore(old.file, PASSWORD, TIME + 1000);
  f.backup.resume();
  const fake = connector();
  assert.equal(f.backup.cleanupIntents(fake.read()).length, 1);
  f.engine.act('device.add', { n: 'جهاز معاد تسجيله', p: old.person, mac: MAC }, OWNER, TIME + 2000);
  assert.deepEqual(f.backup.cleanupIntents(fake.read()), []);
  assert.deepEqual(f.backup.cleanupSummary(), []);
  assert.deepEqual(fake.writes, []);
});

test('a locally pending write is kept until visible and unknown router history requires manual review', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const f = fixture(db);
  const old = await snapshot(f);
  addManaged(f.engine, old.person, { managed: false, pending: true });
  await f.backup.restore(old.file, PASSWORD, TIME + 1000);
  f.backup.resume();
  const fake = connector();
  fake.setObserved(false);
  assert.deepEqual(f.backup.cleanupIntents(fake.read()), []);
  assert.deepEqual(f.backup.cleanupSummary(), [{ mac: MAC, paused: false, status: 'pending' }]);
  fake.setObserved(true);
  const [intent] = f.backup.cleanupIntents(fake.read());
  const report = await fake.setPaused(intent.mac, intent.paused);
  assert.equal(report.devices[0].explicitPaused, intent.paused);
  const [confirmed] = f.backup.cleanupIntents(report);
  assert.equal(confirmed.alreadyRestored, true);
  f.backup.confirmCleanup(confirmed);
  assert.deepEqual(f.backup.cleanupSummary(), []);

  addManaged(f.engine, old.person, { router: null });
  await f.backup.restore(old.file, PASSWORD, TIME + 2000);
  f.backup.resume();
  fake.setObserved(true);
  assert.deepEqual(f.backup.cleanupIntents(fake.read()), []);
  assert.deepEqual(f.backup.cleanupSummary(), [{ mac: MAC, paused: false, status: 'manual' }]);
});
