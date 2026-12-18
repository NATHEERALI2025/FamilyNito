'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { inspectRouter, parseDefaultRoutes, validateRouterAuthTarget } = require('./router-discovery.cjs');

const wifi = { family: 'IPv4', address: '192.168.3.45', netmask: '255.255.255.0', internal: false };
const ethernet = { family: 4, address: '10.10.0.2', netmask: '255.255.255.252', internal: false };

test('Windows route output uses numeric columns and excludes persistent and on-link routes', () => {
  const table = `مسارات نشطة:
  0.0.0.0   0.0.0.0   192.168.3.1   192.168.3.45   50
  0.0.0.0   0.0.0.0   10.10.0.1    10.10.0.2      20
  0.0.0.0   0.0.0.0   On-link      192.168.10.1   1
  0.0.0.0   0.0.0.0   10.10.0.1    1
  10.10.0.0 255.255.0.0  10.10.0.1 10.10.0.2      9`;
  assert.deepEqual(parseDefaultRoutes(table), [
    { address: '10.10.0.1', localAddress: '10.10.0.2', metric: 20 },
    { address: '192.168.3.1', localAddress: '192.168.3.45', metric: 50 },
  ]);
});

function fixture(replies = {}, routes = [], interfaces = { 'Wi-Fi': [wifi], Ethernet: [ethernet] }) {
  const calls = [];
  return {
    calls,
    deps: {
      interfaces: () => interfaces,
      defaultRoutes: async () => routes,
      probe: async (url, { localAddress }) => {
        calls.push({ url: url.href, localAddress });
        return replies[url.href];
      },
    },
  };
}

test('auth targets accept exact supported models on an attached IPv4 network without probing', () => {
  const { deps, calls } = fixture();
  assert.deepEqual(validateRouterAuthTarget({ address: ' 192.168.3.1 ', model: 'Huawei B315s-936' }, deps), {
    address: '192.168.3.1', model: 'B315s-936', localAddress: wifi.address,
  });
  assert.deepEqual(validateRouterAuthTarget({ address: '10.10.0.1', model: 'H138-380' }, deps), {
    address: '10.10.0.1', model: 'H138-380', localAddress: ethernet.address,
  });
  assert.deepEqual(calls, []);
});

test('auth targets reject unknown models, missing targets, non-host addresses, and supplied ports', () => {
  const { deps, calls } = fixture();
  assert.deepEqual(validateRouterAuthTarget({ address: '192.168.3.1', model: 'Huawei WS7100 V2' }, deps),
    { address: '192.168.3.1', model: 'WS7100 V2', localAddress: '192.168.3.45' });
  for (const model of ['Huawei', 'WiFi AX3', 'WS7100', 'H138-381', 'B315s-936 extra', 'OpenWrt', undefined]) {
    assert.equal(validateRouterAuthTarget({ address: '192.168.3.1', model }, deps), null, model);
  }
  for (const address of [
    undefined, '192.168.3.45', '10.10.0.2', '192.168.3.0', '192.168.3.255', '192.168.4.1', '8.8.8.8',
    '127.0.0.1', '192.168.3.1:80', 'https://192.168.3.1/', '192.168.3.001',
  ]) {
    assert.equal(validateRouterAuthTarget({ address, model: 'B315s-936' }, deps), null, address);
  }
  assert.deepEqual(calls, []);
});

test('reports the exact hardware reported by the attached gateway despite conflicting manual input', async () => {
  const root = 'http://192.168.3.1/';
  const { calls, deps } = fixture({ [root]: { received: true, text: '<title> WS7100 V2 </title>' } }, [
    { address: '8.8.8.8', interface: 'Wi-Fi' }, { address: '192.168.1.1', interface: 'Wi-Fi' },
    { address: '192.168.3.1', interface: 'Ethernet' }, { address: '192.168.3.1', interface: 'Wi-Fi' },
  ]);
  const result = await inspectRouter({ model: 'B315s-936' }, deps);
  assert.equal(result.address, '192.168.3.1');
  assert.equal(result.reachable, true);
  assert.equal(result.detection, 'conflict');
  assert.equal(result.reason, 'conflict');
  assert.equal(result.identity.model, 'WS7100 V2');
  assert.equal(result.identity.status, 'connector');
  assert.equal(result.managementUrl, root);
  assert.deepEqual(calls, [root, new URL('/api/device/basic_information', root).href]
    .map((url) => ({ url, localAddress: wifi.address })));
});

test('rejects off-LAN, local, multicast, non-host and nonliteral addresses without contacting them', async () => {
  const { calls, deps } = fixture();
  for (const address of [
    '8.8.8.8', '169.254.169.254', '127.0.0.1', '100.64.3.1', '224.0.0.1',
    '192.168.2.1', '192.168.3.0', '192.168.3.45', '192.168.3.255', '10.10.0.3', '10.10.0.4',
    '192.168.3.001', 'http://192.168.3.1/', '192.168.3.1:80', '192.168.3.1@127.0.0.1',
  ]) {
    const result = await inspectRouter({ address }, deps);
    assert.equal(result.reason, 'invalid-address', address);
    assert.equal(result.address, null);
    assert.equal(result.managementUrl, null);
  }
  assert.deepEqual(calls, []);
});

test('provides independently labeled manual information even offline or without a default gateway', async () => {
  const { calls, deps } = fixture();
  const offline = await inspectRouter({ address: '192.168.3.1', model: 'Huawei WS7100 V2' }, deps);
  assert.equal(offline.reachable, false);
  assert.equal(offline.detection, 'manual');
  assert.equal(offline.reason, 'unreachable');
  assert.equal(offline.managementUrl, 'http://192.168.3.1/');
  assert.equal(offline.identity.status, 'connector');
  assert.deepEqual(calls.map(({ url }) => url), ['http://192.168.3.1/', 'https://192.168.3.1/']);
  const noGateway = await inspectRouter({ model: 'ZX5000' }, deps);
  assert.equal(noGateway.address, null);
  assert.equal(noGateway.detection, 'manual');
  assert.equal(noGateway.identity.status, 'unknown');
  assert.equal(noGateway.identity.model, 'ZX5000');
  assert.equal(noGateway.reason, 'no-gateway');
});

test('ignores incidental model text and never follows a management redirect', async () => {
  const root = 'http://192.168.3.1/';
  const secure = 'https://192.168.3.1/';
  const { calls, deps } = fixture({
    [root]: { received: true, text: '', location: 'http://192.168.3.77/admin' },
    [secure]: { received: true, text: '<title>Administration</title><p>HUAWEI WiFi AX3 WS7100 V2</p>' },
  });
  const result = await inspectRouter({ address: '192.168.3.1' }, deps);
  assert.equal(result.reachable, true);
  assert.equal(result.detection, 'none');
  assert.equal(result.reason, 'unidentified');
  assert.equal(result.identity.status, 'unknown');
  assert.equal(result.managementUrl, secure);
  assert.deepEqual(calls.map(({ url }) => url), [root, new URL('/api/device/basic_information', root).href,
    secure, new URL('/api/device/basic_information', secure).href]);
});

test('uses the existing public device identity once after a HiLink title names the administration product', async () => {
  const root = 'http://192.168.3.1/';
  const info = new URL('/api/device/basic_information', root).href;
  const { calls, deps } = fixture({
    [root]: { received: true, text: '<title>HUAWEI HiLink</title>' },
    [info]: { received: true, text: '<response><modelname>B315s-936</modelname></response>' },
  });
  const result = await inspectRouter({ address: '192.168.3.1' }, deps);
  assert.equal(result.detection, 'reported');
  assert.equal(result.identity.status, 'connector');
  assert.equal(result.identity.verified, false);
  assert.equal(result.identity.model, 'B315s-936');
  assert.deepEqual(calls.map(({ url }) => url), [root, info]);
});

test('a public AX3 family label does not promote an exact variant claim into detected hardware', async () => {
  const root = 'http://192.168.3.1/';
  const { deps } = fixture({ [root]: { received: true, text: '<title>HUAWEI WiFi AX3</title>' } });
  const manual = await inspectRouter({ address: '192.168.3.1', model: 'WS7100 V2' }, deps);
  assert.equal(manual.detection, 'manual');
  assert.equal(manual.identity.model, 'WS7100 V2');
  const family = await inspectRouter({ address: '192.168.3.1' }, deps);
  assert.equal(family.detection, 'reported');
  assert.equal(family.identity.confidence, 'family');
  assert.equal(family.identity.model, 'AX3');
});

test('reads the announced B535 model when the gateway home page has no title', async () => {
  const root = 'http://192.168.3.1/';
  const info = new URL('/api/device/basic_information', root).href;
  const { calls, deps } = fixture({
    [root]: { received: true, text: '' },
    [info]: { received: true, text: '<?xml version="1.0"?><response><devicename>B535-932a</devicename><productfamily>LTE</productfamily></response>' },
  }, [{ address: '192.168.3.1', localAddress: wifi.address }]);
  const result = await inspectRouter({}, deps);
  assert.equal(result.address, '192.168.3.1');
  assert.equal(result.identity.model, 'B535-932a');
  assert.equal(result.detection, 'reported');
  assert.equal(result.identity.status, 'connector');
  assert.equal(validateRouterAuthTarget({ address: result.address, model: result.identity.model }, deps).model, 'B535-932a');
  assert.deepEqual(calls, [root, info].map((url) => ({ url, localAddress: wifi.address })));
});

test('uses the reported model number ahead of a misleading device name and flags manual conflicts', async () => {
  const root = 'http://192.168.3.1/';
  const info = new URL('/api/device/basic_information', root).href;
  const { deps } = fixture({
    [root]: { received: true, text: '<title>H138-380</title>' },
    [info]: { received: true, text: JSON.stringify({ response: { ModelNumber: 'ZX5000 v2', DeviceName: 'H138-380' } }) },
  });
  const wrong = await inspectRouter({ address: '192.168.3.1', model: 'ZX9000' }, deps);
  assert.equal(wrong.detection, 'conflict');
  assert.equal(wrong.identity.model, 'ZX5000 v2');
  assert.equal(wrong.identity.confidence, 'reported-model');
  assert.equal(wrong.identity.status, 'unknown');
  assert.equal(validateRouterAuthTarget({ address: wrong.address, model: wrong.identity.model }, deps), null);
  const exact = await inspectRouter({ address: '192.168.3.1', model: 'zx5000 v2' }, deps);
  assert.equal(exact.detection, 'reported');
});

test('ignores a generic network name and HTML from the public information endpoint', async () => {
  const root = 'http://192.168.3.1/';
  const secure = 'https://192.168.3.1/';
  const { deps } = fixture({
    [root]: { received: true },
    [secure]: { received: true },
    [new URL('/api/device/basic_information', root).href]: { received: true, text: '<response><devicename>WiFi 6</devicename></response>' },
    [new URL('/api/device/basic_information', secure).href]: { received: true, text: '<html><model>H138-380</model></html>' },
  });
  const result = await inspectRouter({ address: '192.168.3.1' }, deps);
  assert.equal(result.reachable, true);
  assert.equal(result.detection, 'none');
  assert.equal(result.identity.model, null);
});

test('connector report keeps only short status markers', () => {
  const { safeSteps } = require('./router-auth.cjs');
  assert.deepEqual(safeSteps(['index:200', 'proof-err:9002:user_pass_err', 'password=abc$', { x: 1 }, 'x'.repeat(61)]),
    ['index:200', 'proof-err:9002:user_pass_err']);
  assert.deepEqual(safeSteps('login:ok'), []);
});

test('HarmonyOS Huawei routers are recognised from device info and the gateway MAC maker', async () => {
  const root = 'http://192.168.3.1/';
  const { deps } = fixture({
    [root]: { received: true, text: '<html><meta name="csrf_param" content="p"/><title>HUAWEI</title></html>' },
    'http://192.168.3.1/api/system/deviceinfo': { received: true, text: '{"FriendlyName":"HUAWEI WiFi AX3","EmuiVersion":"-"}' },
  });
  deps.gatewayMac = async () => '50-28-73-5c-90-a5';
  const result = await inspectRouter({}, { ...deps, defaultRoutes: async () => [{ address: '192.168.3.1', localAddress: wifi.address }] });
  assert.equal(result.reachable, true);
  assert.equal(result.identity.id, 'huawei-ax3-family');
  assert.equal(result.brand.id, 'huawei');
  assert.match(result.vendor, /Huawei/);
  assert.ok(result.evidence.some((line) => /Huawei/.test(line)));
});

test('an unknown model still reports its brand so the owner gets a clear next step', async () => {
  const root = 'http://192.168.3.1/';
  const { deps } = fixture({ [root]: { received: true, text: '<title>Archer AX55</title><script src="tplink.js"></script>' } });
  deps.gatewayMac = async () => '';
  const result = await inspectRouter({ address: '192.168.3.1' }, deps);
  assert.equal(result.identity.id, 'unknown');
  assert.equal(result.brand.id, 'tplink');
  assert.equal(result.brand.support, 'guide');
  assert.equal(result.reason, 'unidentified');
});

test('free-text router names match the catalog by the longest known label', () => {
  const { matchRouterName } = require('./router-catalog.cjs');
  assert.equal(matchRouterName('راوتر هواوي AX3 WS7100 V2').id, 'huawei-ws7100-v2');
  assert.equal(matchRouterName('Huawei H138-380 من STC').id, 'ghtelcom-h138-380');
  assert.equal(matchRouterName('TP-Link Archer C6').id, 'unknown');
  assert.equal(matchRouterName('').id, 'unknown');
});

test('Huawei LTE family models and Wi-Fi names map to the family connector', async () => {
  const { matchRouterName, identifyRouter } = require('./router-catalog.cjs');
  assert.equal(matchRouterName('HUAWEI-B315s-6F85').id, 'huawei-lte-family');
  assert.equal(identifyRouter('B315s-22').status, 'connector');
  assert.equal(matchRouterName('راوتر هواوي B525').model, 'HUAWEI-LTE');
  assert.equal(identifyRouter('B315s-936').id, 'huawei-b315s-936', 'exact models keep their own connector');
  const root = 'http://192.168.3.1/';
  const info = new URL('/api/device/basic_information', root).href;
  const { deps } = fixture({
    [root]: { received: true, text: '' },
    [info]: { received: true, text: '<?xml version="1.0"?><response><devicename>B315s-22</devicename></response>' },
  }, [{ address: '192.168.3.1', localAddress: wifi.address }]);
  deps.gatewayMac = async () => '';
  const result = await inspectRouter({}, deps);
  assert.equal(result.identity.id, 'huawei-lte-family');
  assert.equal(result.identity.name, 'Huawei B315s-22');
  assert.equal(validateRouterAuthTarget({ address: '192.168.3.1', model: 'HUAWEI-LTE' }, deps).model, 'HUAWEI-LTE');
});
