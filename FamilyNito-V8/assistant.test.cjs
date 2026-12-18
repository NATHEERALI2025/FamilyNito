'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { createAssistant } = require('./assistant.cjs');

test('the assistant sends a scrubbed report, keeps one install id and filters suggested actions', async () => {
  const db = new DatabaseSync(':memory:');
  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ answer: 'أعد الاتصال.', actions: ['network-refresh', 'format-disk'], remaining: 7 }) };
  };
  const assistant = createAssistant({ db, config: { url: 'https://help.example/functions/v1/nito-assistant', key: 'anon' }, fetchImpl, version: '8.0.35' });
  assert.equal(assistant.status().configured, true);
  const result = await assistant.ask({ question: 'الراوتر غير متصل', report: 'سطر عادي\npassword=123\nكلمة المرور: 999', image: { type: 'image/png', data: 'iVBORw0KGgo=' } });
  assert.deepEqual(result, { answer: 'أعد الاتصال.', actions: [{ id: 'network-refresh', label: 'إعادة الاتصال بالراوتر' }], remaining: 7 });
  assert.equal(sent[0].body.report, 'سطر عادي');
  assert.equal(sent[0].body.app, 'familynito');
  assert.match(sent[0].body.install, /^[0-9a-f-]{36}$/);
  assert.equal(sent[0].init.headers.apikey, 'anon');
  const again = createAssistant({ db, config: { url: 'https://help.example/x' }, fetchImpl });
  await again.ask({ question: 'سؤال ثاني' });
  assert.equal(sent[1].body.install, sent[0].body.install);
});

test('the assistant refuses without a server, short questions and bad images', async () => {
  const db = new DatabaseSync(':memory:');
  const off = createAssistant({ db, config: { url: '' } });
  assert.equal(off.status().configured, false);
  await assert.rejects(off.ask({ question: 'مشكلة' }), { status: 503 });
  const on = createAssistant({ db, config: { url: 'http://insecure.example' } });
  assert.equal(on.status().configured, false);
  const ok = createAssistant({ db, config: { url: 'https://help.example' }, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: 'وصلت للحد اليومي' }) }) });
  await assert.rejects(ok.ask({ question: 'م' }), { status: 400 });
  await assert.rejects(ok.ask({ question: 'مشكلة', image: { type: 'image/gif', data: 'AAAA' } }), { status: 400 });
  await assert.rejects(ok.ask({ question: 'مشكلة' }), { status: 429, message: 'وصلت للحد اليومي' });
});

test('readiness probe asks the server whether the key is configured without spending quota', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(init?.method || 'POST'); return { ok: true, status: 200, json: async () => ({ ok: true, ready: true }) }; };
  const assistant = createAssistant({ db, config: { url: 'https://help.example/functions/v1/nito-assistant', key: 'anon' }, fetchImpl, version: '8.0.41' });
  assert.equal(assistant.status().ready, null);
  const probe = await assistant.checkReady();
  assert.equal(probe.ready, true);
  assert.deepEqual(calls, ['GET']);
  assert.equal(assistant.status().ready, true);
  await assistant.checkReady();
  assert.equal(calls.length, 1, 'cached for an hour');
  db.close();
});
