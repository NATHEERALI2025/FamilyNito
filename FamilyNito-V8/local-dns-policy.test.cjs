'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const { createWindowsDnsFilter, sanitizeRules, parseDefaultRoutes, parseArp, quickDiscover } = require('./local-dns-policy.cjs');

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
  const options = { available: true, autoEnable: false, readNetwork: async () => snapshot,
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

test('quick Windows discovery reads route print and arp output, including Arabic labels', async () => {
  const routeText = `===========================================================================
IPv4 Route Table
===========================================================================
Active Routes:
Network Destination        Netmask          Gateway       Interface  Metric
          0.0.0.0          0.0.0.0      192.168.1.1    192.168.1.141     35
          0.0.0.0          0.0.0.0     10.10.0.1       10.10.0.5        50
===========================================================================`;
  const arpText = `\r\nالواجهة: 192.168.1.141 --- 0x7\r\n  عنوان الإنترنت      العنوان الفعلي      النوع\r\n  192.168.1.1           a4-b1-c1-00-00-01     ديناميكي\r\n  192.168.1.20          5a-11-22-33-44-55     ديناميكي\r\n  192.168.1.255         ff-ff-ff-ff-ff-ff     ثابت\r\n  224.0.0.22            01-00-5e-00-00-16     ثابت\r\n`;
  assert.deepEqual(parseDefaultRoutes(routeText)[0], { gateway: '192.168.1.1', address: '192.168.1.141', metric: 35 });
  assert.deepEqual(parseArp(arpText).map((row) => row.address), ['192.168.1.1', '192.168.1.20']);
  const run = async (file) => ({ stdout: /ROUTE/i.test(file) ? routeText : arpText });
  const interfaces = () => ({ 'Wi-Fi': [{ family: 'IPv4', internal: false, address: '192.168.1.141', netmask: '255.255.255.0', cidr: '192.168.1.141/24' }] });
  const result = await quickDiscover(run, interfaces);
  assert.equal(result.status, 'available');
  assert.equal(result.prefixLength, 24);
  assert.equal(result.gateway, '192.168.1.1');
  assert.deepEqual(result.servers, ['192.168.1.1']);
  assert.equal(result.devices.length, 2);
  assert.equal((await quickDiscover(async () => ({ stdout: '' }), interfaces)).reason, 'noRoute');
});

test('a phone that shows another operating system’s connectivity checks is reported as sharing internet', async () => {
  const db = new DatabaseSync(':memory:');
  const shared = [];
  let listener;
  const SECOND = '02:00:00:00:00:22';
  const filter = createWindowsDnsFilter(db, { available: true, onSharing: (mac, families) => shared.push([mac, families]),
    osOf: (mac) => (mac === SECOND ? 'android' : null),
    interfaces: () => ({ WiFi: [{ address: '192.168.1.2', netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address: '192.168.1.2', gateway: '192.168.1.1', prefixLength: 24,
      devices: [{ mac: FIRST, address: '192.168.1.11' }, { mac: SECOND, address: '192.168.1.12' }] }),
    openListener: async (options) => { listener = options; return { async close() {} }; } });
  await filter.refresh();
  await filter.configure({ enabled: true, rulesVersion: filter.report(true).rulesVersion, rules: [] }, true);
  listener.shouldBlock('192.168.1.11', 'captive.apple.com');
  listener.shouldBlock('192.168.1.11', 'captive.apple.com');
  assert.equal(shared.length, 0);
  listener.shouldBlock('192.168.1.11', 'connectivitycheck.gstatic.com.');
  assert.deepEqual(shared, [[FIRST, ['آبل (آيفون/آيباد)', 'أندرويد']]]);
  listener.shouldBlock('192.168.1.11', 'www.msftconnecttest.com');
  assert.equal(shared.length, 1);
  listener.shouldBlock('192.168.1.12', 'connectivitycheck.gstatic.com');
  assert.equal(shared.length, 1);
  listener.shouldBlock('192.168.1.12', 'www.msftconnecttest.com');
  assert.deepEqual(shared[1], [SECOND, ['أندرويد', 'ويندوز']]);
  assert.deepEqual(filter.report(true).sharing.map((row) => row.mac), [FIRST, SECOND]);
  await filter.close();
});

test('the DNS engine restarts itself after an error or when the computer gets a new address on the same home network', async () => {
  const db = new DatabaseSync(':memory:');
  let address = '192.168.1.2';
  let gateway = '192.168.1.1';
  const opened = [];
  let failNext = null;
  const filter = createWindowsDnsFilter(db, { available: true,
    interfaces: () => ({ WiFi: [{ address, netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address, gateway, prefixLength: 24, devices: [] }),
    openListener: async (options) => { opened.push(options.address); failNext = options.onError; return { async close() {} }; } });
  await filter.refresh();
  await filter.configure({ enabled: true, rulesVersion: filter.report(true).rulesVersion, rules: [] }, true);
  assert.equal(filter.report(true).status, 'ready');
  failNext(new Error('socket closed'));
  assert.equal(filter.report(true).status, 'error');
  await filter.refresh();
  assert.equal(filter.report(true).status, 'ready');
  address = '192.168.1.40';
  await filter.refresh();
  await filter.refresh();
  assert.equal(filter.report(true).status, 'ready');
  assert.equal(filter.report(true).address, '192.168.1.40');
  assert.deepEqual(opened, ['192.168.1.2', '192.168.1.2', '192.168.1.40']);
  gateway = '10.0.0.1';
  address = '10.0.0.5';
  await filter.refresh();
  await filter.refresh();
  assert.notEqual(filter.report(true).status, 'ready');
  await filter.close();
});

test('coverage counts the home devices whose DNS questions reach the computer', async () => {
  const db = new DatabaseSync(':memory:');
  let listener;
  const filter = createWindowsDnsFilter(db, { available: true,
    interfaces: () => ({ WiFi: [{ address: '192.168.1.2', netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address: '192.168.1.2', gateway: '192.168.1.1', prefixLength: 24,
      devices: [{ mac: FIRST, address: '192.168.1.11' }, { mac: '02:00:00:00:00:22', address: '192.168.1.12' }] }),
    openListener: async (options) => { listener = options; return { async close() {} }; } });
  await filter.refresh();
  await filter.configure({ enabled: true, rulesVersion: filter.report(true).rulesVersion, rules: [] }, true);
  assert.deepEqual(filter.report(true).coverage, { using: 0, usingMacs: [], total: 2, listening: true });
  listener.shouldBlock('192.168.1.11', 'example.com');
  assert.deepEqual(filter.report(true).coverage, { using: 1, usingMacs: [FIRST], total: 2, listening: true });
  await filter.close();
});

test('rules from the apps page reach the DNS filter automatically and merge with manual rules', async () => {
  const db = new DatabaseSync(':memory:');
  const FIRST = '02:00:00:00:00:11';
  let listener;
  const filter = createWindowsDnsFilter(db, { available: true,
    interfaces: () => ({ WiFi: [{ address: '192.168.1.2', netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address: '192.168.1.2', gateway: '192.168.1.1', prefixLength: 24,
      devices: [{ mac: FIRST, address: '192.168.1.11' }] }),
    openListener: async (options) => { listener = options; return { async close() {} }; } });
  await filter.refresh();
  await filter.configure({ enabled: true, rulesVersion: filter.report(true).rulesVersion, rules: [] }, true);
  assert.equal(listener.shouldBlock('192.168.1.11', 'www.youtube.com'), false);
  assert.equal(filter.setAutoPolicies([{ mac: FIRST, domains: ['youtube.com', 'googlevideo.com'] }]), true);
  assert.equal(listener.shouldBlock('192.168.1.11', 'www.youtube.com'), true, 'the apps-page rule now blocks YouTube over DNS');
  assert.equal(listener.shouldBlock('192.168.1.11', 'example.com'), false);
  assert.equal(filter.setAutoPolicies([{ mac: FIRST, domains: ['youtube.com', 'googlevideo.com'] }]), false, 'no change → no recompile');
  const report = filter.report(true);
  assert.deepEqual(report.autoRules.map((r) => [r.mac, r.domains]), [[FIRST, 2]]);
  assert.equal(report.rules.length, 0, 'auto rules are not persisted as manual rules');
  await filter.close();
  db.close();
});

test('on Windows the DNS filter is enabled automatically on first run', async () => {
  const db = new DatabaseSync(':memory:');
  const filter = createWindowsDnsFilter(db, { available: true,
    interfaces: () => ({ WiFi: [{ address: '192.168.1.2', netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address: '192.168.1.2', gateway: '192.168.1.1', prefixLength: 24, devices: [] }),
    openListener: async () => ({ async close() {} }) });
  assert.equal(filter.report(true).enabled, true);
  await filter.refresh();
  assert.equal(filter.report(true).status, 'ready');
  await filter.close();
  db.close();
});
