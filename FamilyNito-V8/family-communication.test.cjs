'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { FamilyCommunication } = require('./family-communication.cjs');

const OWNER = { role: 'owner', id: 'owner' };
const CHILD = { role: 'child', personId: 1, id: 'child:5' };
const PEOPLE = [{ id: 1 }, { id: 2 }];
const SCHEDULE = { personId: 1, day: 'الخميس', from: '22:00', to: '06:00' };
const at = (local) => Date.parse(`${local}:00+03:00`);

test('an overnight chat schedule persists and gates new messages while allowing urgent notices and safe retries', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const key = randomBytes(32);
    const communication = new FamilyCommunication(db, key);
    const thursday = at('2026-12-03T22:00');
    const end = at('2026-12-04T06:00');
    communication.act('chat.schedule.save', SCHEDULE, OWNER, PEOPLE, thursday);
    const reopened = new FamilyCommunication(db, key);
    const childState = (now, timezone) => reopened.state(CHILD, now, timezone, PEOPLE);
    assert.deepEqual(childState(thursday).chatSchedules, { 1: { day: 'الخميس', from: '22:00', to: '06:00' } });
    for (const [time, closed] of [[thursday - 1, true], [thursday, false], [end - 1, false], [end, true]]) {
      assert.equal(childState(time).chatClosed[1], closed);
    }
    assert.equal(childState(thursday, 'UTC').chatClosed[1], true);
    assert.equal(reopened.state({ role: 'child', personId: 2 }, end, undefined, PEOPLE).chatClosed[2], undefined);
    const msg = { personId: 1, clientId: 'scheduled-chat-1', text: 'رسالة في الموعد' };
    const result = reopened.act('chat.send', msg, CHILD, PEOPLE, end - 1);
    assert.equal(result.deliveredToServer, true);
    const replay = reopened.act('chat.send', msg, CHILD, PEOPLE, end);
    assert.deepEqual(replay, { ...result, duplicate: true });
    assert.throws(() => reopened.act('chat.send', { ...msg, text: 'رسالة مختلفة' }, CHILD, PEOPLE, end), { status: 409 });
    assert.throws(() => reopened.act('chat.send', { ...msg, clientId: 'scheduled-chat-2' }, CHILD, PEOPLE, end), { status: 403 });
    assert.equal(reopened.act('chat.urgent', { personId: 1, clientId: 'urgent-closed-1' }, CHILD, PEOPLE, end).deliveredToServer, true);
    assert.equal(childState(end).urgent.length, 1);
  } finally { db.close(); }
});

test('owners control the schedule and manual lock independently, with no access for unrelated accounts', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const communication = new FamilyCommunication(db, randomBytes(32));
    const now = at('2026-12-03T23:00');
    const act = (action, fields, actor = OWNER) => communication.act(action, fields, actor, PEOPLE, now);
    assert.throws(() => act('chat.schedule.save', SCHEDULE, CHILD), { status: 403 });
    assert.throws(() => act('chat.schedule.save', SCHEDULE, { role: 'delegate' }), { status: 403 });
    assert.throws(() => act('chat.schedule.save', { ...SCHEDULE, from: '06:00' }), { status: 400 });
    assert.throws(() => act('chat.schedule.save', { ...SCHEDULE, day: 'غير صالح' }), { status: 400 });
    act('chat.schedule.save', SCHEDULE);
    act('chat.toggle', { personId: 1 });
    let state = communication.state(OWNER, now, undefined, PEOPLE);
    assert.equal(state.chatManualClosed[1], true);
    assert.equal(state.chatClosed[1], true);
    act('chat.schedule.clear', { personId: 1 });
    state = communication.state(OWNER, now, undefined, PEOPLE);
    assert.equal(state.chatSchedules[1], undefined);
    assert.equal(state.chatClosed[1], true);
    act('chat.toggle', { personId: 1 });
    assert.equal(communication.state(CHILD, now, undefined, PEOPLE).chatClosed[1], false);
    assert.throws(() => act('chat.send', { personId: 2, clientId: 'unrelated-chat', text: 'x' }, CHILD), { status: 403 });
  } finally { db.close(); }
});

test('removing one person clears only that chat and its scheduled window', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const communication = new FamilyCommunication(db, randomBytes(32));
    const now = at('2026-12-03T23:00');
    for (const personId of [1, 2]) {
      communication.act('chat.schedule.save', { ...SCHEDULE, personId }, OWNER, PEOPLE, now);
      communication.act('chat.send', { personId, clientId: `removal-chat-${personId}`, text: 'اختبار' }, OWNER, PEOPLE, now);
    }
    communication.removePerson(1);
    const state = communication.state(OWNER, now);
    assert.equal(state.chatSchedules[1], undefined);
    assert.equal(state.chatSchedules[2].from, '22:00');
    assert.deepEqual(state.chatMessages.map((entry) => entry.p), [2]);
  } finally { db.close(); }
});
