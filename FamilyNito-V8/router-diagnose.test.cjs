'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { diagnoseRouter } = require('./router-diagnose.cjs');

const lan = { 'Wi-Fi': [{ family: 'IPv4', address: '192.168.3.45', internal: false }] };
const ax3 = { address: '192.168.3.1', reachable: true, identity: { id: 'huawei-ws7100-v2', name: 'Huawei WiFi AX3', status: 'connector' },
  brand: { id: 'huawei', name: 'هواوي (Huawei)' }, evidence: ['الشركة المصنّعة حسب عنوان MAC: Huawei Device Co., Ltd.'] };
const state = (diagnosis) => Object.fromEntries(diagnosis.checks.map((item) => [item.id, item.state]));

test('a linked and working router passes every step', async () => {
  const result = await diagnoseRouter({ interfaces: lan, inspect: async () => ax3, network: { configured: true, ready: true },
    deviceCount: 7, internet: async () => true, now: 0 });
  assert.equal(result.ok, true);
  assert.equal(result.summary, 'كل شيء يعمل ✓');
  assert.ok(result.checks.every((item) => item.state === 'ok'));
  assert.match(result.report, /✓ قراءة الأجهزة من الراوتر: 7 جهاز/);
});

test('no network stops early with a clear first fix', async () => {
  let inspected = false;
  const result = await diagnoseRouter({ interfaces: {}, inspect: async () => { inspected = true; }, internet: async () => true });
  assert.equal(inspected, false);
  assert.equal(state(result)['pc-network'], 'fail');
  assert.equal(state(result)['router-found'], 'skip');
  assert.equal(state(result).internet, 'skip');
  assert.equal(result.ok, false);
});

test('an unsupported brand suggests DNS filtering instead of failing the owner', async () => {
  const tplink = { address: '192.168.0.1', reachable: true, identity: { id: 'unknown', status: 'unknown' },
    brand: { id: 'tplink', name: 'تي بي لينك (TP-Link)', support: 'guide' } };
  const result = await diagnoseRouter({ interfaces: lan, inspect: async () => tplink, network: {}, internet: async () => true });
  assert.equal(state(result)['router-model'], 'warn');
  assert.equal(state(result).connector, 'warn');
  assert.equal(state(result).linked, 'skip');
  assert.match(result.checks.find((item) => item.id === 'connector').fix, /فلترة DNS/);
  assert.equal(result.ok, true);
});

test('a saved but disconnected router offers reconnect, and the report carries no secrets', async () => {
  const result = await diagnoseRouter({ interfaces: lan, inspect: async () => ax3,
    network: { configured: true, ready: false, status: 'تعذر تسجيل الدخول' }, internet: async () => false });
  const session = result.checks.find((item) => item.id === 'session');
  assert.equal(session.state, 'fail');
  assert.equal(session.action, 'network-refresh');
  assert.equal(state(result).internet, 'fail');
  assert.doesNotMatch(result.report, /password|كلمة المرور:/i);
});
