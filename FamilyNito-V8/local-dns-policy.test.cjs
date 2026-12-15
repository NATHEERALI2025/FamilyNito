'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { createWindowsDnsFilter, sanitizeRules } = require('./local-dns-policy.cjs');

const FIRST = '02:00:00:00:00:11';
const SECOND = '02:00:00:00:00:12';
const home = '192.168.1.10';
const firstAddress = '192.168.1.11';
const secondAddress = '192.168.1.12';

test('owner rules accept domains, de-duplicate suffixes and reject ambiguous requests', () => {
  const rule = { mac: FIRST, services: ['whatsapp'], domains: [' Example.com. ', 'example.com'] };
  assert.deepEqual(sanitizeRules([rule]), [{ mac: FIRST, services: ['whatsapp'], domains: ['example.com'] }]);
  assert.throws(() => sanitizeRules([rule, rule]), { status: 400 });
  assert.throws(() => sanitizeRules([{ ...rule, services: ['__proto__'] }]), { status: 400 });
  assert.throws(() => sanitizeRules([{ ...rule, domains: ['example.com/path'] }]), { status: 400 });
});

test('a per-device DNS rule survives restart without following its prior IP to another client', async () => {
  const db = new DatabaseSync(':memory:');
  const defaultRows = [{ mac: FIRST, address: firstAddress }, { mac: SECOND, address: secondAddress }];
  let snapshot = { status: 'available', address: home, gateway: '192.168.1.1', prefixLength: 24,
    servers: ['192.168.1.1'], devices: defaultRows };
  let wire;
  let stops = 0;
  const options = { available: true, readNetwork: async () => snapshot,
    interfaces: () => ({ WiFi: [{ address: home, netmask: '255.255.255.0', internal: false }] }),
    openListener: async config => { wire = config; return { async close() { stops++; } }; } };
  const controller = createWindowsDnsFilter(db, options);
  let restarted;
  try {
    await controller.refresh();
    assert.equal(controller.report(true).canStart, true);
    await assert.rejects(controller.configure({ enabled: true }, false), { status: 403 });
    const initial = controller.report(true).rulesVersion;
    const rule = { mac: FIRST, services: ['whatsapp'], domains: [] };
    await assert.rejects(controller.configure({ enabled: true, rulesVersion: initial,
      rules: [{ ...rule, mac: '02:01:02:03:04:05' }] }, true), { status: 409 });
    await controller.configure({ enabled: true, rulesVersion: initial, rules: [rule] }, true);
    assert.equal(controller.report(true).status, 'ready');
    assert.equal(controller.report(true).rules[0].applied, false);
    assert.equal(wire.allowClient('192.168.2.4'), false);
    assert.equal(wire.shouldBlock(firstAddress, 'web.whatsapp.com'), true);
    assert.equal(wire.shouldBlock(firstAddress, 'notwhatsapp.com'), false);
    assert.equal(wire.shouldBlock(secondAddress, 'web.whatsapp.com'), false);
    assert.equal(controller.report(true).rules[0].applied, true);
    await assert.rejects(controller.configure({ enabled: true, rulesVersion: initial, rules: [] }, true), { status: 409 });

    snapshot = { ...snapshot, devices: [{ mac: SECOND, address: firstAddress }] };
    await controller.refresh();
    assert.equal(wire.shouldBlock(firstAddress, 'web.whatsapp.com'), false);
    assert.equal(controller.report(true).rules[0].applied, false);

    snapshot = { ...snapshot, devices: defaultRows };
    await controller.refresh();
    await controller.close();
    assert.equal(stops, 1);
    restarted = createWindowsDnsFilter(db, options);
    await restarted.refresh();
    assert.equal(restarted.report(true).status, 'ready');
    assert.equal(wire.shouldBlock(firstAddress, 'web.whatsapp.com'), true);
    await restarted.configure({ enabled: true, rulesVersion: restarted.report(true).rulesVersion, rules: [] }, false);
    assert.equal(wire.shouldBlock(firstAddress, 'web.whatsapp.com'), false);
  } finally {
    await controller.close();
    await restarted?.close();
    db.close();
  }
});

test('VPN attempts are blocked and reported once per device every 30 minutes', async () => {
  const db = new DatabaseSync(':memory:');
  const alerts = [];
  let listener;
  const filter = createWindowsDnsFilter(db, { available: true, onVpnAttempt: (mac, domain) => alerts.push([mac, domain]),
    interfaces: () => ({ WiFi: [{ address: '192.168.1.2', netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address: '192.168.1.2', gateway: '192.168.1.1', prefixLength: 24,
      devices: [{ mac: FIRST, address: '192.168.1.11' }] }),
    openListener: async (options) => { listener = options; return { async close() {} }; } });
  await filter.refresh();
  await filter.configure({ enabled: true, rulesVersion: filter.report(true).rulesVersion, rules: [{ mac: FIRST, services: ['vpn'], domains: [] }] }, true);
  assert.equal(listener.shouldBlock('192.168.1.11', 'api.expressvpn.com'), true);
  assert.equal(listener.shouldBlock('192.168.1.11', 'www.surfshark.com'), true);
  assert.equal(listener.shouldBlock('192.168.1.11', 'example.com'), false);
  assert.deepEqual(alerts, [[FIRST, 'expressvpn.com']]);
  assert.equal(listener.shouldBlock('192.168.1.11', 'v16.tiktokcdn.com'), false);
  assert.equal(listener.shouldBlock('192.168.1.11', 'www.tiktok.com.'), false);
  const usage = filter.report(true).usage[FIRST];
  assert.deepEqual(usage.map(({ service, count, blocked }) => [service, count, blocked]), [['vpn', 2, 2], ['tiktok', 2, 0]]);
  await filter.close();
});
