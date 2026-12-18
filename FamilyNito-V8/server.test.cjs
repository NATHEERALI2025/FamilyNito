'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createECDH, createHash, createHmac } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { start } = require('./server.cjs');
const { contentRevision, contentPlanRevision } = require('./gateway.cjs');
const { homeNetworkContains } = require('./remote-access.cjs');

const ORIGIN = 'http://127.0.0.1:8817';
const PASSWORD = 'dedicated-test-owner-password';
const MAC_A = '02:00:00:00:00:01';
const MAC_B = '02:00:00:00:00:02';
const ADMIN_MAC = '02:00:00:00:00:03';

test('LAN DNS configuration is private to the owner and available beside router controls', async t => {
  const address = '192.168.1.10';
  let filter;
  const gateway = testGateway();
  let dhcpDns = { manual: false, primary: '', secondary: '', routerAddress: '192.168.1.1' };
  const dnsChanges = [];
  gateway.readDhcpDns = async () => dhcpDns;
  gateway.setDhcpDns = async (change) => {
    dnsChanges.push(change);
    dhcpDns = change.automatic ? { ...dhcpDns, manual: false } : { ...dhcpDns, manual: true, ...change };
    return dhcpDns;
  };
  const f = await localServer(t, 0, { gateway, portalHost: '127.0.0.1', portalPort: 0, windowsFilter: { available: true, autoEnable: false,
    interfaces: () => ({ WiFi: [{ address, netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address, gateway: '192.168.1.1', prefixLength: 24,
      devices: [{ mac: MAC_A, address: '192.168.1.11' }, { mac: MAC_B, address: '192.168.1.12' }] }),
    openListener: async options => { filter = options; return { async close() {} }; },
  } });
  const state = (await f.success(f.action('network.refreshWindowsFilter'))).data.state;
  assert.deepEqual(state.network.dnsTakeover, { wanted: false, applied: null, message: '', busy: false });
  await f.success(f.action('network.refresh'));
  assert.equal((await f.action('network.dnsTakeover', { enabled: true })).data.code, 'filterNotReady');
  const rules = [{ mac: MAC_A, services: ['snapchat'], domains: [] }];
  const fields = { enabled: true, rulesVersion: state.network.windowsFilter.rulesVersion, rules };
  assert.equal((await f.action('network.configureWindowsFilter', fields, '')).status, 401);
  const updated = (await f.success(f.action('network.configureWindowsFilter', fields))).data.state;
  assert.equal(updated.network.windowsFilter.status, 'ready');
  assert.equal(updated.network.windowsFilter.address, address);
  const takenOver = (await f.success(f.action('network.dnsTakeover', { enabled: true }))).data.state.network.dnsTakeover;
  assert.deepEqual([takenOver.wanted, takenOver.applied], [true, address]);
  assert.deepEqual(dnsChanges, [{ primary: address, secondary: '192.168.1.1' }]);
  const portal = (await f.success(f.action('network.portal.configure', { enabled: true, terms: 'لا VPN\n\nالنوم 10' }))).data.state.network.portal;
  assert.deepEqual([portal.enabled, portal.active, portal.running, portal.terms], [true, true, true, 'لا VPN\nالنوم 10']);
  const off = (await f.success(f.action('network.portal.configure', { enabled: false }))).data.state.network.portal;
  assert.deepEqual([off.active, off.running], [false, false]);
  const released = (await f.success(f.action('network.dnsTakeover', { enabled: false }))).data.state.network.dnsTakeover;
  assert.deepEqual([released.wanted, released.applied], [false, null]);
  assert.deepEqual(dnsChanges.at(-1), { automatic: true });
  assert.equal(filter.shouldBlock('192.168.1.11', 'api.snapchat.com'), true);
  assert.equal(filter.shouldBlock('192.168.1.12', 'api.snapchat.com'), false);
  assert.equal(filter.shouldBlock('192.168.1.11', 'web.whatsapp.com'), false);
  assert.equal((await f.action('network.configureWindowsFilter', fields)).status, 409);
  assert.equal(f.gateway.changed.length, 0);
  const vpnState = (await f.success(f.action('network.refreshWindowsFilter'))).data.state;
  const vpnFields = { enabled: true, rulesVersion: vpnState.network.windowsFilter.rulesVersion,
    rules: [{ mac: MAC_A, services: ['snapchat', 'vpn'], domains: [] }] };
  await f.success(f.action('network.configureWindowsFilter', vpnFields));
  assert.equal(filter.shouldBlock('192.168.1.11', 'api.nordvpn.com'), true);
  assert.equal(filter.shouldBlock('192.168.1.11', 'dns.google'), true);
  assert.equal(filter.shouldBlock('192.168.1.12', 'api.nordvpn.com'), false);
});

test('home access accepts only IPv4 peers in the configured private subnet', () => {
  const home = { address: '192.168.8.118', prefixLength: 24 };
  assert.equal(homeNetworkContains(home, '192.168.8.120'), true);
  assert.equal(homeNetworkContains(home, '192.168.9.120'), false);
  assert.equal(homeNetworkContains(home, '127.0.0.1'), false);
  assert.equal(homeNetworkContains(home, '::1'), false);
  assert.equal(homeNetworkContains({ address: '10.1.4.2', prefixLength: 23 }, '10.1.5.9'), true);
});

function authenticatorCode(secret, at) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  return String((mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}

function testGateway() {
  const devices = [MAC_A, MAC_B, ADMIN_MAC].map((mac) => ({ mac, name: mac, currentPaused: false,
    explicitPaused: false, known: true, canControl: mac !== ADMIN_MAC }));
  const changed = [];
  const connection = { available: true };
  const read = async () => {
    await connection.wait?.();
    return { configured: true, ready: connection.available, devices: structuredClone(devices),
      capabilities: { pause: true, applicationFiltering: false, siteFiltering: false } };
  };
  const setPaused = async (mac, paused) => {
    assert.notEqual(mac, ADMIN_MAC);
    changed.push({ mac, paused });
    const row = devices.find((device) => device.mac === mac);
    row.currentPaused = paused;
    row.explicitPaused = paused;
    return { ...await read(), device: structuredClone(row), changed: true };
  };
  return { read, setPaused, changed, devices, connection };
}

function expiringContentGateway() {
  const gateway = testGateway();
  const read = gateway.read;
  gateway.plan = { policies: [] };
  gateway.contentRevision = contentRevision;
  gateway.contentPlanRevision = contentPlanRevision;
  gateway.read = async () => {
    const report = await read();
    return { ...report, capabilities: { ...report.capabilities, contentPolicy: true, autonomousExpiry: true },
      content: { ready: true, autonomousExpiry: true,
        revision: contentRevision(gateway.plan), planRevision: contentPlanRevision(gateway.plan) } };
  };
  gateway.setContent = async plan => {
    gateway.plan = structuredClone(plan);
    return { ...await gateway.read(), changed: true };
  };
  return gateway;
}

async function localServer(t, port = 0, options = {}) {
  const directory = options.directory ?? fs.mkdtempSync(path.join(os.tmpdir(), 'family-nito-test-'));
  const gateway = options.gateway || testGateway();
  const config = { directory, origin: ORIGIN, bind: '127.0.0.1', gateway, password: PASSWORD, ...options };
  const website = new URL(config.origin);
  const application = start(config);
  const { server } = application;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await application.closed;
    if (!options.directory) fs.rmSync(directory, { recursive: true, force: true });
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');

  function query(route, fields, cookie = '', overrides = {}) {
    return new Promise((resolve, reject) => {
      const body = fields === undefined ? undefined : Buffer.from(JSON.stringify(fields));
      const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route,
        method: body ? 'POST' : 'GET', headers: { Host: website.host, Cookie: cookie,
          ...(body && { Origin: website.origin, 'X-FamilyNito': '1', 'Content-Type': 'application/json', 'Content-Length': body.length }),
          ...overrides } }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks);
          const text = raw.toString('utf8');
          const data = res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : text;
          resolve({ status: res.statusCode, headers: res.headers, data, raw, cookie: res.headers['set-cookie']?.[0].split(';')[0] });
        });
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  async function success(response) {
    const result = await response;
    assert.equal(result.status, 200, JSON.stringify(result.data).slice(0, 300));
    return result;
  }
  const owner = config.password === undefined ? undefined : (await success(query('/api/login', { password: config.password }))).cookie;
  const action = (code, args = {}, cookie = owner) => query('/api/action', { action: code, ...args }, cookie);
  const state = async (cookie = owner) => (await success(query('/api/state', undefined, cookie))).data.state;
  const addPerson = async (n, adult = false) => (await success(action('person.add', { n, adult }))).data.id;
  const addDevice = async (n, p, mac) => (await success(action('device.add', { n, p, mac, type: 'جوال' }))).data.id;
  const pair = async (deviceId, personId) => {
    const { data } = await success(action('pair.create', { kind: 'child', deviceId, personId }));
    return (await success(query('/api/join', { code: data.invite.code }))).cookie;
  };
  return { gateway, query, owner, action, success, state, addPerson, addDevice, pair };
}

test('first-run owner creation is local, grants a session, and preserves the chosen password after restart', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'family-nito-owner-setup-'));
  const phoneOrigin = 'https://home.fixture.ts.net';
  const options = { directory, password: undefined, phoneOrigin };
  const phone = { 'X-Forwarded-Host': 'home.fixture.ts.net', 'X-Forwarded-Proto': 'https',
    'Tailscale-User-Login': 'owner@example.test', Origin: phoneOrigin };
  const setup = '/api/owner/setup';
  const password = 'owner-chosen-test-password';
  const credentials = { password, confirmation: password };
  let chosen;

  try {
    await t.test('an uninitialized account can only be created from the local page', async (setupTest) => {
      const f = await localServer(setupTest, 0, options);
      assert.match((await f.success(f.query('/'))).data, /<body[^>]*data-owner-setup="local"/);
      assert.match((await f.success(f.query('/', undefined, '', phone))).data, /<body[^>]*data-owner-setup="remote"/);
      assert.equal((await f.query('/api/state')).status, 401);
      assert.ok((await f.query('/api/login', { password })).status >= 400);
      assert.equal((await f.query(setup, credentials, '', phone)).status, 403);
      assert.equal((await f.query(setup, credentials, '', { Host: 'family-nito.fixture' })).status, 403);
      assert.equal((await f.query(setup, credentials, '', { Origin: 'https://unrelated.fixture' })).status, 403);
      assert.equal((await f.query(setup, { password: '0123456', confirmation: '0123456' })).status, 400);
      assert.equal((await f.query(setup, { ...credentials, confirmation: 'nonmatching-test-password' })).status, 400);
      assert.match((await f.success(f.query('/'))).data, /<body[^>]*data-owner-setup="local"/);

      const competing = { password: PASSWORD, confirmation: PASSWORD };
      const attempts = await Promise.all([f.query(setup, credentials), f.query(setup, competing)]);
      assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
      const winner = attempts.findIndex(({ status }) => status === 200);
      chosen = [password, PASSWORD][winner];
      assert.equal((await f.state(attempts[winner].cookie)).actor.role, 'owner');
      assert.equal((await f.query(setup, credentials, attempts[winner].cookie)).status, 409);
      const login = await f.success(f.query('/api/login', { password: chosen }, '', phone));
      assert.match(login.headers['set-cookie'][0], /HttpOnly; SameSite=Strict; Secure/);
      assert.doesNotMatch((await f.success(f.query('/'))).data, /<body[^>]*data-owner-setup=/);
    });
    await t.test('the stored owner is recognized on startup without a seed password', async (restartTest) => {
      const f = await localServer(restartTest, 0, options);
      assert.doesNotMatch((await f.success(f.query('/'))).data, /<body[^>]*data-owner-setup=/);
      const denied = chosen === password ? PASSWORD : password;
      assert.equal((await f.query('/api/login', { password: denied })).status, 401);
      const login = await f.success(f.query('/api/login', { password: chosen }));
      assert.equal((await f.state(login.cookie)).actor.role, 'owner');
    });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('an encrypted household backup round-trips history and chat while holding router changes for review', async (t) => {
  const f = await localServer(t, 0, { gateway: expiringContentGateway() });
  const member = await f.addPerson('فرد النسخة الاحتياطية');
  const deviceId = await f.addDevice('هاتف النسخة الاحتياطية', member, MAC_A);
  const child = await f.pair(deviceId, member);
  const request = (await f.success(f.action('request.create', { deviceId, minutes: 5,
    reason: 'واجب اختباري', clientId: 'backup-request-001' }, child))).data.id;
  await f.success(f.action('request.decide', { id: request, approve: true }));
  await f.success(f.action('chat.send', { personId: member, text: 'fixture private message', clientId: 'backup-chat-0001' }, child));
  await f.success(f.action('chat.schedule.save', { personId: member, day: 'الخميس', from: '22:00', to: '06:00' }));
  const passphrase = 'explicit-test-backup-passphrase';
  const saveBody = { password: PASSWORD, passphrase };
  assert.equal((await f.query('/api/backup/save', saveBody, child)).status, 403);
  const saved = await f.success(f.query('/api/backup/save', saveBody, f.owner));
  assert.match(saved.headers['content-disposition'], /attachment.*\.fnv8/);
  assert.equal(saved.raw.subarray(0, 8).toString(), 'FNV8BK01');
  assert.equal(saved.raw.includes('fixture private message'), false);
  await f.success(f.action('person.rename', { id: member, n: 'اسم بعد حفظ النسخة' }));
  const archived = { ...saveBody, file: saved.raw.toString('base64url') };
  const corrupt = Buffer.from(saved.raw);
  corrupt[corrupt.length - 1] ^= 4;
  assert.equal((await f.query('/api/backup/restore', { ...archived, file: corrupt.toString('base64url') }, f.owner)).status, 400);
  assert.equal((await f.query('/api/backup/restore', { ...archived, passphrase: 'incorrect-backup-passphrase' }, f.owner)).status, 400);
  assert.equal((await f.state()).people[0].n, 'اسم بعد حفظ النسخة');
  const restored = await f.success(f.query('/api/backup/restore', archived, f.owner));
  const snapshot = restored.data.state;
  assert.equal(snapshot.people[0].n, 'فرد النسخة الاحتياطية');
  assert.equal(snapshot.requests.find((row) => row.id === request).revokedReason, 'backupRestored');
  assert.equal(snapshot.chatMessages[0].text, 'fixture private message');
  assert.equal(snapshot.chatSchedules[member].day, 'الخميس');
  assert.ok(snapshot.backupReview);
  assert.equal((await f.query('/api/state', undefined, child)).status, 401);
  assert.equal((await f.success(f.action('network.refresh'))).data.enforcement.review, true);
  assert.deepEqual(f.gateway.changed, []);
  await f.success(f.action('backup.resume'));
  assert.equal((await f.state()).backupReview, null);
  assert.equal((await f.success(f.query('/api/login', { password: PASSWORD }))).status, 200);
});

test('deleting a member transfers devices, revokes their session, and retains request history', async (t) => {
  const f = await localServer(t);
  const first = await f.addPerson('مقدم طلب سابق');
  const second = await f.addPerson('فرد مستلم');
  const deviceId = await f.addDevice('هاتف منقول', first, MAC_A);
  const child = await f.pair(deviceId, first);
  const request = (await f.success(f.action('request.create', { deviceId, minutes: 5, clientId: 'deleted-member-01' }, child))).data.id;
  await f.success(f.action('chat.send', { personId: first, text: 'محادثة فرد سيحذف', clientId: 'deleted-chat-01' }, child));
  assert.equal((await f.action('person.remove', { id: first })).status, 409);
  const response = await f.success(f.action('person.remove', { id: first, reassignTo: second }));
  assert.deepEqual(response.data.reassignedDeviceIds, [deviceId]);
  assert.equal(response.data.state.devices[0].p, second);
  assert.equal(response.data.state.chatMessages.length, 0);
  assert.equal(response.data.state.requests.find((row) => row.id === request).requesterName, 'مقدم طلب سابق');
  assert.equal((await f.action('request.decide', { id: request, approve: true })).status, 409);
  assert.equal((await f.query('/api/state', undefined, child)).status, 401);
});

test('owner recovery endpoint invalidates old sessions and forces the new password', async (t) => {
  const f = await localServer(t);
  const codes = (await f.success(f.action('security.recovery.codes', { password: PASSWORD }))).data.recoveryCodes;
  assert.equal(codes.length, 8);
  const newPassword = '00987654';
  assert.equal((await f.query('/api/recover', { recoveryCode: codes[0], newPassword: newPassword.slice(1) })).status, 400);
  const recovered = await f.success(f.query('/api/recover', { recoveryCode: codes[0], newPassword }));
  assert.match(recovered.headers['set-cookie'][0], /Max-Age=0/);
  assert.equal((await f.query('/api/state', undefined, f.owner)).status, 401);
  assert.equal((await f.query('/api/login', { password: PASSWORD })).status, 401);
  await f.success(f.query('/api/login', { password: newPassword }));
  assert.equal((await f.query('/api/recover', { recoveryCode: codes[0], newPassword: PASSWORD })).status, 401);
});

test('router inspection and bundled setup tools are local-owner only and read-only', async (t) => {
  const toolsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'family-nito-tools-'));
  t.after(() => fs.rmSync(toolsDirectory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(toolsDirectory, 'MawaeedAlNet-Setup-1.7.1.exe'), 'fixture setup payload');
  fs.writeFileSync(path.join(toolsDirectory, 'FamilyNito-V8-OpenWrt-8.0.31.zip'), 'fixture OpenWrt payload');
  const inspected = [];
  const phoneOrigin = 'https://family.fixture.ts.net';
  const phone = { 'X-Forwarded-Host': 'family.fixture.ts.net', 'X-Forwarded-Proto': 'https',
    'Tailscale-User-Login': 'owner@example.test', Origin: phoneOrigin };
  const f = await localServer(t, 0, {
    phoneOrigin, routerToolsDirectory: toolsDirectory,
    inspectRouter: async fields => {
      inspected.push(fields);
      return { address: '192.168.3.1', reachable: true, detection: 'reported',
        identity: { name: 'Huawei WiFi AX3 — WS7100 V2', status: 'vendorPage' } };
    },
  });
  const inspect = { action: 'network.inspect', address: '192.168.3.1', model: 'WS7100 V2', password: 'ignored' };
  assert.equal((await f.query('/api/action', inspect, f.owner, phone)).status, 403);
  assert.equal((await f.query('/api/action', inspect)).status, 401);
  const member = await f.addPerson('فرد اختبار الشبكة');
  const deviceId = await f.addDevice('هاتف', member, MAC_A);
  const child = await f.pair(deviceId, member);
  assert.equal((await f.query('/api/action', inspect, child)).status, 403);
  assert.equal(inspected.length, 0);
  const result = await f.success(f.query('/api/action', inspect, f.owner));
  assert.equal(result.data.inspection.identity.status, 'vendorPage');
  assert.equal(result.data.state.network.canInspect, true);
  assert.ok(result.data.state.network.catalog.some(router => router.model === 'WS7100 V2' && router.status === 'connector'));
  assert.deepEqual(inspected, [{ address: '192.168.3.1', model: 'WS7100 V2' }]);
  const typed = await f.success(f.query('/api/action', { action: 'network.inspect', address: '192.168.3.1', model: '', hint: 'ZTE MF289F' }, f.owner));
  assert.equal(typed.data.inspection.typed.name, 'ZTE MF289F');
  assert.equal(typed.data.inspection.typed.identity.id, 'unknown');
  assert.equal(typed.data.inspection.typed.brand.id, 'zte');
  inspected.pop();
  assert.deepEqual(f.gateway.changed, []);
  assert.equal((await f.query('/api/state', undefined, f.owner, phone)).data.state.network.canInspect, false);
  assert.equal(result.data.state.network.tools.huawei, undefined);
  assert.equal((await f.query('/api/router-tool?type=huawei', undefined, f.owner)).status, 404);
  const toolkit = result.data.state.network.tools.openwrt;
  assert.equal((await f.query(toolkit)).status, 403);
  assert.equal((await f.query(toolkit, undefined, f.owner, phone)).status, 403);
  assert.equal((await f.query(toolkit, undefined, child)).status, 403);
  const download = await f.success(f.query(toolkit, undefined, f.owner));
  assert.match(download.headers['content-disposition'], /attachment; filename="FamilyNito-V8-OpenWrt-8.0.31.zip"/);
  assert.equal(download.raw.toString(), 'fixture OpenWrt payload');
  assert.equal((await f.query('/api/router-tool?type=..%2Fserver.cjs', undefined, f.owner)).status, 404);
});

test('router credential verification is restricted, uses a known local target and never returns credentials', async (t) => {
  const address = '192.168.8.1';
  const model = 'B315s-936';
  const valid = { action: 'network.verifyRouter', address, model, username: 'owner-router', password: 'router-fixture-only' };
  const seen = [];
  const phoneOrigin = 'https://family.fixture.ts.net';
  const phone = { 'X-Forwarded-Host': 'family.fixture.ts.net', 'X-Forwarded-Proto': 'https',
    'Tailscale-User-Login': 'owner@example.test', Origin: phoneOrigin };
  const f = await localServer(t, 0, {
    phoneOrigin,
    routerAuthTarget: fields => fields.address === address && fields.model === model
      ? { address, model, localAddress: '192.168.8.2' } : null,
    verifyRouter: async target => {
      seen.push(target);
      return target.password === valid.password ? { ok: true, model, deviceCount: 3 } : { ok: false, code: 'loginFailed' };
    },
  });
  assert.equal((await f.query('/api/action', valid, f.owner, phone)).status, 403);
  assert.equal((await f.query('/api/action', valid)).status, 401);
  const person = await f.addPerson('فرد اختبار التحقق');
  const deviceId = await f.addDevice('هاتف', person, MAC_A);
  const child = await f.pair(deviceId, person);
  assert.equal((await f.query('/api/action', valid, child)).status, 403);
  const run = overrides => f.query('/api/action', { ...valid, ...overrides }, f.owner);
  assert.equal((await run({ model: 'WS7100 V2' })).data.code, 'invalidRouterTarget');
  assert.equal((await run({ password: '' })).data.code, 'invalidRouterCredentials');
  assert.deepEqual(seen, []);
  const rejected = await run({ password: 'wrong-fixture-only' });
  assert.equal(rejected.status, 422);
  assert.equal(rejected.data.code, 'loginFailed');
  const checked = await f.success(run({}));
  assert.equal(checked.data.state.network.canVerifyRouter, true);
  assert.deepEqual(checked.data.verification, { address, model, name: 'Huawei B315s-936', deviceCount: 3 });
  assert.equal(seen[1].password, valid.password);
  assert.equal(checked.raw.includes(valid.password), false);
  assert.deepEqual(f.gateway.changed, []);
});

test('built-in Huawei connection shows the router inventory and uses the same scoped device controls', async (t) => {
  const address = '192.168.1.1';
  const model = 'H138-380';
  const valid = { action: 'network.connectRouter', address, model, username: 'admin', password: 'router-fixture-only' };
  const fingKey = 'test-local-fing-key';
  const gateway = testGateway();
  let dhcpSeen = null;
  const notices = [];
  const wifiChanges = [];
  let wifiNow = { networks: [{ ssid: 'Home', security: 'wpa2', hidden: false }], securityModes: ['wpa2'], strongest: 'wpa2' };
  gateway.readWifi = async () => wifiNow;
  gateway.setWifi = async (change) => {
    wifiChanges.push(change);
    wifiNow = { ...wifiNow, networks: [{ ...wifiNow.networks[0], hidden: change.hidden ?? wifiNow.networks[0].hidden }] };
    return wifiNow;
  };
  const read = gateway.read;
  gateway.read = async () => {
    const report = await read();
    return { ...report, router: { host: address, model: 'GHTelcom H138-380' }, inventoryCapturedAt: Date.now(),
      devices: [...report.devices.map(device => ({ ...device, presence: 'connected',
        ...(device.mac === ADMIN_MAC ? { inventoryAddress: '192.168.1.60' } : {}),
        ...(device.mac === MAC_B ? { inventoryAddress: '192.168.1.61' } : {}) })),
        { mac: '02:00:00:00:00:99', name: 'Offline fixture', known: false, canControl: false, presence: 'offline' }] };
  };
  const phoneOrigin = 'https://family.fixture.ts.net';
  const phone = { 'X-Forwarded-Host': 'family.fixture.ts.net', 'X-Forwarded-Proto': 'https',
    'Tailscale-User-Login': 'owner@example.test', Origin: phoneOrigin };
  let configured = false;
  let attempts = 0;
  let fingReads = 0;
  let stabilized = 0;
  const bankCalls = [];
  let localReads = 0;
  let fingAvailable = true;
  let closed = false;
  const routerService = {
    configured: () => configured,
    connect: async (input, stillAuthorized) => {
      attempts++;
      assert.equal(stillAuthorized(), true);
      if (input.password !== valid.password) throw Object.assign(new Error('rejected'), { code: 'loginFailed' });
      configured = true;
      return { gateway, report: await gateway.read(), localAddress: '192.168.1.2' };
    },
    close: async () => { closed = true; },
  };
  const f = await localServer(t, 0, { gateway: null, routerService, phoneOrigin,
    inventoryInterfaces: () => ({ wifi: [{ address: '192.168.1.2', netmask: '255.255.255.0', internal: false }] }),
    checkFing: async (key) => ({ status: key === fingKey ? 'ready' : 'rejected', devices: [] }),
    onNotify: (account, topic, message) => notices.push({ account, topic, message }),
    stabilizeFing: async () => { stabilized++; },
    dhcpWatcher: ({ onSeen }) => { dhcpSeen = onSeen; return { start() {}, status: () => 'ready', close() {} }; },
    checkFingerbank: async (key) => ({ status: key === 'fingerbankKey0123456789AB' ? 'ready' : 'rejected', devices: [] }),
    readFingerbankTypes: async (key, peers) => {
      assert.equal(key, 'fingerbankKey0123456789AB');
      bankCalls.push(peers.map((peer) => peer.mac));
      return { status: 'ready', devices: peers.filter((peer) => peer.mac === MAC_B)
        .map((peer) => ({ mac: peer.mac, address: peer.address, type: 'جوال', model: 'iPhone' })) };
    },
    readFingTypes: async (key, peers) => {
      fingReads++;
      assert.equal(key, fingKey);
      assert.equal(peers.length, 2);
      if (!fingAvailable) throw new Error('Fing is stopped');
      return { status: 'ready', devices: [
        { mac: ADMIN_MAC, address: '192.168.1.60', type: 'جوال' },
        { mac: MAC_B, address: '192.168.1.61', type: 'تلفزيون' },
        { mac: MAC_A, address: '192.168.1.100', type: 'كاميرا' },
      ] };
    },
    detectAdvertisedTypes: async (local, peers) => {
      localReads++;
      assert.equal(local, '192.168.1.2');
      assert.deepEqual(peers, [{ mac: MAC_B, address: '192.168.1.61' }, { mac: ADMIN_MAC, address: '192.168.1.60' }]);
      return [{ mac: ADMIN_MAC, address: '192.168.1.60', type: 'طابعة' }];
    },
    detectUpnpTypes: async () => [{ mac: ADMIN_MAC, address: '192.168.1.60', type: 'طابعة' },
      { mac: MAC_A, address: '192.168.1.200', type: 'كاميرا' }],
    routerAuthTarget: fields => fields.address === address && fields.model === model
      ? { address, model, localAddress: '192.168.1.2' } : null });
  t.after(() => assert.equal(closed, true));
  assert.equal((await f.state()).network.canConnectRouter, true);
  assert.deepEqual((await f.state()).discovered, []);
  assert.equal((await f.query('/api/action', valid)).status, 401);
  assert.equal((await f.query('/api/action', valid, f.owner, phone)).status, 403);
  assert.equal(attempts, 0);
  const rejected = await f.query('/api/action', { ...valid, password: 'wrong' }, f.owner);
  assert.equal(rejected.data.code, 'loginFailed');
  assert.deepEqual((await f.state()).discovered, []);
  const linked = await f.success(f.query('/api/action', valid, f.owner));
  assert.equal(linked.raw.includes(valid.password), false);
  assert.equal(linked.data.verification.connected, true);
  assert.equal(linked.data.verification.deviceCount, 3);
  assert.equal(linked.data.state.network.ready, true);
  assert.equal(linked.data.state.discovered.find(d => d.mac === ADMIN_MAC).canControl, false);
  assert.equal(linked.data.state.deviceInventory.current, true);
  assert.equal(linked.data.state.deviceInventory.canRecordReview, true);
  assert.ok(linked.data.state.deviceInventory.devices.some((device) => device.presence === 'connected' && /^\d+\.\d+\.\d+\.\d+$/.test(device.address)));
  assert.equal((await f.success(f.action('network.wifi.read'))).data.wifi.networks[0].ssid, 'Home');
  assert.equal((await f.action('network.wifi.update', { hidden: true, ownerPassword: 'wrong-owner' })).status, 401);
  assert.equal((await f.action('network.wifi.update', { password: 'short', passwordConfirm: 'short', ownerPassword: PASSWORD })).data.code, 'invalidWifiPassword');
  assert.equal((await f.action('network.wifi.update', { password: 'new-wifi-pass', passwordConfirm: 'other-pass', ownerPassword: PASSWORD })).data.code, 'wifiPasswordMismatch');
  assert.equal((await f.action('network.wifi.update', { ownerPassword: PASSWORD })).data.code, 'noWifiChange');
  assert.deepEqual(wifiChanges, []);
  const hidden = await f.success(f.action('network.wifi.update', { hidden: true, password: 'new-wifi-pass', passwordConfirm: 'new-wifi-pass', ownerPassword: PASSWORD }));
  assert.equal(hidden.data.wifi.networks[0].hidden, true);
  assert.deepEqual(wifiChanges, [{ hidden: true, password: 'new-wifi-pass' }]);
  assert.equal(hidden.raw.includes('new-wifi-pass'), false);
  const guest = await f.success(f.action('network.wifi.update', { guestEnabled: true, guestPassword: 'guest-wifi-9', ownerPassword: PASSWORD }));
  assert.deepEqual(wifiChanges.at(-1), { guest: { enabled: true, password: 'guest-wifi-9' } });
  assert.equal(guest.raw.includes('guest-wifi-9'), false);
  assert.equal((await f.query('/api/action', { action: 'network.wifi.read' }, f.owner, phone)).status, 403);
  const reviewFields = { mac: MAC_B, binding: linked.data.state.deviceInventory.router, name: 'جهاز الاختبار', type: 'كمبيوتر', decision: 'approved' };
  assert.equal((await f.action('network.deviceReview', { ...reviewFields, binding: 'previous-link' })).status, 409);
  const reviewed = (await f.success(f.action('network.deviceReview', reviewFields))).data.state;
  const reviewedDevice = reviewed.deviceInventory.devices.find(d => d.mac === MAC_B);
  assert.equal(reviewedDevice.review.name, reviewFields.name);
  assert.equal(reviewedDevice.review.type, reviewFields.type);
  assert.equal(reviewedDevice.review.decision, 'approved');
  assert.deepEqual(gateway.changed, []);
  assert.equal((await f.action('network.identifyDevice', { mac: MAC_A, type: 'جوال' })).status, 403);
  const types = await f.success(f.action('network.detectDeviceTypes'));
  assert.ok(Number.isInteger(types.data.identifiedCount));
  const advertised = types.data.state.deviceInventory.devices.find(d => d.mac === ADMIN_MAC);
  assert.equal(advertised.type, 'طابعة');
  assert.equal(advertised.typeSource, 'network');
  assert.deepEqual({ ...types.data.typeScan, at: 0 }, { at: 0, localSetup: true, connected: 3,
    routerAddresses: 2, eligible: 2, dnsMatches: 1, upnpMatches: 1, localMatches: 1,
    fingAllowed: true, fingStatus: 'notConfigured', fingReadAt: null, fingMatches: 0,
    fingerbankStatus: null, fingerbankMatches: 0 });
  assert.equal(fingReads, 0);
  const fingSetup = { action: 'network.fing.save', apiKey: fingKey };
  assert.equal((await f.query('/api/action', fingSetup, f.owner, phone)).status, 403);
  assert.equal((await f.action('network.fing.save', { apiKey: 'invalid key' })).status, 400);
  const saved = await f.success(f.query('/api/action', fingSetup, f.owner));
  assert.equal(saved.data.state.fingConfigured, true);
  let fingLink = null;
  for (let i = 0; i < 50 && fingLink?.status !== 'ready'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    fingLink = (await f.state()).fingLink;
  }
  assert.equal(fingLink.status, 'ready');
  const phoneState = (await f.success(f.query('/api/state', undefined, f.owner, phone))).data.state;
  assert.equal(phoneState.fingConfigured, true);
  assert.equal(phoneState.fingLink.status, 'ready');
  assert.equal(phoneState.canConfigureFing, false);
  if (process.platform === 'win32') {
    await f.success(f.action('network.fing.stabilize'));
    assert.equal(stabilized, 1);
  } else assert.equal((await f.action('network.fing.stabilize')).status, 409);
  assert.equal(saved.raw.includes(fingKey), false);
  assert.equal(fingReads, 0);
  const phoneOwner = (await f.success(f.query('/api/login', { password: PASSWORD }, '', phone))).cookie;
  const scanAction = { action: 'network.detectDeviceTypes' };
  assert.equal((await f.query('/api/action', scanAction, '', phone)).status, 401);
  assert.equal((await f.query('/api/action', scanAction, phoneOwner, { ...phone, 'Tailscale-User-Login': '' })).status, 403);
  const remoteScan = await f.success(f.query('/api/action', scanAction, phoneOwner, phone));
  assert.equal(fingReads, 1);
  assert.equal(localReads, 1);
  assert.equal(remoteScan.raw.includes(fingKey), false);
  assert.equal(remoteScan.data.typeScan.localSetup, false);
  assert.equal(remoteScan.data.typeScan.fingAllowed, true);
  assert.equal(remoteScan.data.typeScan.fingStatus, 'ready');
  assert.ok(Number.isSafeInteger(remoteScan.data.typeScan.fingReadAt));
  assert.equal(remoteScan.data.typeScan.fingMatches, 1);
  const remoteInventory = remoteScan.data.state.deviceInventory.devices;
  assert.deepEqual(remoteInventory.find(d => d.mac === MAC_B).type, 'تلفزيون');
  assert.equal(remoteInventory.find(d => d.mac === MAC_B).typeSource, 'fing');
  assert.equal(remoteInventory.find(d => d.mac === ADMIN_MAC).typeSource, 'network');
  assert.equal(remoteScan.data.state.canConfigureFing, false);
  assert.equal((await f.query('/api/action', { action: 'network.fing.remove' }, phoneOwner, phone)).status, 403);
  const withFing = (await f.success(f.action('network.detectDeviceTypes'))).data;
  assert.equal(withFing.typeScan.fingStatus, 'ready');
  assert.equal(withFing.typeScan.fingMatches, 1);
  const withFingInventory = withFing.state.deviceInventory.devices;
  assert.equal(withFingInventory.find(d => d.mac === MAC_B).type, 'تلفزيون');
  assert.equal(withFingInventory.find(d => d.mac === MAC_B).typeSource, 'fing');
  assert.equal(withFingInventory.find(d => d.mac === ADMIN_MAC).typeSource, 'network');
  assert.equal(withFingInventory.find(d => d.mac === MAC_A).type, undefined);
  assert.equal((await f.action('network.fingerbank.save', { apiKey: 'bad key' })).status, 400);
  const savedBank = await f.success(f.action('network.fingerbank.save', { apiKey: 'fingerbankKey0123456789AB' }));
  assert.equal(savedBank.data.state.fingerbankLink.status, 'checking');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await f.success(f.action('network.refresh'))).data.state.fingerbankLink.status, 'ready');
  fingAvailable = false;
  const withBank = (await f.success(f.action('network.detectDeviceTypes'))).data;
  fingAvailable = true;
  assert.deepEqual(bankCalls, [[MAC_B]]);
  assert.equal(withBank.typeScan.fingerbankStatus, 'ready');
  const bankDevice = withBank.state.deviceInventory.devices.find(d => d.mac === MAC_B);
  assert.equal(bankDevice.type, 'جوال');
  assert.equal(bankDevice.typeSource, 'fingerbank');
  assert.equal(JSON.stringify(withBank).includes('fingerbankKey0123456789AB'), false);
  await f.success(f.action('network.detectDeviceTypes'));
  assert.equal(bankCalls.length, 1);
  await f.success(f.action('network.fingerbank.remove'));
  fingAvailable = false;
  const withoutFing = (await f.success(f.action('network.detectDeviceTypes'))).data;
  assert.equal(withoutFing.state.deviceInventory.devices.find(d => d.mac === MAC_A).type, undefined);
  dhcpSeen({ mac: MAC_A, hostname: '' }, { type: 'جوال', model: 'Apple iPhone / iPad', os: 'iOS' });
  const viaDhcp = (await f.state()).deviceInventory.devices.find(d => d.mac === MAC_A);
  assert.deepEqual([viaDhcp.type, viaDhcp.typeSource, viaDhcp.model], ['جوال', 'dhcp', 'Apple iPhone / iPad']);
  assert.deepEqual((await f.state()).dhcpWatch, { status: 'ready', known: 1 });
  assert.equal(withoutFing.typeScan.fingStatus, 'unavailable');
  assert.equal(withoutFing.typeScan.localMatches, 1);
  fingAvailable = true;
  await f.success(f.action('network.detectDeviceTypes'));
  const removed = (await f.success(f.action('network.fing.remove'))).data.state;
  assert.equal(removed.fingConfigured, false);
  assert.equal(removed.deviceInventory.devices.find(d => d.mac === MAC_B).type, undefined);
  assert.equal(removed.deviceInventory.devices.find(d => d.mac === ADMIN_MAC).typeSource, 'network');
  assert.equal(types.data.state.deviceInventory.devices.some((device) => device.address === '192.168.1.60'), true);
  assert.deepEqual(linked.data.state.deviceInventory.devices.find(d => d.presence === 'offline'),
    { mac: '02:00:00:00:00:99', name: 'Offline fixture', lastSeenAt: null, presence: 'offline' });
  assert.equal(linked.data.state.discovered.some(d => d.mac === '02:00:00:00:00:99'), false);
  assert.equal(notices.some((notice) => notice.topic === 'device'), false);
  gateway.devices.push({ mac: '02:00:00:00:00:77', name: 'Visitor-Phone', currentPaused: false, explicitPaused: false, known: true, canControl: true });
  await f.success(f.action('network.refresh'));
  await f.success(f.action('network.refresh'));
  const fresh = notices.filter((notice) => notice.topic === 'device');
  assert.equal(fresh.length, 1);
  assert.match(fresh[0].message, /Visitor-Phone/u);
  gateway.devices.pop();
  const tagged = await f.success(f.action('network.deviceLabel', { mac: '02:00:00:00:00:99', alias: 'طابعة الصالة', type: 'طابعة' }));
  const labeledDevice = tagged.data.state.deviceInventory.devices.find(d => d.mac === '02:00:00:00:00:99');
  assert.equal(labeledDevice.alias, 'طابعة الصالة');
  assert.equal(labeledDevice.userType, 'طابعة');
  assert.equal(labeledDevice.presence, 'offline');
  assert.deepEqual(gateway.changed, []);
  const member = await f.addPerson('فرد اختبار الربط');
  const id = await f.addDevice('هاتف', member, MAC_A);
  const child = await f.pair(id, member);
  assert.equal((await f.query('/api/state', undefined, child)).data.state.deviceInventory, undefined);
  assert.equal((await f.query('/api/action', valid, child)).status, 403);
  assert.equal((await f.query('/api/action', fingSetup, child)).status, 403);
  assert.equal((await f.query('/api/action', scanAction, child, phone)).status, 403);
  assert.equal((await f.action('network.deviceReview', reviewFields, child)).status, 403);
  await f.success(f.action('policy.setState', { target: `d${id}`, state: 2 }));
  await f.success(f.action('policy.setState', { target: `d${id}`, state: 0 }));
  assert.deepEqual(gateway.changed, [{ mac: MAC_A, paused: true }, { mac: MAC_A, paused: false }]);
});

test('a verified content connection applies the complete policy and protects the admin device', async (t) => {
  const gateway = testGateway();
  const originalRead = gateway.read;
  const contentRevision = ({ policies }) => createHash('sha256').update(JSON.stringify(policies)).digest('hex');
  let applied = [];
  let accept = true;
  let contentReady = true;
  gateway.contentRevision = contentRevision;
  gateway.read = async () => {
    const report = await originalRead();
    return { ...report, capabilities: { ...report.capabilities, contentPolicy: contentReady },
      content: { ready: contentReady, revision: contentReady ? contentRevision({ policies: applied }) : null } };
  };
  gateway.setContent = async ({ policies }) => {
    if (accept) applied = structuredClone(policies);
    return { ...await gateway.read(), changed: accept };
  };
  const f = await localServer(t, 0, { gateway });
  const personId = await f.addPerson('فرد لاختبار فلترة المحتوى');
  const childId = await f.addDevice('هاتف للاختبار', personId, MAC_A);
  await f.addDevice('جهاز إدارة', personId, ADMIN_MAC);
  const child = await f.pair(childId, personId);
  await f.success(f.action('settings.update', { key: 'essentialDomains', value: ['safety.example'] }));
  const restriction = await f.success(f.action('policy.setState', { target: `d${childId}`, state: 2 }));
  assert.equal(restriction.data.enforcement.content, true);
  assert.equal(restriction.data.state.devices.find((device) => device.id === childId).contentStatus, 'applied');
  assert.deepEqual(applied.map(({ mac, allowDomains, blockAll }) => ({ mac, allowDomains, blockAll })),
    [{ mac: MAC_A, allowDomains: ['safety.example'], blockAll: true }]);
  assert.deepEqual(gateway.changed, []);
  assert.equal((await f.state(child)).accessNotice.kind, 'limited');
  contentReady = false;
  const unverified = await f.success(f.action('network.refresh'));
  assert.equal(unverified.data.enforcement.failed, 1);
  assert.equal(unverified.data.state.devices.find((device) => device.id === childId).state, null);
  assert.equal((await f.state(child)).accessNotice, null);
  assert.deepEqual(gateway.changed, []);
  contentReady = true;
  accept = false;
  const removal = await f.success(f.action('policy.setState', { target: `d${childId}`, state: 0 }));
  assert.equal(removal.data.enforcement.failed, 1);
  assert.equal(removal.data.state.devices.find((device) => device.id === childId).contentStatus, 'failed');
  assert.equal(removal.data.state.devices.find((device) => device.id === childId).state, null);
  accept = true;
  await f.success(f.action('network.refresh'));
  assert.deepEqual(applied, []);
  assert.equal((await f.state(child)).accessNotice.kind, 'available');
});

test('the private phone route enforces HTTPS identity and sends opt-in alerts without family content', async (t) => {
  const sent = [];
  const phoneOrigin = 'https://home.fixture.ts.net';
  const pushProvider = {
    generateVAPIDKeys: () => ({ publicKey: 'fixture-public-key', privateKey: 'fixture-private-key' }),
    sendNotification: async (subscription, payload) => { sent.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) }); },
  };
  const f = await localServer(t, 0, { phoneOrigin, pushProvider });
  const tailnet = { 'X-Forwarded-Host': 'home.fixture.ts.net', 'X-Forwarded-Proto': 'https', 'Tailscale-User-Login': 'owner@example.test' };
  assert.equal((await f.query('/', undefined, '', { ...tailnet, 'Tailscale-User-Login': '' })).status, 403);
  assert.equal((await f.query('/api/mobile-qr')).status, 401);
  const qr = await f.success(f.query('/api/mobile-qr', undefined, f.owner));
  assert.equal(qr.headers['content-type'], 'image/gif');
  assert.equal(qr.headers['cache-control'], 'no-store');
  assert.match(qr.raw.toString('ascii', 0, 6), /^GIF8[79]a$/);
  assert.equal((await f.query('/api/login', { password: PASSWORD }, '', tailnet)).status, 403);
  const login = await f.success(f.query('/api/login', { password: PASSWORD }, '', { ...tailnet, Origin: phoneOrigin }));
  assert.match(login.headers['set-cookie'][0], /HttpOnly; SameSite=Strict; Secure/);
  const ownerAction = (action, fields) => f.query('/api/action', { action, ...fields }, login.cookie, { ...tailnet, Origin: phoneOrigin });
  const person = await f.addPerson('عائلة اختبار الإشعارات');
  const device = await f.addDevice('هاتف اختبار الإشعارات', person, MAC_A);
  const child = await f.pair(device, person);
  assert.equal((await f.query('/api/mobile-qr', undefined, child)).status, 403);
  const key = createECDH('prime256v1').generateKeys().toString('base64url');
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/example-test',
    keys: { p256dh: key, auth: Buffer.alloc(16, 7).toString('base64url') } };
  assert.equal((await f.action('push.subscribe', { subscription })).status, 403);
  assert.equal((await ownerAction('push.subscribe', { subscription: { ...subscription, endpoint: 'https://192.168.0.1/push' } })).status, 400);
  await f.success(ownerAction('push.subscribe', { subscription }));
  const urgent = { personId: person, clientId: 'urgent-phone-route' };
  await f.success(f.action('chat.urgent', urgent, child));
  await f.success(f.action('chat.urgent', urgent, child));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].topic, 'urgent');
  assert.equal(sent[0].message.includes('هاتف اختبار الإشعارات'), false);
  await f.success(f.query('/api/logout', {}, login.cookie, { ...tailnet, Origin: phoneOrigin }));
  await f.success(f.action('chat.urgent', { ...urgent, clientId: 'urgent-after-logout' }, child));
  assert.equal(sent.length, 1);
});

test('phone setup runs only for the owner on the computer and reports its progress', async (t) => {
  const route = '/api/phone-setup';
  const phoneOrigin = 'https://home.fixture.ts.net';
  const tailnet = { 'X-Forwarded-Host': 'home.fixture.ts.net', 'X-Forwarded-Proto': 'https',
    'Tailscale-User-Login': 'owner@example.test', Origin: phoneOrigin };
  const completed = Promise.withResolvers();
  const modes = [];
  const firewallRequests = [];
  const result = { status: 'warning', message: 'يتطلب إذنًا لإكمال إعداد شبكة البيت.',
    helpUrl: 'https://support.google.com/pixelphone/answer/2844832' };
  const f = await localServer(t, 0, { phoneOrigin, configurePhone(mode, _signal, firewall) {
    modes.push(mode);
    firewallRequests.push(firewall);
    return completed.promise;
  } });
  const phoneOwner = (await f.success(f.query('/api/login', { password: PASSWORD }, '', tailnet))).cookie;
  const person = await f.addPerson('فرد اختبار إعداد الجوال');
  const device = await f.addDevice('جوال الاختبار', person, MAC_A);
  const child = await f.pair(device, person);
  assert.equal((await f.state()).canConfigurePhone, true);
  assert.notEqual((await f.state(child)).canConfigurePhone, true);
  assert.notEqual((await f.success(f.query('/api/state', undefined, phoneOwner, tailnet))).data.state.canConfigurePhone, true);

  for (const fields of [undefined, { mode: 'home' }]) {
    assert.equal((await f.query(route, fields)).status, 401);
    assert.equal((await f.query(route, fields, child)).status, 403);
    assert.equal((await f.query(route, fields, phoneOwner, tailnet)).status, 403);
  }
  assert.equal((await f.query(route, { mode: 'unknown' }, f.owner)).status, 400);
  assert.equal((await f.query(route, { mode: 'remote', firewall: true }, f.owner)).status, 400);
  assert.equal((await f.query(route, { mode: 'home' }, f.owner, { Origin: 'https://unrelated.fixture' })).status, 403);
  assert.deepEqual(modes, []);

  try {
    const started = await f.query(route, { mode: 'home' }, f.owner);
    assert.equal(started.status, 202);
    assert.equal(started.data.setup.mode, 'home');
    assert.equal(started.data.setup.status, 'running');
    assert.equal(started.data.setup.firewall, false);
    assert.equal((await f.success(f.query(route, undefined, f.owner))).data.setup.status, 'running');
    assert.equal((await f.query(route, { mode: 'remote' }, f.owner)).status, 409);
    assert.deepEqual(modes, ['home']);
    completed.resolve(result);
    const setup = await until(async () => {
      const response = await f.success(f.query(route, undefined, f.owner));
      return response.data.setup.status === 'warning' && response.data.setup;
    });
    assert.equal(setup.mode, 'home');
    assert.equal(setup.message, result.message);
    assert.equal(setup.helpUrl, result.helpUrl);
    assert.deepEqual(firewallRequests, [false]);
    const firewall = await f.query(route, { mode: 'home', firewall: true }, f.owner);
    assert.equal(firewall.status, 202);
    assert.equal(firewall.data.setup.firewall, true);
    assert.deepEqual(firewallRequests, [false, true]);
  } finally {
    completed.resolve(result);
  }
});

test('parent Wi-Fi notices require confirmed association, sustained restricted absence and fresh supported reads', async (t) => {
  const gateway = testGateway();
  const read = gateway.read;
  const setPaused = gateway.setPaused;
  let clock = Date.now();
  let radioReady = true;
  let associatedMacs = [MAC_A, MAC_B];
  const wifiPresence = () => ({ configured: true, ready: radioReady, associatedMacs, capturedAt: clock });
  gateway.read = async () => ({ ...await read(), wifiPresence: wifiPresence() });
  gateway.setPaused = async (...args) => ({ ...await setPaused(...args), wifiPresence: wifiPresence() });
  const f = await localServer(t, 0, { gateway, wifiNow: () => clock });
  const childId = await f.addPerson('ابن لاختبار الرصد');
  const watched = await f.addDevice('هاتف الاختبار', childId, MAC_A);
  const other = await f.addDevice('هاتف آخر', childId, MAC_B);
  const child = await f.pair(watched, childId);
  assert.equal((await f.action('device.wifiAlert', { id: watched, enabled: true }, child)).status, 403);
  await f.success(f.action('device.wifiAlert', { id: watched, enabled: true }));
  assert.equal((await f.state()).devices.find((device) => device.id === other).wifiAlert, undefined);
  clock += 8000;
  await f.success(f.action('policy.setState', { target: `d${watched}`, state: 2 }));
  associatedMacs = [];
  const row = gateway.devices.find((device) => device.mac === MAC_A);
  row.known = false;
  row.canControl = false;
  const readAfter = async (ms) => {
    clock += ms;
    return (await f.success(f.action('network.refresh'))).data.state.wifiAlerts;
  };
  assert.equal((await readAfter(8000)).length, 0);
  assert.equal((await readAfter(30000)).length, 0);
  radioReady = false;
  await readAfter(30000);
  radioReady = true;
  assert.equal((await readAfter(30000)).length, 0);
  assert.equal((await readAfter(30000)).length, 0);
  row.known = true;
  row.canControl = true;
  associatedMacs = [MAC_A];
  await readAfter(8000);
  associatedMacs = [];
  row.known = false;
  row.canControl = false;
  await readAfter(8000);
  await readAfter(30000);
  assert.equal((await readAfter(30000)).length, 0);
  const alerts = await readAfter(30000);
  assert.deepEqual(alerts.map(({ deviceId }) => deviceId), [watched]);
  assert.equal((await readAfter(30000)).length, 1);
  assert.equal((await f.state(child)).wifiAlerts, undefined);
  await f.success(f.action('device.wifiAlert', { id: watched, enabled: false }));
  await f.success(f.action('wifi.events.clear'));
  assert.equal((await readAfter(30000)).length, 0);
});

test('V8 HTTP authenticates the owner and mobile pairing once, rejects cross-origin writes', async (t) => {
  const f = await localServer(t);
  assert.equal((await f.query('/api/state')).status, 401);
  assert.equal((await f.query('/api/mobile-qr', undefined, f.owner)).status, 404);
  assert.match((await f.query('/')).data, /login\.js/);
  const page = await f.query('/', undefined, f.owner);
  assert.match(page.data, /app\.js/);
  assert.match(page.data, /mobile-install\.js/);
  assert.match(page.data, /src="\/logo\.png"/);
  assert.ok(Number(page.headers['content-length']) < 5_000);
  assert.equal(page.headers['cache-control'], 'no-store');
  const logo = await f.success(f.query('/logo.png'));
  assert.ok(logo.headers.etag);
  const manifest = JSON.parse((await f.success(f.query('/manifest.webmanifest'))).data);
  assert.equal(manifest.id, '/');
  assert.equal(manifest.start_url, '/?view=mobile');
  for (const size of [192, 512]) {
    const icon = manifest.icons.find(({ sizes }) => sizes === `${size}x${size}`);
    const { raw } = await f.success(f.query(icon.src));
    assert.equal(raw.readUInt32BE(16), size);
    assert.equal(raw.readUInt32BE(20), size);
  }
  const cachedLogo = await f.query('/logo.png', undefined, '', { 'If-None-Match': logo.headers.etag });
  assert.equal(cachedLogo.status, 304);
  assert.equal(cachedLogo.data, '');
  assert.equal((await f.query('/api/login', { password: 'wrong' })).status, 401);
  assert.equal((await f.query('/api/action', { action: 'report.clear' }, f.owner, { Origin: 'https://example.test' })).status, 403);
  assert.equal((await f.query('/', undefined, f.owner, { Host: 'example.test' })).status, 403);
  const { data } = await f.success(f.action('pair.create', { kind: 'owner' }));
  assert.match(data.invite.code, /^\d{5}$/);
  const phone = await f.success(f.query('/api/join', { code: data.invite.code }));
  assert.match(phone.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  assert.equal((await f.query('/api/join', { code: data.invite.code })).status, 401);
  assert.equal((await f.state(phone.cookie)).actor.role, 'owner');
  await f.success(f.query('/api/logout', {}, phone.cookie));
  assert.equal((await f.query('/api/state', undefined, phone.cookie)).status, 401);
});

test('V8 login and chat remain responsive while the gateway is waiting', async (t) => {
  const f = await localServer(t);
  const id = await f.addPerson('فرد اختبار الانتظار');
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  f.gateway.connection.wait = () => {
    started.resolve();
    return release.promise;
  };
  const network = f.action('network.refresh');
  await started.promise;
  try {
    const local = await Promise.race([
      Promise.all([
        f.success(f.query('/api/login', { password: PASSWORD })),
        f.success(f.action('chat.send', { personId: id, text: 'تصل أثناء انتظار الراوتر', clientId: 'delay-test-01' })),
      ]),
      delay(1200, null, { ref: false }),
    ]);
    assert.ok(local, 'Local operations must complete while the connector response is held.');
    assert.equal(local[1].data.deliveredToServer, true);
  } finally {
    release.resolve();
    await f.success(network);
  }
  const first = await f.state();
  await f.success(f.action('network.refresh'));
  assert.deepEqual((await f.state()).discovered, first.discovered);
});

test('V8 HTTP revokes an approved exception and a pending request atomically when a device moves', async (t) => {
  const gateway = expiringContentGateway();
  const f = await localServer(t, 0, { gateway });
  const first = await f.addPerson('الاسم الأول');
  const second = await f.addPerson('الفرد الثاني');
  const independent = await f.addPerson('الفرد الثالث');
  const target = await f.addDevice('جوال قبل النقل', first, MAC_A);
  await f.addDevice('جوال مستقل', independent, MAC_B);
  const child = await f.pair(target, first);
  await f.success(f.action('mode.set', { mode: 'نوم', target: `p${first}` }));
  await f.success(f.action('mode.set', { mode: 'نوم', target: `p${second}` }));
  assert.deepEqual(gateway.plan.policies.map(row => [row.mac, row.blockAll]), [[MAC_A, true]]);
  const approved = (await f.success(f.action('request.create', { deviceId: target, minutes: 5,
    reason: 'واجب مدرسي', clientId: 'request-approved-001' }, child))).data.id;
  await f.success(f.action('request.decide', { id: approved, approve: true }));
  assert.deepEqual(gateway.plan.policies, []);
  assert.deepEqual(gateway.plan.expirations.map(row => [row.mac, row.fallback.blockAll]), [[MAC_A, true]]);
  assert.equal(gateway.plan.expirations[0].expiresAt - gateway.plan.expirations[0].startsAt, 5 * 60_000);
  const pending = (await f.success(f.action('request.create', { deviceId: target, minutes: 5,
    clientId: 'request-pending-002' }, child))).data.id;
  const before = (await f.state()).requests.find((request) => request.id === approved);
  await f.success(f.action('person.rename', { id: first, n: 'الاسم بعد التعديل' }));
  await f.success(f.action('device.rename', { id: target, n: 'جوال بعد التعديل' }));
  await f.success(f.action('device.assign', { id: target, p: second }));
  assert.deepEqual(gateway.plan.policies.map(row => [row.mac, row.blockAll]), [[MAC_A, true]]);
  assert.equal(gateway.plan.expirations, undefined);
  assert.equal((await f.query('/api/state', undefined, child)).status, 401);
  await f.success(f.action('device.assign', { id: target, p: first }));
  assert.equal((await f.action('request.decide', { id: pending, approve: true })).status, 409);
  assert.equal((await f.action('request.decide', { id: approved, approve: true })).status, 409);
  const model = await f.state();
  const record = model.requests.find((request) => request.id === approved);
  for (const key of ['requesterId', 'requesterName', 'd', 'deviceName', 'deviceType', 'createdAt', 'assignmentVersion', 'decidedAt']) {
    assert.equal(record[key], before[key]);
  }
  assert.equal(record.revokedReason, 'assignmentChanged');
  assert.equal(model.requests.find((request) => request.id === pending).status, 'ملغى لتغير الإسناد');
  assert.equal(model.devices.find((device) => device.id === target).state, 2);
  assert.equal(f.gateway.devices.find((device) => device.mac === MAC_B).currentPaused, false);
});

test('a bridge without autonomous expiry keeps the approval pending and never lifts the restriction', async (t) => {
  const f = await localServer(t);
  const person = await f.addPerson('فرد للاختبار');
  const device = await f.addDevice('هاتف اختبار', person, MAC_A);
  const child = await f.pair(device, person);
  await f.success(f.action('mode.set', { mode: 'نوم', target: `p${person}` }));
  const request = (await f.success(f.action('request.create', { deviceId: device, minutes: 1 }, child))).data.id;
  const result = await f.action('request.decide', { id: request, approve: true });
  assert.equal(result.status, 409);
  assert.equal(result.data.code, 'approvalExpiryUnsupported');
  assert.equal((await f.state()).requests.find(row => row.id === request).decidedAt, null);
  assert.deepEqual(f.gateway.changed, [{ mac: MAC_A, paused: true }]);
});

test('V8 HTTP isolates family chat, accepts urgent help with chat closed and revokes a scoped delegate', async (t) => {
  const f = await localServer(t);
  const a = await f.addPerson('الابن الأول');
  const b = await f.addPerson('الابن الثاني');
  const adult = await f.addPerson('ولي مفوّض', true);
  const deviceA = await f.addDevice('جوال الأول', a, MAC_A);
  const deviceB = await f.addDevice('جوال الثاني', b, MAC_B);
  const childA = await f.pair(deviceA, a);
  const childB = await f.pair(deviceB, b);
  const message = { personId: a, text: 'رسالة عائلية داخل الاختبار', clientId: 'first-message-001' };
  await f.success(f.action('chat.send', message, childA));
  await f.success(f.action('chat.send', message, childA));
  assert.equal((await f.state()).chatMessages.length, 1);
  assert.deepEqual((await f.state(childB)).chatMessages, []);
  assert.equal((await f.action('chat.send', message, childB)).status, 403);
  await f.success(f.action('chat.toggle', { personId: a }));
  assert.equal((await f.action('chat.send', { ...message, clientId: 'closed-message-01' }, childA)).status, 403);
  await f.success(f.action('chat.urgent', { personId: a, clientId: 'urgent-message-01' }, childA));
  assert.equal((await f.state()).urgent.length, 1);
  const invite = (await f.success(f.action('grant.create', { personId: adult, adult: true, role: 'limited', days: 1, scope: a }))).data.invite;
  const pending = (await f.success(f.query('/api/join', { code: invite.code }))).cookie;
  assert.match((await f.query('/', undefined, pending)).data, /login\.js/);
  assert.deepEqual((await f.query('/api/delegate/enrollment', undefined, pending)).data, { enrollment: true });
  assert.equal((await f.query('/api/state', undefined, pending)).status, 403);
  assert.equal((await f.action('policy.setState', { target: `d${deviceA}`, state: 2 }, pending)).status, 403);
  const password = 'independent-fixture-delegate-password';
  const setup = (await f.success(f.query('/api/delegate/enrollment/begin', { password }, pending))).data;
  const timestamp = Date.now();
  const factor = authenticatorCode(setup.secret, timestamp);
  const confirmed = await f.success(f.query('/api/delegate/enrollment/confirm', { challenge: setup.challenge, factor }, pending));
  const delegate = confirmed.cookie;
  assert.equal((await f.query('/api/state', undefined, pending)).status, 401);
  assert.deepEqual((await f.state(delegate)).devices.map((device) => device.id), [deviceA]);
  assert.equal((await f.state(delegate)).actor.loginId, setup.loginId);
  assert.deepEqual((await f.state(delegate)).chatMessages, []);
  assert.equal((await f.query('/api/report', undefined, delegate)).status, 403);
  assert.equal((await f.action('policy.setState', { target: `d${deviceB}`, state: 2 }, delegate)).status, 403);
  assert.equal((await f.action('mode.set', { mode: 'نوم', target: `d${deviceA}` }, delegate)).status, 403);
  await f.success(f.action('policy.setState', { target: `d${deviceA}`, state: 2 }, delegate));
  assert.deepEqual(f.gateway.changed, [{ mac: MAC_A, paused: true }]);
  const login = { loginId: setup.loginId, password };
  assert.equal((await f.query('/api/delegate/login', { ...login, factor })).status, 401);
  const relogged = await f.success(f.query('/api/delegate/login', { ...login, factor: authenticatorCode(setup.secret, timestamp + 30000) }));
  assert.equal((await f.state(relogged.cookie)).actor.role, 'delegate');
  await f.success(f.action('grant.revoke', { id: (await f.state()).grants[0].id }));
  assert.equal((await f.query('/api/state', undefined, delegate)).status, 401);
  assert.equal((await f.query('/api/state', undefined, relogged.cookie)).status, 401);
});

test('a full delegate can change only their scoped mode and group cut leaves router administration connected', async (t) => {
  const f = await localServer(t);
  const a = await f.addPerson('الفرد الأول');
  const b = await f.addPerson('الفرد الثاني');
  const adult = await f.addPerson('مفوّض كامل', true);
  const deviceA = await f.addDevice('جهاز الأول', a, MAC_A);
  const deviceB = await f.addDevice('جهاز الثاني', b, MAC_B);
  const admin = await f.addDevice('جهاز إدارة الراوتر', b, ADMIN_MAC);
  await f.success(f.action('mode.set', { mode: 'نوم', target: `p${a}` }));
  assert.deepEqual(f.gateway.changed, [{ mac: MAC_A, paused: true }]);

  const invite = (await f.success(f.action('grant.create', { personId: adult, adult: true, role: 'full', days: 1, scope: b }))).data.invite;
  const pending = (await f.success(f.query('/api/join', { code: invite.code }))).cookie;
  const setup = (await f.success(f.query('/api/delegate/enrollment/begin', { password: 'scoped-delegate-mode-test-password' }, pending))).data;
  const delegate = (await f.success(f.query('/api/delegate/enrollment/confirm', { challenge: setup.challenge,
    factor: authenticatorCode(setup.secret, Date.now()) }, pending))).cookie;
  const scoped = await f.state(delegate);
  assert.deepEqual(scoped.actor.scope, { personId: b });
  assert.deepEqual(scoped.devices.map((device) => device.id), [deviceB, admin]);

  for (const target of [`p${a}`, `d${deviceA}`, 'all']) {
    assert.equal((await f.action('mode.set', { mode: 'عادي', target }, delegate)).status, 403);
  }
  assert.equal((await f.action('policy.setState', { target: `d${deviceA}`, state: 0 }, delegate)).status, 403);
  await f.success(f.action('mode.set', { mode: 'نوم', target: `p${b}` }, delegate));
  await f.success(f.action('mode.set', { mode: 'عادي', target: `p${b}` }, delegate));
  await f.success(f.action('policy.setState', { target: `p${b}`, state: 2 }, delegate));
  await f.success(f.action('policy.setState', { target: `p${b}`, state: 0 }, delegate));

  const ownerState = await f.state();
  assert.equal(ownerState.devices.find(({ id }) => id === deviceA).state, 2);
  assert.equal(ownerState.devices.find(({ id }) => id === deviceB).state, 0);
  assert.equal(ownerState.devices.find(({ id }) => id === admin).protected, true);
  assert.equal(f.gateway.devices.find(({ mac }) => mac === ADMIN_MAC).currentPaused, false);
  assert.deepEqual(f.gateway.changed, [
    { mac: MAC_A, paused: true }, { mac: MAC_B, paused: true }, { mac: MAC_B, paused: false },
    { mac: MAC_B, paused: true }, { mac: MAC_B, paused: false },
  ]);
});

test('V8 HTTP distinguishes offline enforcement and preserves the admin device across all modes', async (t) => {
  const f = await localServer(t);
  const child = await f.addPerson('فرد اختبار الفشل');
  const device = await f.addDevice('جهاز الاختبار', child, MAC_A);
  const admin = await f.addDevice('جهاز الإدارة', child, ADMIN_MAC);
  assert.equal((await f.state()).devices.find((row) => row.id === admin).protected, true);
  const sleep = await f.success(f.action('mode.set', { mode: 'نوم', target: 'all' }));
  assert.equal(sleep.data.enforcement.connected, true);
  f.gateway.connection.available = false;
  const normal = await f.success(f.action('mode.set', { mode: 'عادي', target: 'all' }));
  assert.equal(normal.data.enforcement.connected, false);
  assert.equal(normal.data.state.devices.find((row) => row.id === device).state, null);
  f.gateway.connection.available = true;
  await f.success(f.action('network.refresh'));
  assert.equal((await f.state()).devices.find((row) => row.id === device).state, 0);
  for (const mode of ['مذاكرة', 'ترفيه']) {
    const result = await f.success(f.action('mode.set', { mode, target: 'all' }));
    assert.equal(result.data.state.mode, mode);
    assert.equal(result.data.actionable, false);
  }
  assert.deepEqual(f.gateway.changed, [{ mac: MAC_A, paused: true }, { mac: MAC_A, paused: false }]);
});

test('legacy timed cutoff restores its baseline after acknowledgement loss and server restart', async (t) => {
  const workspace = fs.realpathSync(os.tmpdir());
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(workspace, 'family-nito-legacy-write-')));
  assert.equal(path.dirname(directory), workspace);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const gateway = testGateway();
  const initialTime = Date.now();
  let now = initialTime;
  t.mock.method(Date, 'now', () => now);
  const attempts = [];
  const write = gateway.setPaused;
  gateway.setPaused = async (mac, paused) => {
    attempts.push({ mac, paused });
    if (attempts.length === 1) throw Object.assign(new Error('The connector answer was lost'), { code: 'gatewayTimeout' });
    return write(mac, paused);
  };
  let device;
  await t.test('persist an unconfirmed write', async (step) => {
    const f = await localServer(step, 0, { directory, gateway });
    const child = await f.addPerson('فرد للاختبار');
    device = await f.addDevice('جهاز للاختبار', child, MAC_A);
    const result = await f.success(f.action('device.block', { target: `d${device}`, minutes: 1 }));
    assert.equal(result.data.enforcement.failed, 1);
    assert.equal(result.data.state.devices[0].state, null);
  });
  await t.test('correct a late write from a fresh read after the cutoff expires', async (step) => {
    now = initialTime + 61_000;
    const f = await localServer(step, 0, { directory, gateway });
    const before = await f.success(f.action('network.refresh'));
    assert.equal(before.data.state.blocks.length, 0);
    assert.equal(before.data.state.devices[0].state, 0);
    assert.deepEqual(attempts, [{ mac: MAC_A, paused: true }]);
    const observed = gateway.devices.find((row) => row.mac === MAC_A);
    observed.currentPaused = true;
    await f.success(f.action('network.refresh'));
    assert.deepEqual(attempts, [{ mac: MAC_A, paused: true }]);
    observed.explicitPaused = true;
    const after = await f.success(f.action('network.refresh'));
    assert.equal(after.data.enforcement.confirmed, 1);
    assert.equal(after.data.state.devices[0].state, 0);
    assert.deepEqual(attempts, [{ mac: MAC_A, paused: true }, { mac: MAC_A, paused: false }]);
    assert.equal(gateway.devices.find((row) => row.mac === MAC_B).currentPaused, false);
  });
});

const chromePath = [process.env.FAMILYNITO_TEST_BROWSER, process.env.ProgramFiles &&
  path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe')]
  .find((file) => file && fs.existsSync(file));

async function until(read) {
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(75);
  }
  throw new Error('Expected browser state was not reached.');
}

test('V8 Chrome creates the owner, opens all 13 desktop sections, and controls a fixture device in the mobile viewport',
  { skip: !chromePath, timeout: 45000 }, async (t) => {
    const port = 18817;
    const origin = `http://127.0.0.1:${port}`;
    const f = await localServer(t, port, { origin, password: undefined, inspectRouter: async () => ({
      address: '192.168.3.1', reachable: true, detection: 'reported', reason: 'reported',
      identity: { name: 'Huawei WiFi AX3 — WS7100 V2', model: 'WS7100 V2', status: 'vendorPage' },
      managementUrl: 'http://192.168.3.1/',
    }) });
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'family-nito-chrome-'));
    const browser = spawn(chromePath, ['--headless=new', '--window-size=1280,900', '--no-first-run', '--disable-background-networking',
      '--disable-extensions', '--no-proxy-server', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      `--user-data-dir=${profile}`, 'about:blank'],
    { windowsHide: true, stdio: 'ignore' });
    const closed = new Promise((resolve) => {
      browser.once('close', resolve);
      browser.once('error', resolve);
    });
    let socket;
    try {
      const portFile = path.join(profile, 'DevToolsActivePort');
      const port = await until(() => fs.existsSync(portFile) && Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]));
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      assert.ok(targets.some((target) => target.type === 'page'));
      socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', reject, { once: true });
      });
      let sequence = 0;
      const pending = new Map();
      const browserErrors = [];
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(event.data);
        if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails.text);
        const request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error.message));
        else request.resolve(message.result);
      });
      const command = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
      const run = async (expression) => {
        const response = await command('Runtime.evaluate', { expression, returnByValue: true });
        if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
        return response.result.value;
      };
      await command('Runtime.enable');
      const navigation = await command('Page.navigate', { url: `${origin}/` });
      assert.equal(navigation.errorText, undefined);
      await until(() => run("document.body?.dataset.ownerSetup === 'local' && Boolean(document.querySelector('#owner-setup-form')?.getClientRects().length)"));
      assert.ok(await run("document.querySelector('header .brand-mark img').getBoundingClientRect().width >= 220"));
      const browserPassword = '00123456';
      await run("document.querySelector('#owner-setup-password').focus()");
      await command('Input.insertText', { text: browserPassword.slice(0, -1) });
      assert.equal(await run("document.querySelector('#owner-setup-password').validity.tooShort"), true);
      await command('Input.insertText', { text: browserPassword.at(-1) });
      await run("document.querySelector('#owner-setup-confirmation').focus()");
      await command('Input.insertText', { text: browserPassword });
      assert.equal(await run("document.querySelector('#owner-setup-form').checkValidity()"), true);
      await run("document.querySelector('#owner-setup-form').requestSubmit()");
      await until(() => run("Boolean(document.querySelector('#nav [data-act=tab]'))"));
      const owner = (await f.success(f.query('/api/login', { password: browserPassword }))).cookie;
      const child = (await f.success(f.action('person.add', { n: 'اختبار المتصفح' }, owner))).data.id;
      const controlled = (await f.success(f.action('device.add', { n: 'جوال الاختبار', p: child, mac: MAC_A, type: 'جوال' }, owner))).data.id;
      await f.success(f.action('device.add', { n: 'جهاز مستقل', p: child, mac: MAC_B, type: 'جوال' }, owner));
      await command('Page.reload');
      await until(() => run("Boolean(document.querySelector('#nav [data-act=tab]'))"));
      assert.ok(await run("document.querySelector('header .brand-mark img').getBoundingClientRect().width >= 220"));
      assert.equal(await run("getComputedStyle(document.querySelector('.mobile-brand-tagline')).display"), 'none');
      await run("document.querySelector('#nav [data-value=\"2\"]').click(); document.querySelector('[data-act=manage-view][data-value=add]').click()");
      assert.equal(await run('location.hash'), '#router-devices-connected');
      const inventoryPage = await run('performance.timeOrigin');
      await command('Page.reload');
      await until(() => run(`performance.timeOrigin !== ${inventoryPage} && Boolean(document.querySelector('#router-inventory-search, #dn'))`));
      assert.equal(await run("document.querySelector('#nav [data-value=\"2\"]').classList.contains('active')"), true);
      await run(`document.querySelector('#dn').value = 'اسم قيد الإدخال';
        const search = document.querySelector('#router-inventory-search');
        search.focus(); search.value = 'laserjet'; search.dispatchEvent(new Event('input', { bubbles: true }));`);
      f.gateway.devices.push({ mac: '02:00:00:00:00:95', name: 'HP LaserJet fixture', known: true, canControl: false });
      await f.success(f.action('network.refresh', {}, owner));
      await until(() => run("document.querySelector('#router-device-results')?.textContent.includes('طابعة (تقديري)')"));
      assert.equal(await run("document.activeElement.id + '|' + document.querySelector('#dn').value + '|' + document.activeElement.value"),
        'router-inventory-search|اسم قيد الإدخال|laserjet');
      const tabs = await until(() => run("[...document.querySelectorAll('#nav [data-act=tab]')].map((x) => x.getAttribute('data-value')).join(',')"));
      assert.equal(tabs.split(',').length, 13);
      for (const tab of tabs.split(',')) {
        const title = await run(`document.querySelector('#nav [data-value="${tab}"]').click(); document.querySelector('#body h2').textContent`);
        assert.ok(title.length > 2);
        if (tab === '7') {
          await until(() => run("document.querySelector('a[href=\"http://192.168.3.1/\"]')?.textContent.includes('إدارة الراوتر')"));
          assert.equal(await run("document.querySelector('#body').textContent.includes('WS7100 V2')"), true);
        }
      }
      assert.equal(await run("document.querySelector('#nav [data-value=\"10\"]').click(); document.querySelector('[data-act=mobile-page][data-value=share]').click(); Boolean(document.querySelector('#grantScope'))"), true);
      assert.equal(await run("getComputedStyle(document.querySelector('.phone')).borderInlineStartWidth"), '9px');
      await command('Page.navigate', { url: 'about:blank' });
      await until(() => run("location.href === 'about:blank'"));
      await command('Emulation.setDeviceMetricsOverride', { width: 640, height: 740, deviceScaleFactor: 1, mobile: false });
      await command('Page.navigate', { url: `${origin}/?view=mobile` });
      await until(() => run("Boolean(document.querySelector('.quick-control .quick-device'))"));
      assert.equal(await run('FamilyNitoHomeScreen.isPhone()'), false);
      assert.equal(await run("Boolean(document.querySelector('[data-act=save-page], .mobile-save-hint'))"), false);
      await command('Page.navigate', { url: 'about:blank' });
      await until(() => run("location.href === 'about:blank'"));
      await command('Emulation.setUserAgentOverride', {
        userAgent: 'Mozilla/5.0 (Linux; Android 15; HONOR) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      });
      await command('Emulation.setTouchEmulationEnabled', { enabled: true });
      await command('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
      await command('Page.navigate', { url: `${origin}/?view=mobile` });
      await until(() => run("location.search === '?view=mobile' && Boolean(document.querySelector('.quick-control .quick-device'))"));
      assert.equal(await run('FamilyNitoHomeScreen.isPhone()'), true);
      await until(() => run("document.querySelector('.brand-mark img').naturalWidth > 0"));
      assert.deepEqual(await run(`(() => {
        const mark = document.querySelector('.brand-mark');
        const img = mark.querySelector('img');
        const size = img.getBoundingClientRect();
        const visible = mark.getBoundingClientRect();
        return { enlarged: size.width >= 120,
          artworkFits: size.width <= visible.width + 0.5 && size.height <= visible.height + 0.5,
          background: getComputedStyle(img).backgroundColor,
          blend: getComputedStyle(mark).mixBlendMode };
      })()`), { enlarged: true, artworkFits: true, background: 'rgba(0, 0, 0, 0)', blend: 'normal' });
      assert.equal(await run(`(() => {
        const tagline = document.querySelector('.mobile-brand-tagline small');
        const box = tagline.getBoundingClientRect();
        const logo = document.querySelector('header .brand-mark').getBoundingClientRect();
        const tabs = document.querySelector('.mobile-view-tabs').getBoundingClientRect();
        return tagline.textContent === 'إدارة الإنترنت والحماية الرقمية للعائلة' &&
          parseFloat(getComputedStyle(tagline).fontSize) >= 13 && box.width > 0 &&
          box.top >= logo.bottom && box.bottom <= tabs.top && box.right <= innerWidth && box.left >= 0;
      })()`), true);
      assert.equal(await run(`(() => {
        const title = document.querySelector('.brand-name').getBoundingClientRect();
        const logout = document.querySelector('header [data-act=logout]').getBoundingClientRect();
        return logout.right <= title.left || logout.top >= title.bottom;
      })()`), true);
      assert.deepEqual(await run("[...document.querySelectorAll('.mobile-view-tabs button')].map((button) => button.textContent)"),
        ['التحكم السريع', 'الإدارة الكاملة']);
      assert.equal(await run("document.querySelector('.mobile-save-hint [data-act=save-page]').textContent"), 'تثبيت التطبيق');
      assert.equal(await run("document.querySelector('#nav [data-act=save-page]').textContent"), 'تثبيت التطبيق');
      await run("document.querySelector('.mobile-save-hint [data-act=dismiss-save]').click()");
      const firstPage = await run('performance.timeOrigin');
      await command('Page.reload');
      await until(() => run(`performance.timeOrigin !== ${firstPage} && Boolean(document.querySelector('.quick-control .quick-device'))`));
      assert.equal(await run("Boolean(document.querySelector('.mobile-save-hint'))"), false);
      assert.equal(await run("Boolean(document.querySelector('#nav [data-act=save-page]'))"), true);
      assert.deepEqual(await run("[...document.querySelectorAll('header .header-actions button')].filter((button) => button.getClientRects().length).map((button) => button.dataset.act)"), ['logout']);
      const activate = (action) => run(`document.querySelector('.quick-control [data-act="${action}"][data-value="d${controlled}"]').click()`);
      await activate('pause');
      await until(() => f.gateway.changed.some((change) => change.mac === MAC_A && change.paused));
      await until(() => run("document.querySelector('#notice').textContent.includes('أكد الراوتر إيقاف')"));
      await activate('allow');
      await until(() => f.gateway.changed.some((change) => change.mac === MAC_A && !change.paused));
      assert.deepEqual(f.gateway.changed, [{ mac: MAC_A, paused: true }, { mac: MAC_A, paused: false }]);
      await until(() => run("document.querySelector('#notice').textContent.includes('أكد الراوتر إتاحة')"));
      await run("document.querySelector('[data-act=mobile-display][data-value=detail]').click()");
      // الأقسام على الجوال شبكة تُفتح من زر «الأقسام»
      assert.equal(await run("document.querySelectorAll('#nav .mobile-nav-tabs [data-act=tab]').length"), 0);
      await run("document.querySelector('#nav [data-act=mobile-sections]').click()");
      assert.equal(await run("document.querySelectorAll('#nav .mobile-nav-grid [data-act=tab]').length"), 13);
      assert.equal(await run("getComputedStyle(document.querySelector('#nav .mobile-nav-grid')).gridTemplateColumns.split(' ').length"), 2);
      await run("document.querySelector('#nav [data-act=tab][data-value=\"10\"]').click()");
      await until(() => run("Boolean(document.querySelector('.phone [data-select-device]'))"));
      const mobileLayout = () => run(`(() => {
        const view = document.querySelector('.phone');
        const frame = getComputedStyle(view);
        const content = document.querySelector('#body').getBoundingClientRect();
        const nav = document.querySelector('#nav').getBoundingClientRect();
        return { border: frame.borderInlineStartWidth, shadow: frame.boxShadow,
          fits: document.documentElement.scrollWidth === document.documentElement.clientWidth,
          tabsOnTop: nav.bottom <= content.top,
          width: Math.round(view.getBoundingClientRect().width) };
      })()`);
      const portrait = await mobileLayout();
      assert.equal(portrait.border, '0px');
      assert.equal(portrait.shadow, 'none');
      assert.equal(portrait.fits, true);
      assert.equal(portrait.tabsOnTop, true);
      assert.ok(portrait.width >= 300 && portrait.width <= 320);
      await command('Emulation.setDeviceMetricsOverride', { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
      await until(async () => (await mobileLayout()).width > 880);
      const landscape = await mobileLayout();
      assert.equal(landscape.border, '0px');
      assert.equal(landscape.fits, true);
      assert.equal(landscape.tabsOnTop, true);
      assert.ok(await run("document.querySelector('header .brand-mark img').getBoundingClientRect().width >= 185"));
      assert.deepEqual(browserErrors, []);
    } finally {
      socket?.close();
      browser.kill();
      await closed;
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
    }
  });

test('a saved router link is restored automatically after the router or network comes back', async (t) => {
  const gateway = testGateway();
  let attempts = 0;
  const routerService = {
    configured: () => true,
    connect: async () => { throw new Error('unused'); },
    restore: async () => {
      attempts++;
      if (attempts < 3) throw Object.assign(new Error('offline'), { code: 'unavailable' });
      return { gateway, report: await gateway.read(), localAddress: '192.168.1.2' };
    },
    close: async () => {},
  };
  const f = await localServer(t, 0, { gateway: null, routerService, routerRetryMs: 30 });
  for (let i = 0; i < 100 && !(await f.state()).network.ready; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await f.state()).network.ready, true);
  assert.equal(attempts, 3);
});

test('a single failed router read is retried instead of showing the router as disconnected', async t => {
  const gateway = testGateway();
  const read = gateway.read;
  let failures = 0;
  gateway.read = async () => {
    if (failures > 0) {
      failures -= 1;
      throw Object.assign(new Error('timeout'), { code: 'gatewayTimeout' });
    }
    return read();
  };
  const f = await localServer(t, 0, { gateway, routerReadRetryMs: 5 });
  assert.equal((await f.success(f.action('network.refresh'))).data.state.network.ready, true);
  failures = 1;
  assert.equal((await f.success(f.action('network.refresh'))).data.state.network.ready, true);
  failures = 3;
  const lost = await f.action('network.refresh');
  assert.equal((lost.data.state ?? (await f.state())).network.ready, false);
});

test('new devices wait for owner approval, and general home devices keep internet', async t => {
  const gateway = testGateway();
  const notices = [];
  const f = await localServer(t, 0, { gateway, onNotify: (account, topic, message) => notices.push({ topic, message }) });
  await f.success(f.action('network.refresh'));
  const enabled = (await f.success(f.action('network.approval.configure', { enabled: true }))).data.state.network.approval;
  assert.deepEqual([enabled.enabled, enabled.autoGeneral, enabled.pending.length], [true, true, 0]);
  assert.equal(gateway.changed.length, 0);
  const NEW = '02:00:00:00:00:61';
  gateway.devices.push({ mac: NEW, name: 'Galaxy-Tab', presence: 'connected', currentPaused: false, explicitPaused: false, known: true, canControl: true });
  const waiting = (await f.success(f.action('network.refresh'))).data.state.network.approval;
  assert.deepEqual(gateway.changed.at(-1), { mac: NEW, paused: true });
  assert.deepEqual(waiting.pending.map((row) => row.mac), [NEW]);
  assert.match(notices.find((notice) => notice.topic === 'device').message, /ينتظر موافقتك/u);
  const general = (await f.success(f.action('network.approval.decide', { mac: NEW, decision: 'general' }))).data.state.network.approval;
  assert.deepEqual(gateway.changed.at(-1), { mac: NEW, paused: false });
  assert.deepEqual([general.pending.length, general.general.map((row) => row.mac)], [0, [NEW]]);
  await f.success(f.action('network.approval.decide', { mac: NEW, decision: 'blocked' }));
  assert.deepEqual(gateway.changed.at(-1), { mac: NEW, paused: true });
  await f.success(f.action('network.approval.configure', { enabled: false }));
  assert.deepEqual(gateway.changed.at(-1), { mac: NEW, paused: false });
  assert.equal((await f.action('network.approval.decide', { mac: 'bad', decision: 'general' })).status, 400);
});

test('24-hour readiness shows green checks, the fix runs once, and wake-on-LAN reaches the home network', async t => {
  let raw = { activeHours: { start: 8, end: 17, span: 9 }, autoLogon: false, connection: { wired: false }, adapterPowerSaving: true, startup: true };
  let fixes = 0;
  const woken = [];
  const f = await localServer(t, 0, { readSystemHealth: async () => raw, healthFixWaitMs: 1,
    fixSystemHealth: async () => { fixes += 1; raw = { ...raw, activeHours: { start: 6, end: 0, span: 18 }, adapterPowerSaving: false }; },
    sendWake: async (mac, { targets }) => woken.push([mac, targets[0]]) });
  const before = (await f.success(f.action('system.health.check'))).data.state.network.systemHealth;
  assert.equal(before.ready, false);
  assert.deepEqual(before.items.filter((item) => item.ok === false).map((item) => item.id), ['activeHours', 'adapterPower', 'wired', 'autoLogon']);
  const after = (await f.success(f.action('system.health.fix'))).data.state.network.systemHealth;
  assert.equal(fixes, 1);
  assert.equal(after.ready, true);
  await f.success(f.action('device.wake', { mac: '00-11-22-33-44-55' }));
  assert.deepEqual(woken, [['00:11:22:33:44:55', '255.255.255.255']]);
  assert.equal((await f.action('device.wake', { mac: 'nope' })).status, 400);
});

test('the assistant route is owner-only, accepts screenshots and returns only safe actions', async (t) => {
  const asked = [];
  const f = await localServer(t, 0, {
    assistantConfig: { url: 'https://help.example/functions/v1/nito-assistant' },
    assistantFetch: async (url, init) => {
      asked.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ answer: 'جرّب فحص الربط.', actions: ['router-diagnose', 'unknown'] }) };
    },
  });
  const question = { question: 'الراوتر غير متصل', report: 'تقرير', image: { type: 'image/png', data: 'A'.repeat(200000) } };
  assert.equal((await f.query('/api/assistant', question)).status, 403);
  const member = await f.addPerson('فرد المساعد');
  const deviceId = await f.addDevice('هاتف', member, MAC_A);
  const child = await f.pair(deviceId, member);
  assert.equal((await f.query('/api/assistant', question, child)).status, 403);
  const result = await f.success(f.query('/api/assistant', question, f.owner));
  assert.deepEqual(result.data.data.actions, [{ id: 'router-diagnose', label: 'تشغيل فحص وإصلاح الربط' }]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].image.data.length, 200000);
  const state = (await f.query('/api/state', undefined, f.owner)).data.state;
  assert.equal(state.network.assistant.configured, true);
});

test('router knowledge updates on demand for the owner and appears in the state', async (t) => {
  const f = await localServer(t, 0, {
    knowledgeConfig: { url: 'https://abc123.supabase.co/functions/v1/nito-assistant', key: 'anon' },
    knowledgeFetch: async () => ({ ok: true, status: 200, json: async () => [{ version: 7, updated_at: '2026-12-18T10:00:00Z',
      data: { brands: [{ id: 'keenetic', name: 'كينيتك (Keenetic)', vendorWords: ['keenetic'] }] } }] }),
  });
  t.after(() => require('./router-knowledge.cjs').setExtraKnowledge(null));
  const result = await f.success(f.query('/api/action', { action: 'network.knowledge.update' }, f.owner));
  assert.equal(result.data.knowledge.version, 7);
  assert.equal(result.data.state.network.knowledge.extraBrands, 1);
  assert.equal((await f.query('/api/action', { action: 'network.knowledge.update' })).status, 401);
});

test('the owner sees GitHub updates in the state and a verified update launches the installer', async (t) => {
  const { generateKeyPairSync, createHash } = require('node:crypto');
  const { createUpdate } = require('./update-package.cjs');
  const pair = generateKeyPairSync('ed25519');
  const installer = Buffer.alloc(4096, 1); installer.writeUInt16LE(0x5a4d, 0);
  const bundle = createUpdate(installer, '8.99.1', pair.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const fileUrl = 'https://raw.githubusercontent.com/NATHEERALI2025/FamilyNito/main/release/FamilyNito-V8-8.99.1.fnupdate';
  const manifest = { version: '8.99.1', file: fileUrl, sha256: createHash('sha256').update(bundle).digest('hex'), size: bundle.length, notes: 'تحسينات' };
  const launched = [];
  const f = await localServer(t, 0, {
    updateUrl: 'https://raw.githubusercontent.com/NATHEERALI2025/FamilyNito/main/release/latest.json',
    updateFetch: async (url) => {
      const body = url.endsWith('latest.json') ? Buffer.from(JSON.stringify(manifest)) : url === fileUrl ? bundle : null;
      if (!body) return { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, headers: new Headers({ 'content-length': String(body.length) }), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) };
    },
    updateLaunch: (args) => launched.push(args),
  });
  const checked = await f.success(f.query('/api/action', { action: 'system.update.check' }, f.owner));
  assert.equal(checked.data.update.available, true);
  assert.equal(checked.data.update.latest, '8.99.1');
  assert.equal(checked.data.state.network.update.notes, 'تحسينات');
  assert.equal((await f.query('/api/action', { action: 'system.update.check' })).status, 401);
  const applied = await f.query('/api/action', { action: 'system.update.apply' }, f.owner);
  // في بيئة الاختبار لا يوجد مفتاح إصدار مثبّت أو نظام ويندوز، فيُرفض التثبيت بوضوح بدل أن يفشل بصمت.
  if (process.platform === 'win32' && require('node:fs').existsSync(require('node:path').join(__dirname, 'update-public.pem'))) {
    assert.ok([200, 502].includes(applied.status));
  } else {
    assert.equal(applied.status, 409);
    assert.match(applied.data.error, /ويندوز/);
    assert.equal(launched.length, 0);
  }
});

test('nightly auto-update is a saved setting the owner can switch off', async (t) => {
  const f = await localServer(t, 0, {});
  const before = (await f.query('/api/state', undefined, f.owner)).data.state;
  assert.notEqual(before.settings.autoUpdate, false);
  await f.success(f.query('/api/action', { action: 'settings.update', key: 'autoUpdate', value: false }, f.owner));
  const after = (await f.query('/api/state', undefined, f.owner)).data.state;
  assert.equal(after.settings.autoUpdate, false);
});

test('with a linked Huawei router the home-wide DNS takeover switches on by itself the first time', async t => {
  const address = '192.168.1.10';
  const gateway = testGateway();
  let dhcpDns = { manual: false, primary: '', secondary: '', routerAddress: '192.168.1.1' };
  const dnsChanges = [];
  gateway.readDhcpDns = async () => dhcpDns;
  gateway.setDhcpDns = async (change) => { dnsChanges.push(change); dhcpDns = change.automatic ? { ...dhcpDns, manual: false } : { ...dhcpDns, manual: true, ...change }; return dhcpDns; };
  const f = await localServer(t, 0, { gateway, portalHost: '127.0.0.1', portalPort: 0, windowsFilter: { available: true,
    interfaces: () => ({ WiFi: [{ address, netmask: '255.255.255.0', internal: false }] }),
    readNetwork: async () => ({ status: 'available', address, gateway: '192.168.1.1', prefixLength: 24, devices: [] }),
    openListener: async () => ({ async close() {} }),
  } });
  const state = (await f.success(f.action('network.refreshWindowsFilter'))).data.state;
  assert.equal(state.network.windowsFilter.enabled, true, 'the engine is on without pressing «تفعيل»');
  assert.equal(state.network.windowsFilter.status, 'ready');
  await f.success(f.action('network.refresh'));
  await until(() => dnsChanges.length > 0);
  assert.deepEqual(dnsChanges[0], { primary: address, secondary: '192.168.1.1' });
  const after = (await f.query('/api/state', undefined, f.owner)).data.state;
  assert.equal(after.network.dnsTakeover.applied, address);
});
