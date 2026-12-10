'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { WifiPresence } = require('./presence.cjs');

const START = Date.parse('2026-12-03T13:00:00Z');
const DEVICE = { id: 8, assignmentVersion: 1, mac: '02:00:00:00:00:01' };
const OTHER_MAC = '02:00:00:00:00:02';

function local(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const presence = new WifiPresence(db);
  const snapshot = (seconds, associated = [], eligible = [DEVICE]) => ({
    confirmed: true, capturedAt: START + seconds * 1000, associatedMacs: associated, eligible,
  });
  const observe = (seconds, associated, eligible) => presence.observe(snapshot(seconds, associated, eligible), START + seconds * 1000);
  return { db, presence, snapshot, observe };
}

test('requires 90 seconds of fresh absence and notifies once until association resumes', (t) => {
  const { presence, observe } = local(t);
  assert.deepEqual(observe(0, ['02-00-00-00-00-01']), []);
  for (const seconds of [1, 31, 61, 90]) assert.deepEqual(observe(seconds, [OTHER_MAC]), []);
  const first = { deviceId: DEVICE.id, assignmentVersion: 1, startedAt: START + 1000, occurredAt: START + 91_000 };
  assert.deepEqual(observe(91, [OTHER_MAC]), [first]);
  for (const seconds of [100, 140, 180]) assert.deepEqual(observe(seconds), []);
  assert.deepEqual(observe(181, [DEVICE.mac]), []);
  for (const seconds of [182, 212, 242]) assert.deepEqual(observe(seconds), []);
  const second = { deviceId: DEVICE.id, assignmentVersion: 1, startedAt: START + 182_000, occurredAt: START + 272_000 };
  assert.deepEqual(observe(272), [second]);
  assert.deepEqual(presence.list(10, START + 272_000), [second, first]);
});

test('requires association within the same eligible device assignment and drops stale proofs', (t) => {
  const { presence, observe, snapshot } = local(t);
  assert.deepEqual(observe(0, [DEVICE.mac], []), []);
  for (const seconds of [1, 31, 61, 91]) assert.deepEqual(observe(seconds), []);
  assert.deepEqual(observe(92, [DEVICE.mac]), []);
  assert.deepEqual(observe(93), []);
  const moved = { ...DEVICE, assignmentVersion: 2 };
  assert.deepEqual(presence.observe(snapshot(93, [DEVICE.mac], [moved]), START + 93_000), []);
  for (const seconds of [94, 124, 154, 184]) assert.deepEqual(observe(seconds, [], [moved]), []);
  assert.deepEqual(observe(185, [DEVICE.mac], [moved]), []);
  assert.deepEqual(observe(186, [], [moved]), []);
  assert.deepEqual(presence.observe(snapshot(185, [DEVICE.mac], [moved]), START + 260_000), []);
  for (const seconds of [270, 300, 330, 360]) assert.deepEqual(observe(seconds, [], [moved]), []);
  assert.deepEqual(presence.list(100, START + 360_000), []);
});

test('unsupported, malformed and missing router samples cannot be bridged into an alert', (t) => {
  const { presence, observe, snapshot } = local(t);
  observe(0, [DEVICE.mac]);
  observe(2);
  observe(40);
  assert.deepEqual(presence.observe({ ...snapshot(42), confirmed: false }, START + 42_000), []);
  for (const seconds of [50, 80, 110, 140]) assert.deepEqual(observe(seconds), []);
  observe(141, [DEVICE.mac]);
  observe(142);
  assert.deepEqual(observe(230), []);
  for (const seconds of [250, 280, 310]) assert.deepEqual(observe(seconds), []);
  observe(311, [DEVICE.mac]);
  assert.deepEqual(presence.observe(snapshot(312, ['bad address']), START + 312_000), []);
  for (const seconds of [313, 343, 373, 403]) assert.deepEqual(observe(seconds), []);
  assert.deepEqual(presence.list(100, START + 403_000), []);
});

test('duplicate samples cannot trigger an alert and stopping the policy clears the candidate', (t) => {
  const { presence, observe, snapshot } = local(t);
  observe(0, [DEVICE.mac]);
  observe(1);
  for (const seconds of [10, 20, 30, 40]) {
    assert.deepEqual(presence.observe(snapshot(1), START + seconds * 1000), []);
  }
  assert.deepEqual(observe(41, [], []), []);
  for (const seconds of [42, 72, 102, 132]) assert.deepEqual(observe(seconds), []);
  presence.clearTracking();
  assert.deepEqual(presence.observe(snapshot(132, [DEVICE.mac]), START + 132_000), []);
  for (const seconds of [133, 163, 193, 223]) assert.deepEqual(observe(seconds), []);
  assert.deepEqual(presence.list(100, START + 223_000), []);
});

test('stores only minimal events for 30 days and clears owner history without reviving a departure', (t) => {
  const { db, presence, observe } = local(t);
  observe(0, [DEVICE.mac]);
  for (const seconds of [1, 31, 61, 91]) observe(seconds);
  assert.deepEqual(Object.keys(db.prepare('SELECT * FROM wifi_presence_events').get()),
    ['id', 'device_id', 'assignment_version', 'started_at', 'occurred_at']);
  presence.forget(DEVICE.id);
  assert.equal(presence.list(100, START + 91_000).length, 1);
  presence.expire(START + 91_000 + 30 * 24 * 60 * 60 * 1000);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM wifi_presence_events').get().count, 0);
  observe(92, [DEVICE.mac]);
  for (const seconds of [93, 123, 153, 183]) observe(seconds);
  assert.equal(presence.erase(), 1);
  for (const seconds of [184, 214, 244, 274]) assert.deepEqual(observe(seconds), []);
  assert.deepEqual(presence.list(100, START + 274_000), []);
});
