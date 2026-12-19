'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const clientSource = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

function browser(account, extras = {}) {
  const elements = new Map([
    ['body', {}], ['nav', {}], ['share-header', {}],
  ]);
  const context = vm.createContext({
    URL, URLSearchParams, atob, setTimeout,
    document: {
      hidden: true,
      body: { classList: { toggle() {} }, dataset: {} },
      getElementById: (id) => elements.get(id),
      addEventListener() {}, querySelector() {},
    },
    location: { protocol: 'http:', origin: 'http://127.0.0.1:8817' },
    setInterval() {},
    ...extras,
  });
  vm.runInContext(clientSource, context);
  context.fixtureState = structuredClone(account);
  vm.runInContext('state = fixtureState', context);
  return {
    value(id, value) { elements.set(id, { value }); },
    run(script) { return vm.runInContext(script, context); },
  };
}

const owner = {
  actor: { role: 'owner' },
  people: [{ id: 1, n: 'آدم' }],
  devices: [{ id: 11, p: 1, n: 'هاتف', contentStatus: 'applied' }],
  network: { ready: true, capabilities: { siteFiltering: 'فلترة نطاقات' } },
  settings: { educationDomains: ['school.example'], entertainmentDomains: ['video.example'] },
  rules: [{ id: 1, t: 'd11', c: 'Snapchat', kind: 'زمني', day: 'الخميس', from: '15:00', to: '18:00' }],
};

test('LAN DNS rules target one observed device and keep existing rules for absent clients', async () => {
  const available = '02:00:00:00:00:23';
  const absent = '02:00:00:00:00:24';
  const previous = { mac: absent, services: ['youtube'], domains: [] };
  const page = browser({ ...owner, network: { ...owner.network, windowsFilter: {
    status: 'ready', enabled: true, canConfigure: true, canStart: true, rulesVersion: 1, address: '192.168.1.73',
    devices: [{ mac: available, name: '<هاتف>' }], rules: [{ ...previous, applied: false }],
  } } });
  page.run(`
    var commands = [];
    perform = async (action, fields, success) => {
      commands.push({ action, ...fields });
      if (fields.rules) {
        state.network.windowsFilter.rules = fields.rules.map((rule) => ({ ...rule, applied: rule.mac === '${available}' }));
        state.network.windowsFilter.rulesVersion++;
      }
      success?.();
    };
  `);
  assert.match(page.run('networkView()'), /فلترة التطبيقات عبر DNS[^]*شبكة المودم نفسها[^]*DNS يدوي[^]*192\.168\.1\.73[^]*الجهاز غير ظاهر في الشبكة حاليًا[^]*يوتيوب/);
  assert.doesNotMatch(page.run('networkView()'), /نقطة اتصال ويندوز/);
  page.run("handleAction('hotspot-rule-edit', '')");
  assert.match(page.run('networkView()'), /&lt;هاتف&gt;[^]*واتساب[^]*سناب شات/);
  await page.run("hotspotRuleDraft.mac = '02:00:00:00:00:25'; hotspotRuleDraft.services = ['whatsapp']; handleAction('hotspot-rule-save', '')");
  assert.match(page.run('notice'), /اختر جهازًا ظاهرًا/);
  assert.equal(page.run('commands.length'), 0);
  await page.run(`state.network.windowsFilter.rulesVersion++; hotspotRuleDraft.mac = '${available}'; handleAction('hotspot-rule-save', '')`);
  assert.match(page.run('notice'), /تغيّرت قواعد الحجب/);
  assert.equal(page.run('commands.length'), 0);
  page.run("handleAction('hotspot-rule-edit', '')");
  await page.run(`hotspotRuleDraft.mac = '${available}'; hotspotRuleDraft.services = ['whatsapp']; hotspotRuleDraft.domains = 'Media.Example, media.example'; handleAction('hotspot-rule-save', '')`);
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(commands[0])')), {
    action: 'network.configureWindowsFilter', enabled: true, rulesVersion: 2,
    rules: [previous, { mac: available, services: ['whatsapp'], domains: ['media.example'] }],
  });
  assert.match(page.run('networkView()'), /قاعدة الحجب جاهزة لطلبات DNS من هذا الجهاز[^]*واتساب/);
  await page.run(`handleAction('hotspot-rule-remove', '${absent}')`);
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(commands[1].rules.map((rule) => rule.mac))')), [available]);
  assert.equal(page.run('commands[1].rulesVersion'), 3);
  page.run("state.network.windowsFilter.enabled = false; state.network.windowsFilter.canStart = false; state.network.windowsFilter.status = 'pending'");
  assert.doesNotMatch(page.run('networkView()'), /data-act="hotspot-filter-toggle"/);
  assert.match(page.run('networkView()'), /جارٍ تجهيز خادم DNS/);
  assert.doesNotMatch(page.run('networkView()'), /قاعدة الحجب جاهزة/);
  await page.run("handleAction('hotspot-filter-toggle', 'on')");
  assert.equal(page.run('commands.length'), 2);
  page.run("Object.assign(state.network.windowsFilter, { enabled: true, canStart: true, status: 'waiting' })");
  assert.match(page.run('networkView()'), /تشغيل محرك الفلترة[^]*إيقاف الفلترة/);
  await page.run("handleAction('hotspot-filter-toggle', 'on')");
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(commands[2])')), { action: 'network.configureWindowsFilter', enabled: true });
  page.run("state.network.windowsFilter.status = 'ready'");
  assert.doesNotMatch(page.run('networkView()'), /تشغيل محرك الفلترة/);
  assert.match(page.run('networkView()'), /إيقاف الفلترة/);
  page.run("state.actor.role = 'delegate'");
  assert.doesNotMatch(page.run('networkView()'), /فلترة التطبيقات عبر DNS/);
});

test('router inventory shows current, disconnected and most recently seen devices without offering offline controls', () => {
  const mac = '02:00:00:00:00:23';
  const page = browser({ ...owner, discovered: [{ mac, canControl: true }],
    deviceInventory: { current: true, devices: [
      { mac, name: 'هاتف متصل', presence: 'connected', lastSeenAt: 1796302803000 },
      { mac: '02:00:00:00:00:24', name: 'جهاز غادر الشبكة', presence: 'offline', lastSeenAt: 1796302800000 },
      { mac: '02:00:00:00:00:25', name: 'جهاز سبق رصده', presence: 'unknown', lastSeenAt: 1796302802000 },
      { mac: '02:00:00:00:00:26', name: 'جهاز بلا وقت', presence: 'offline', lastSeenAt: null },
    ] } });
  const active = page.run("manageView = 'add'; manageDevicesView()");
  assert.match(active, /هاتف متصل[^]*data-act="discovered-add"/);
  assert.doesNotMatch(active, /جهاز غادر الشبكة/);
  const offline = page.run("inventoryView = 'offline'; manageDevicesView()");
  assert.match(offline, /جهاز غادر الشبكة/);
  assert.match(offline, /جهاز بلا وقت[^]*وقت آخر ظهور غير متاح/);
  assert.doesNotMatch(offline, /data-act="discovered-add"/);
  const recent = page.run("inventoryView = 'recent'; manageDevicesView()");
  assert.match(recent, /هاتف متصل[^]*جهاز سبق رصده[^]*الحالة غير مؤكدة[^]*جهاز غادر الشبكة/);
  assert.doesNotMatch(recent, /جهاز بلا وقت/);
  const macSearch = page.run("inventorySearch = '00-26'; manageDevicesView()");
  assert.match(macSearch, /جهاز بلا وقت/);
  assert.doesNotMatch(macSearch, /هاتف متصل/);
  const nameSearch = page.run("inventorySearch = 'غادر'; manageDevicesView()");
  assert.match(nameSearch, /جهاز غادر الشبكة/);
  assert.doesNotMatch(nameSearch, /جهاز بلا وقت/);
  const phonesOnly = page.run("inventorySearch = ''; inventoryView = 'recent'; inventoryTypeFilter = 'جوال'; state.deviceInventory.devices[0].type = 'جوال'; manageDevicesView()");
  assert.match(phonesOnly, /هاتف متصل/);
  assert.doesNotMatch(phonesOnly, /جهاز غادر الشبكة|جهاز سبق رصده/);
});

test('owner records a current or preconnection device review without applying a router decision', async () => {
  const mac = '02:00:00:00:00:23';
  const unseen = '02:00:00:00:00:25';
  const page = browser({
    ...owner,
    deviceInventory: { router: 'binding-a', current: true, canRecordReview: true, reviewedUnseen: [], devices: [
      { mac, name: 'جهاز متصل', presence: 'connected', lastSeenAt: 1796302803000, type: 'جوال' },
      { mac: '02:00:00:00:00:24', name: 'جهاز غير متصل', presence: 'offline', lastSeenAt: 1796302800000 },
    ] },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    var reviewRequests = [];
    manageView = 'add';
    api = async (path, fields) => {
      reviewRequests.push([path, fields]);
      const review = { name: fields.name, type: fields.type, decision: fields.decision, decidedAt: '2026-12-04T01:30:00Z' };
      const inventory = state.deviceInventory;
      const devices = inventory.devices.map((item) => item.mac === fields.mac ? { ...item, review } : item);
      const reviewedUnseen = fields.preconnect ? [{ mac: fields.mac, review }] : inventory.reviewedUnseen;
      return { state: { ...state, deviceInventory: { ...inventory, devices, reviewedUnseen } } };
    };
  `);
  const initial = page.run('manageDevicesView()');
  assert.match(initial, /مراجعة الجهاز/);
  assert.match(initial, /مراجعة جهاز قبل اتصاله/);
  assert.match(initial, /تفعيل التحكم من صفحة إدارة راوتر/);
  assert.match(page.run('privacyView()'), /غير مؤكد على H138-380/);
  const offline = page.run("inventoryView = 'offline'; routerDeviceResults()");
  assert.doesNotMatch(offline, /مراجعة الجهاز/);
  page.run(`inventoryView = 'connected'; handleAction('router-device-review', '${mac}')`);
  assert.match(page.run('routerDeviceReviewForm()'), /<option value="" selected>اختر نوع الجهاز/);
  page.value('router-device-review-name', ' جهاز البيت ');
  await page.run("handleAction('router-device-review-save', 'approved')");
  assert.equal(page.run('reviewRequests.length'), 0);
  page.value('router-device-review-type', 'جوال');
  await page.run("handleAction('router-device-review-save', 'approved')");
  assert.match(page.run('routerDeviceResults()'), /اعتماد مسجل[^]*جهاز البيت/);
  assert.match(page.run('notice'), /سُجّل اعتماد الجهاز داخل FamilyNito/);

  page.run("handleAction('router-device-review-before', '')");
  assert.match(page.run('routerDeviceReviewForm()'), /router-device-review-mac/);
  page.value('router-device-review-mac', '01:00:00:00:00:25');
  await page.run("handleAction('router-device-review-save', 'rejected')");
  assert.match(page.run('notice'), /عنوان MAC صالح/);
  page.value('router-device-review-mac', unseen.replaceAll(':', '-'));
  page.value('router-device-review-name', 'جهاز ضيف');
  page.value('router-device-review-type', 'لوحي');
  await page.run("handleAction('router-device-review-save', 'rejected')");
  assert.match(page.run('routerDeviceReviewPanel()'), /مراجعات قبل الاتصال \(1\)[^]*رفض مسجل[^]*جهاز ضيف/);
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(reviewRequests)')), [
    ['/api/action', { action: 'network.deviceReview', binding: 'binding-a', mac, name: 'جهاز البيت', type: 'جوال', decision: 'approved' }],
    ['/api/action', { action: 'network.deviceReview', binding: 'binding-a', mac: unseen, name: 'جهاز ضيف', type: 'لوحي', decision: 'rejected', preconnect: true }],
  ]);

  page.run("inventoryReviewDraft = { binding: 'binding-a' }; state.deviceInventory.router = 'binding-b'");
  await page.run("handleAction('router-device-review-save', 'approved')");
  assert.equal(page.run('inventoryReviewDraft'), null);
  assert.equal(page.run('reviewRequests.length'), 2);
  page.run("state.deviceInventory.canRecordReview = false");
  assert.doesNotMatch(page.run('manageDevicesView()'), /data-act="router-device-review(?:-before)?"/);
  page.run("state.actor.role = 'delegate'");
  assert.doesNotMatch(page.run('manageDevicesView()'), /رفض مسجل|إذن الأجهزة الجديدة/);
});

test('Fing setup clears the key before dispatch and labels device matches as estimates', async () => {
  const mac = '02:00:00:00:00:23';
  const page = browser({
    ...owner, canConfigureFing: true,
    deviceInventory: { current: true, devices: [
      { mac, name: 'جهاز متصل', type: 'جوال', typeSource: 'fing', presence: 'connected', lastSeenAt: null },
    ] },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    var fingRequests = [];
    api = async (path, fields) => {
      fingRequests.push([path, fields, value('fing-api-key')]);
      return { state: { ...state, fingConfigured: fields.action === 'network.fing.save' } };
    };
  `);
  const panel = page.run("manageView = 'add'; manageDevicesView()");
  assert.match(panel, /التعرّف عبر Fing/);
  assert.match(panel, /fing-api-key" type="password"/);
  assert.match(panel, /جوال \(تقديري\)<\/span> <small>Fing<\/small>/);
  assert.equal(page.run("routerDeviceType(state.deviceInventory.devices[0], { type: 'لوحي' })"), 'لوحي');

  page.value('fing-api-key', 'invalid key');
  await page.run("handleAction('fing-save')");
  assert.equal(page.run('fingRequests.length'), 0);
  page.value('fing-api-key', ' fixture-fing-local-key ');
  await page.run("handleAction('fing-save')");
  assert.match(page.run('fingSetupView()'), /مفتاح Fing محفوظ/);
  assert.doesNotMatch(page.run('fingSetupView()'), /fixture-fing-local-key/);

  page.run("routerTypeScan = { deviceCount: 4, identifiedCount: 2, typeScan: { localSetup: true, eligible: 3, connected: 3, routerAddresses: 3, localMatches: 0, fingStatus: 'ready', fingMatches: 2 } }");
  assert.match(page.run('routerTypeScanSummary()'), /أضافت قراءة نتائج Fing نوعًا تقديريًا لـ2 من الأجهزة/);
  page.run("routerTypeScan.typeScan.fingStatus = 'rejected'");
  assert.match(page.run('routerTypeScanSummary()'), /رفض Fing مفتاح الربط/);
  await page.run("handleAction('fing-remove')");
  assert.doesNotMatch(page.run('fingSetupView()'), /إزالة مفتاح Fing/);
  assert.equal(page.run('routerTypeScan'), null);
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(fingRequests)')), [
    ['/api/action', { action: 'network.fing.save', apiKey: 'fixture-fing-local-key' }, ''],
    ['/api/action', { action: 'network.fing.remove' }, ''],
  ]);

  page.run('state.canConfigureFing = false');
  assert.doesNotMatch(page.run('manageDevicesView()'), /fing-setup-form/);
  await page.run("handleAction('fing-save')");
  assert.equal(page.run('fingRequests.length'), 2);
});

test('inventory deep link restores the owner view after login without changing child navigation', () => {
  const location = { protocol: 'http:', pathname: '/', search: '?find=0A%3AB7', hash: '#router-devices-offline' };
  const ownerPage = browser(owner, { location });
  const tabState = 'JSON.stringify({ tab, manageView, inventoryView })';
  ownerPage.run("state = null; updateState(fixtureState)");
  assert.deepEqual(JSON.parse(ownerPage.run(tabState)), { tab: 2, manageView: 'add', inventoryView: 'offline' });
  assert.equal(ownerPage.run('inventorySearch'), '0A:B7');
  const childPage = browser({ actor: { role: 'child' } }, { location });
  childPage.run("state = null; updateState(fixtureState)");
  assert.deepEqual(JSON.parse(childPage.run(tabState)), { tab: 10, manageView: 'list', inventoryView: 'connected' });
  assert.equal(childPage.run('inventorySearch'), '');
});

test('content UI restores weekdays, submits schedules, and displays confirmed device state separately', () => {
  const page = browser(owner);
  assert.match(page.run("filterScope = 'd11'; rulesView()"), /الخميس —|الخميس •|value="الخميس" selected/);
  const mobile = page.run("mobileScope = 'd11'; phoneAppPolicy()");
  assert.match(mobile, /value="الخميس" selected/);
  assert.match(mobile, /أكد الموصل تطبيق سياسة المحتوى/);
  assert.match(page.run('modesView()'), /school\.example/);
  page.value('rk0', 'زمني');
  page.value('rf0', '15:00');
  page.value('rt0', '18:00');
  page.value('rd0', 'الثلاثاء');
  page.run('perform = (action, fields) => { recorded = { action, fields }; }; var recorded;');
  page.run("handleAction('rule-save', '0')");
  assert.equal(page.run('recorded.fields.day'), 'الثلاثاء');
  page.value('educationDomains', 'school.example\nlogin.example،cdn.example');
  page.run("handleAction('domains-save', 'educationDomains')");
  assert.equal(page.run('recorded.fields.value.join(",")'), 'school.example,login.example,cdn.example');
});

test('router detection scans once on opening the Network tab and keeps manual model information distinct', async () => {
  const { catalogEntries } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: {
      ...owner.network, canInspect: true, catalog: catalogEntries(),
      tools: { huawei: '/api/router-tool?type=huawei', openwrt: '/api/router-tool?type=openwrt' },
    },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    var inspected = [];
    api = async (path, fields) => {
      inspected.push([path, fields]);
      return { state, inspection: {
        address: '192.168.3.1', reachable: true,
        detection: fields.model ? 'manual' : 'reported',
        identity: state.network.catalog[0],
        managementUrl: 'http://192.168.3.1/',
      } };
    };
  `);
  await page.run("handleAction('tab', '7')");
  await page.run("handleAction('tab', '0'); handleAction('tab', '7')");
  assert.equal(page.run('inspected.length'), 1);
  assert.match(page.run('networkView()'), /أبلغ الراوتر/);
  assert.match(page.run('networkView()'), /href="http:\/\/192\.168\.3\.1\/"[^>]+>فتح صفحة إدارة الراوتر/);
  assert.match(page.run('networkView()'), /دليل الموديلات/);
  assert.match(page.run('networkView()'), /data-act="network-refresh"/);
  assert.doesNotMatch(page.run('networkView()'), /\/api\/router-tool\?type=huawei/);
  assert.match(page.run('networkView()'), /تنزيل موصل OpenWrt/);
  assert.doesNotMatch(page.run('routerInspectionView(routerInspection, state.network.tools)'), /تنزيل أداة ربط/);
  assert.equal(page.run("routerExternalLink('http://192.168.3.21/', 'الرابط', '192.168.3.1')"), '');
  assert.equal(page.run("routerExternalLink('https://consumer.huawei.com.example.org/', 'الرابط')"), '');
  page.run("routerInput.method = 'manual'");
  page.value('router-inspect-address', '8.8.8.8');
  await page.run("handleAction('network-inspect')");
  assert.match(page.run('notice'), /أدخل عنوان IPv4 محليًا/);
  page.value('router-inspect-address', '192.168.3.1');
  page.value('router-inspect-model', 'WS7100 V2');
  await page.run("handleAction('network-inspect')");
  assert.match(page.run('networkView()'), /الموديل من إدخالك/);
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(inspected)')), [
    ['/api/action', { action: 'network.inspect', address: '', model: '' }],
    ['/api/action', { action: 'network.inspect', address: '192.168.3.1', model: 'WS7100 V2' }],
  ]);
  page.run('state.network.canInspect = false');
  await page.run("handleAction('network-inspect')");
  assert.match(page.run('networkView()'), /افتح FamilyNito من كمبيوتر البيت/);
  assert.doesNotMatch(page.run('networkView()'), /router-inspect-form|فتح صفحة إدارة الراوتر/);
  assert.equal(page.run('inspected.length'), 2);
});

test('local router login uses a supported inspected model and clears its password before verification', async () => {
  const { catalogEntries } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: {
      ...owner.network, canInspect: true, canVerifyRouter: true, catalog: catalogEntries(),
    },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    routerInspection = {
      address: '192.168.8.1',
      detection: 'manual',
      reachable: false,
      identity: state.network.catalog.find(({ id }) => id === 'huawei-b315s-936'),
    };
    var verified = [];
    var rejectRouterLogin = false;
    api = async (path, fields) => {
      verified.push([path, fields, value('router-login-password'), routerVerification]);
      if (rejectRouterLogin) throw Object.assign(new Error('تعذر تسجيل الدخول إلى الراوتر.'), { status: 422 });
      return { state, verification: { address: fields.address, model: fields.model, deviceCount: 3 } };
    };
  `);
  assert.match(page.run('networkView()'), /router-verify-form/);
  page.value('router-login-name', ' admin ');
  page.value('router-login-password', ' local-router-password ');
  await page.run("handleAction('network-verify')");
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(verified[0])')), [
    '/api/action',
    { action: 'network.verifyRouter', address: '192.168.8.1', model: 'B315s-936', username: 'admin', password: ' local-router-password ' },
    '', null,
  ]);
  assert.match(page.run('networkView()'), /تأكد تسجيل الدخول وقراءة الأجهزة \(3\)/);
  assert.match(page.run('networkView()'), /إعادة التحقق/);
  assert.doesNotMatch(page.run('networkView()'), /local-router-password/);
  page.value('router-login-password', 'wrong-password');
  await page.run("rejectRouterLogin = true; handleAction('network-verify')");
  assert.match(page.run('notice'), /تعذر تسجيل الدخول إلى الراوتر/);
  assert.doesNotMatch(page.run('networkView()'), /router-verification-success/);

  page.run("routerInspection.detection = 'conflict'");
  await page.run("handleAction('network-verify')");
  assert.doesNotMatch(page.run('networkView()'), /router-verify-form/);
  page.run("routerInspection.detection = 'reported'; routerInspection.reachable = true; routerInspection.identity = state.network.catalog.find(({ id }) => id === 'huawei-ax3-family')");
  await page.run("handleAction('network-verify')");
  assert.doesNotMatch(page.run('networkView()'), /router-verify-form/);
  page.run("routerInspection.identity = state.network.catalog.find(({ id }) => id === 'ghtelcom-h138-380'); state.network.canVerifyRouter = false");
  await page.run("handleAction('network-verify')");
  assert.doesNotMatch(page.run('networkView()'), /router-verify-form/);
  assert.equal(page.run('verified.length'), 2);
});

test('inline Huawei setup connects from Network and shows protected and assignable discoveries', async () => {
  const { catalogEntries } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    tab = 7;
    routerInspection = {
      address: '192.168.1.1', detection: 'reported', reachable: true,
      identity: state.network.catalog.find(({ id }) => id === 'ghtelcom-h138-380'),
    };
    var connectionCalls = [];
    api = async (path, fields) => {
      connectionCalls.push([path, fields, value('router-login-password')]);
      return {
        state: {
          ...state,
          network: { ...state.network, configured: true, ready: true, router: { host: fields.address, model: fields.model } },
          discovered: [
            { name: 'جوال الابن', mac: '02:00:00:00:00:21', canControl: true },
            { name: 'كمبيوتر الإدارة', mac: '02:00:00:00:00:22', canControl: false },
          ],
        },
        verification: { address: fields.address, model: fields.model, deviceCount: 2 },
      };
    };
  `);
  assert.match(page.run('networkView()'), /ربط الراوتر وعرض الأجهزة/);
  assert.match(page.run('networkView()'), /id="router-login-name"[^>]*value="admin"/);
  page.value('router-login-name', ' admin ');
  page.value('router-login-password', 'router-password');
  await page.run("handleAction('network-verify')");
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(connectionCalls)')), [[
    '/api/action',
    { action: 'network.connectRouter', address: '192.168.1.1', model: 'H138-380', username: 'admin', password: 'router-password' },
    '',
  ]]);
  assert.match(page.run('networkView()'), /الأجهزة المكتشفة \(2\)/);
  assert.match(page.run('networkView()'), /data-act="show-detected-devices"/);
  assert.doesNotMatch(page.run('networkView()'), /router-verify-form|router-password/);

  page.run("routerInspection.identity = state.network.catalog.find(({ id }) => id === 'huawei-b315s-936')");
  assert.match(page.run('networkView()'), /router-verify-form/);
  page.run("routerInspection.identity = { id: 'unknown', name: 'B535-932a', model: 'B535-932a', status: 'unknown' }");
  assert.match(page.run('networkView()'), /B535-932a/);
  assert.doesNotMatch(page.run('networkView()'), /router-verify-form/);

  await page.run("handleAction('show-detected-devices')");
  assert.equal(page.run('tab'), 2);
  assert.equal(page.run('manageView'), 'add');
  const devices = page.run('manageDevicesView()');
  assert.match(devices, /الأجهزة المكتشفة من الراوتر \(2\)/);
  assert.match(devices, /جوال الابن[^]*data-act="discovered-add" data-value="02:00:00:00:00:21"/);
  assert.match(devices, /كمبيوتر الإدارة[^]*التحكم غير متاح لهذا الجهاز/);
  assert.doesNotMatch(devices, /data-act="discovered-add" data-value="02:00:00:00:00:22"/);
});

test('smart modes send their selected scope and duration without confirmation and still report failures', async () => {
  let confirmations = 0;
  const page = browser(owner, {
    confirm() { confirmations++; return false; },
    HTMLButtonElement: class {},
    HTMLSelectElement: class {},
  });
  page.run(`
    document.activeElement = {};
    var modeCalls = [];
    var enforcement = { connected: true, failed: 0 };
    api = async (path, fields) => {
      modeCalls.push([path, fields]);
      return { state: { ...state, mode: fields.mode }, enforcement,
        actionable: ['عادي', 'نوم'].includes(fields.mode), contentConfigured: true };
    };
  `);
  await page.run("chooseMode('نوم')");
  assert.equal(page.run('document.body.dataset.mode'), 'نوم');
  assert.match(page.run("document.getElementById('body').innerHTML"), /id="notice" role="status" hidden/);

  page.value('mode-duration', '42');
  await page.run("tab = 5; modeScope = 'd11'; chooseMode('مذاكرة')");
  assert.equal(page.run('currentMode()'), 'مذاكرة');
  assert.equal(page.run('notice'), '');
  page.value('mode-duration', '');
  await page.run("tab = 10; mobileScope = 'p1'; modeDuration = 25; chooseMode('ترفيه')");
  assert.equal(page.run('currentMode()'), 'ترفيه');
  await page.run("chooseMode('عادي')");
  assert.equal(page.run('currentMode()'), 'عادي');
  assert.equal(confirmations, 0);
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(modeCalls)')), [
    ['/api/action', { action: 'mode.set', mode: 'نوم', target: 'all', duration: 60 }],
    ['/api/action', { action: 'mode.set', mode: 'مذاكرة', target: 'd11', duration: 42 }],
    ['/api/action', { action: 'mode.set', mode: 'ترفيه', target: 'p1', duration: 25 }],
    ['/api/action', { action: 'mode.set', mode: 'عادي', target: 'p1', duration: null }],
  ]);

  await page.run("enforcement = { connected: false, failed: 0 }; chooseMode('نوم')");
  assert.match(page.run('notice'), /تعذر الاتصال بالراوتر/);
  await page.run("enforcement = { connected: true, failed: 1 }; chooseMode('مذاكرة')");
  assert.match(page.run('notice'), /راجع حالة التنفيذ/);
  page.run("handleAction('report-clear')");
  assert.equal(confirmations, 1);
  assert.equal(page.run('modeCalls.length'), 6);
});

test('child access status and urgent receipt depend on actual portal responses', () => {
  const page = browser({
    ...owner,
    actor: { role: 'child', personId: 1, deviceId: 11 },
    accessNotice: { kind: 'blocked', message: 'الشبكة <مقيّدة>' },
    urgent: [{ p: 1, at: '2026-12-03T19:20:00Z' }],
    chatClosed: { 1: true },
  });
  assert.match(page.run('childAccessView()'), /الشبكة &lt;مقيّدة&gt;/);
  assert.match(page.run('chatView(true)'), /طلب مساعدة عاجلة/);
  assert.match(page.run('chatView(true)'), /استلم خادم فاميلي نيتو طلب المساعدة/);
  const offline = page.run('portalOnline = false; childAccessView()');
  assert.match(offline, /تعذر الاتصال ببوابة الأسرة/);
  assert.doesNotMatch(offline, /الشبكة &lt;مقيّدة&gt;/);
});

test('mobile sharing exposes valid HTTPS addresses without accepting loopback or credential URLs', () => {
  const page = browser(owner);
  assert.equal(page.run('mobileAddress()'), '');
  for (const url of ['https://127.0.0.2/', 'http://family.example/', 'https://name:secret@family.example/']) {
    assert.equal(page.run(`state.mobileUrl = ${JSON.stringify(url)}; mobileAddress()`), '');
  }
  assert.doesNotMatch(page.run('shareView()'), /\/api\/mobile-qr/);
  const sharing = page.run("state.mobileUrl = 'https://family.example/path'; shareView()");
  assert.match(sharing, /href="https:\/\/family\.example\/\?view=mobile"/);
  assert.match(sharing, /src="\/api\/mobile-qr"/);
});

test('mobile sharing shows the home certificate only for a ready home connection', () => {
  const page = browser(owner);
  const unavailable = page.run("state.mobileUrl = 'https://family.example/'; state.homeAccess = { ready: false, message: '<check>' }; shareView()");
  assert.match(unavailable, /href="https:\/\/family\.example\/\?view=mobile"/);
  assert.match(unavailable, /&lt;check&gt;/);
  assert.match(unavailable, /إعداد ربط الجوال داخل البيت/);
  assert.doesNotMatch(unavailable, /\/api\/home-ca/);
  const ready = page.run("state.mobileUrl = 'https://192.168.1.10:8843/'; state.homeAccess = { ready: true }; shareView()");
  assert.match(ready, /href="\/api\/home-ca" download="FamilyNito-Home-CA.cer"/);
  assert.match(ready, /href="https:\/\/192\.168\.1\.10:8843\/\?view=mobile"/);
  assert.match(ready, /src="\/api\/mobile-qr"/);
});

test('desktop owner can start phone setup, poll its status, and receive the new link', async () => {
  const calls = [];
  let poll;
  const page = browser({ ...owner, canConfigurePhone: true }, {
    setTimeout(next) { poll = next; },
    async fetch(url, options) {
      calls.push([url, options.body && JSON.parse(options.body)]);
      const result = url === '/api/state'
        ? { state: { ...owner, canConfigurePhone: true, mobileUrl: 'https://192.168.1.10:8843/', homeAccess: { ready: true } } }
        : { setup: { mode: 'home', status: options.body ? 'running' : 'done', message: '<setup>' } };
      return { ok: true, json: async () => result };
    },
  });
  assert.match(page.run('shareView()'), /إعداد الربط داخل البيت/);
  assert.match(page.run('shareView()'), /إعداد الربط خارج البيت/);
  await page.run("handleAction('phone-setup', 'home')");
  assert.match(page.run('shareView()'), /data-value="home" disabled/);
  assert.doesNotMatch(page.run('shareView()'), /طلب سماح من ويندوز/);
  assert.match(page.run('shareView()'), /&lt;setup&gt;/);
  await poll();
  assert.deepEqual(calls, [['/api/phone-setup', { mode: 'home' }], ['/api/phone-setup', undefined], ['/api/state', undefined]]);
  assert.doesNotMatch(page.run('shareView()'), /&lt;setup&gt;/);
  assert.match(page.run('shareView()'), /192\.168\.1\.10:8843/);
  assert.doesNotMatch(page.run('state.canConfigurePhone = false; shareView()'), /data-act="phone-setup"/);
});

test('phone links and touch viewports enter the mobile page directly while desktop retains its dashboard', () => {
  for (const { search = '', hash = '', matches = false, expected } of [
    { expected: 0 },
    { search: '?view=mobile', expected: 10 },
    { hash: '#phone-pairing', expected: 10 },
    { matches: true, expected: 10 },
  ]) {
    const page = browser(owner, {
      location: { protocol: 'http:', origin: 'http://127.0.0.1:8817', search, hash },
      matchMedia: (query) => {
        assert.match(query, /\(pointer: coarse\)/);
        return { matches };
      },
    });
    assert.equal(page.run('state = null; updateState(fixtureState); tab'), expected);
    assert.equal(page.run('visibleTabs().length'), 13);
  }
});

test('quick control shows network setup when the router is offline and exposes controls for a ready bridge', () => {
  const page = browser(owner);
  assert.match(page.run("state.network = { configured: false }; quickOwnerControl()"), /ربط موصل الراوتر/);
  assert.doesNotMatch(page.run('quickOwnerControl()'), /data-act="pause"/);
  assert.match(page.run("state.network = { configured: true, ready: false, status: 'الموصل متوقف' }; quickOwnerControl()"), /الموصل متوقف/);
  assert.doesNotMatch(page.run('quickOwnerControl()'), /data-act="pause"/);
  assert.match(page.run("state.network = { configured: true, ready: true, capabilities: { pause: true } }; quickOwnerControl()"),
    /data-act="pause" data-value="d11"/);
});

test('owner can read Fing results from mobile quick control without revealing its setup or claiming a new Fing scan', async () => {
  const page = browser({ ...owner, canConfigureFing: false,
    network: { configured: true, ready: true, capabilities: { pause: true } } }, {
    location: { protocol: 'https:', origin: 'https://home.example', search: '?view=mobile' },
    matchMedia: () => ({ matches: true }),
    HTMLButtonElement: class {}, HTMLSelectElement: class {},
  });
  page.run(`
    document.activeElement = {};
    var phoneScanRequests = [];
    api = async (path, fields) => {
      phoneScanRequests.push([path, fields]);
      return { state, deviceCount: 4, identifiedCount: 2, typeScan: {
        localSetup: false, fingAllowed: true, fingStatus: 'ready', fingMatches: 2, fingReadAt: 1796302803000,
      } };
    };
  `);
  assert.match(page.run('quickOwnerControl()'), /data-act="mobile-router-scan"/);
  await page.run("handleAction('mobile-router-scan', '')");
  assert.equal(page.run('ownerMobileView'), 'detail');
  assert.equal(page.run('tab'), 2);
  assert.equal(page.run('manageView'), 'add');
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(phoneScanRequests)')), [['/api/action', { action: 'network.detectDeviceTypes' }]]);
  const result = page.run('manageDevicesView()');
  assert.match(result, /أحدث نتائج Fing المتاحة على كمبيوتر البيت/);
  assert.match(result, /Fing Desktop قيد التشغيل هناك/);
  assert.match(result, /وقت قراءة FamilyNito لنتائج Fing/);
  assert.match(result, /نوعًا تقديريًا لـ2 من الأجهزة/);
  assert.doesNotMatch(result, /fing-api-key|إعلانات الأجهزة المحلية|وقت فحص Fing/);

  page.run("routerTypeScan.typeScan.fingStatus = 'notConfigured'; routerTypeScan.typeScan.fingReadAt = null");
  assert.match(page.run('routerTypeScanSummary()'), /فعّل Local API واحفظ مفتاح Fing في FamilyNito على كمبيوتر البيت/);
  assert.doesNotMatch(page.run('routerTypeScanSummary()'), /وقت قراءة FamilyNito/);
  page.run("routerTypeScan.typeScan.fingStatus = 'notRun'; routerTypeScan.typeScan.fingAllowed = false");
  assert.match(page.run('routerTypeScanSummary()'), /رابط FamilyNito الآمن/);
  page.run("state.network.ready = false");
  assert.doesNotMatch(page.run('quickOwnerControl()'), /data-act="mobile-router-scan"/);
});

test('browser push enrollment is opt-in and transmits the subscription for the current account', async () => {
  let permissionChecks = 0;
  let removed = 0;
  let current = null;
  const subscription = {
    endpoint: 'https://push.example/subscription',
    toJSON: () => ({ endpoint: subscription.endpoint, keys: { auth: 'example' } }),
    unsubscribe: async () => { removed++; current = null; },
  };
  const registration = {
    active: true,
    pushManager: {
      getSubscription: async () => current,
      subscribe: async ({ userVisibleOnly, applicationServerKey }) => {
        assert.equal(userVisibleOnly, true);
        assert.deepEqual(Array.from(applicationServerKey), [0, 1, 2]);
        current = subscription;
        return current;
      },
    },
  };
  const page = browser({ ...owner, pushPublicKey: 'AAEC' }, {
    location: { protocol: 'https:', origin: 'https://home.fixture.ts.net' },
    isSecureContext: true,
    PushManager: function PushManager() {},
    Notification: { requestPermission: async () => { permissionChecks++; return 'granted'; } },
    navigator: { serviceWorker: {
      register: async (url) => { assert.equal(url, '/sw.js'); return registration; },
      getRegistration: async () => registration,
    } },
  });
  assert.match(page.run('pushControls()'), /data-act="push-on"/);
  assert.equal(permissionChecks, 0);
  page.run('var pushAction; perform = (action, fields, onSuccess) => { pushAction = { action, fields }; onSuccess(); };');
  await page.run("handleAction('push-on')");
  assert.equal(permissionChecks, 1);
  assert.equal(page.run('pushAction.action'), 'push.subscribe');
  assert.equal(page.run('pushAction.fields.subscription.endpoint'), subscription.endpoint);
  await page.run("handleAction('push-off')");
  assert.equal(page.run('pushAction.action'), 'push.unsubscribe');
  assert.equal(removed, 1);
});

test('router wizard links in three steps: type and address, credentials, then approval', async () => {
  const { catalogEntries } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canVerifyRouter: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    tab = 7;
    var calls = [];
    api = async (path, fields) => {
      calls.push(fields);
      if (fields.action === 'network.inspect') {
        return { state, inspection: { address: fields.address, detection: 'manual', reachable: true,
          identity: state.network.catalog.find(({ id }) => id === 'huawei-ws7100-v2') } };
      }
      if (fields.action === 'network.verifyRouter') return { state, verification: { address: fields.address, model: fields.model, deviceCount: 5 } };
      return { state: { ...state, network: { ...state.network, configured: true, ready: true, router: { host: fields.address, model: fields.model } } },
        verification: { address: fields.address, model: fields.model, deviceCount: 5 } };
    };
  `);
  let view = page.run('networkView()');
  assert.match(view, /نوع الراوتر والعنوان/);
  assert.match(view, /<option value="WS7100 V2">Huawei WiFi AX3/);
  page.value('rw-model', 'WS7100 V2');
  page.value('rw-address', '192.168.3.1');
  await page.run("handleAction('rw-next1')");
  view = page.run('networkView()');
  assert.match(view, /id="rw-pass"/);
  assert.match(view, /id="rw-user"[^>]*value="admin"/);
  page.value('rw-user', 'admin');
  page.value('rw-pass', 'secret-router');
  await page.run("handleAction('rw-next2')");
  assert.equal(page.run("value('rw-pass')"), '');
  view = page.run('networkView()');
  assert.match(view, /اعتماد الربط/);
  assert.match(view, /قرأ البرنامج 5 جهاز/);
  assert.doesNotMatch(view, /secret-router/);
  await page.run("handleAction('rw-connect')");
  const sent = JSON.parse(page.run('JSON.stringify(calls)'));
  assert.deepEqual(sent.map((c) => c.action), ['network.inspect', 'network.verifyRouter', 'network.connectRouter']);
  assert.deepEqual(sent[2], { action: 'network.connectRouter', address: '192.168.3.1', model: 'WS7100 V2', username: 'admin', password: 'secret-router' });
  assert.equal(page.run('routerWizard.password'), '');
  assert.match(page.run('networkView()'), /✓ الراوتر مربوط/);
});

test('router diagnosis shows each step with its fix and the wizard explains unsupported brands', async () => {
  const { catalogEntries } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canVerifyRouter: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    tab = 7;
    api = async (path, fields) => {
      if (fields.action === 'network.diagnose') return { state, diagnosis: { ok: false, summary: 'وُجدت 1 مشكلة. ابدأ بأول بند أحمر.', report: 'r',
        checks: [{ id: 'pc-network', label: 'الكمبيوتر متصل بشبكة البيت', state: 'ok', detail: 'عنوان الكمبيوتر 192.168.3.45' },
          { id: 'linked', label: 'ربط الراوتر بالبرنامج', state: 'fail', detail: 'لم يُربط بعد', fix: 'أكمل معالج ربط الراوتر.', action: 'rw-open' }] } };
      return { state, inspection: { address: '192.168.0.1', reachable: true, detection: 'none', reason: 'unidentified',
        identity: { id: 'unknown', status: 'unknown' }, brand: { id: 'tplink', name: 'تي بي لينك (TP-Link)', support: 'guide' } } };
    };
  `);
  assert.match(page.run('networkView()'), /فحص وإصلاح الربط/);
  await page.run("handleAction('router-diagnose')");
  const view = page.run('networkView()');
  assert.match(view, /class="diag-fail"/);
  assert.match(view, /الحل: أكمل معالج ربط الراوتر/);
  assert.match(view, /data-act="rw-open"/);
  await page.run("handleAction('rw-detect')");
  assert.match(page.run('networkView()'), /راوتر تي بي لينك \(TP-Link\) على 192\.168\.0\.1\. لا يوجد موصّل تحكم/);
});

test('routers without a connector get the four-step DNS guide with the computer address and live coverage', async () => {
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, dnsTakeover: null,
      windowsFilter: { status: 'ready', enabled: true, canConfigure: true, address: '192.168.0.50', devices: [], rules: [],
        coverage: { using: 3, total: 5, listening: true } } },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`routerInspection = { address: '192.168.0.1', reachable: true, identity: { id: 'unknown' },
    brand: { id: 'tplink', name: 'تي بي لينك (TP-Link)', support: 'guide', dnsPath: 'Advanced ← Network ← DHCP Server ← Primary/Secondary DNS.' } };`);
  let view = page.run('hotspotFilterView(state.network.windowsFilter)');
  assert.match(view, /الفلترة لأي راوتر/);
  assert.match(view, /Advanced ← Network ← DHCP Server/);
  assert.match(view, /<bdi>192\.168\.0\.50<\/bdi>/);
  assert.match(view, /3 من 5 جهاز يمر على الفلترة الآن ✓/);
  assert.match(view, /href="http:\/\/192\.168\.0\.1\/"/);
  await page.run("handleAction('dns-guide-step', 'router')");
  view = page.run('hotspotFilterView(state.network.windowsFilter)');
  assert.match(view, /data-act="dns-guide-step" data-value="router"[^>]*>تراجع/);
  page.run("state.network.dnsTakeover = { wanted: false, applied: null }");
  assert.doesNotMatch(page.run('hotspotFilterView(state.network.windowsFilter)'), /الفلترة لأي راوتر/);
});

test('a router name typed by the owner continues when known and offers DNS filtering when unsupported', async () => {
  const { catalogEntries, matchRouterName } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canVerifyRouter: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    tab = 7;
    var typedAnswer = null;
    api = async (path, fields) => ({ state, inspection: { address: fields.address, reachable: true, detection: 'manual',
      identity: { id: 'unknown', status: 'unknown' }, typed: { name: fields.hint, ...typedAnswer } } });
  `);
  assert.match(page.run('networkView()'), /id="rw-other"/);
  page.run(`typedAnswer = { identity: ${JSON.stringify(matchRouterName('راوتر هواوي WS7100 V2'))} }`);
  page.value('rw-model', '');
  page.value('rw-other', 'راوتر هواوي WS7100 V2');
  page.value('rw-address', '192.168.3.1');
  await page.run("handleAction('rw-next1')");
  assert.equal(page.run('routerWizard.step'), 2);
  assert.equal(page.run('routerWizard.model'), 'WS7100 V2');

  page.run("routerWizard.step = 1; typedAnswer = { identity: { id: 'unknown' }, brand: { id: 'zte', name: 'زد تي إي (ZTE)', support: 'guide' } }");
  page.value('rw-model', '');
  page.value('rw-other', 'ZTE MF289F');
  page.value('rw-address', '192.168.0.1');
  await page.run("handleAction('rw-next1')");
  const view = page.run('networkView()');
  assert.match(view, /راوترك: <bdi>ZTE MF289F<\/bdi> — الشركة: زد تي إي \(ZTE\)/);
  assert.match(view, /data-act="dns-guide-open"/);
  assert.match(view, /نسخ طلب دعم هذا الراوتر/);
});

test('the help button opens the assistant, sends the question with a report and shows only clickable safe steps', async () => {
  const page = browser({
    ...owner,
    network: { ...owner.network, canInspect: true, assistant: { configured: true, actions: [] } },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    var sentAssistant = [];
    api = async (path, fields) => {
      if (path === '/api/assistant') { sentAssistant.push(fields); return { ok: true, data: { answer: 'السبب الأرجح: تغيّرت كلمة مرور الراوتر.\\nأعد الربط من المعالج.', actions: [{ id: 'rw-open', label: 'فتح معالج ربط الراوتر' }] } }; }
      return { state, diagnosis: { ok: true, summary: 'كل شيء يعمل ✓', checks: [], report: 'تقرير الفحص' } };
    };
  `);
  assert.match(page.run('connectionStrip()'), /data-act="status-open" data-value="assistant"/);
  await page.run("handleAction('status-open', 'assistant')");
  assert.match(page.run('statusCenterView()'), /id="assistant-form"/);
  page.value('assistant-question', 'الراوتر غير متصل');
  page.value('assistant-report', 'on');
  page.run("document.getElementById('assistant-report').checked = true");
  await page.run("handleAction('assistant-ask')");
  const sent = JSON.parse(page.run('JSON.stringify(sentAssistant)'));
  assert.equal(sent[0].question, 'الراوتر غير متصل');
  assert.match(sent[0].report, /تقرير الفحص/);
  const view = page.run('statusCenterView()');
  assert.match(view, /السبب الأرجح: تغيّرت كلمة مرور الراوتر/);
  assert.match(view, /data-act="rw-open"/);
  assert.match(view, /لا يُنفَّذ شيء إلا إذا ضغطت/);
});

test('a router known to the catalog without a connector is named in the wizard instead of "unknown"', () => {
  const { catalogEntries, identifyRouter } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canVerifyRouter: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`routerInspection = { address: '192.168.8.1', reachable: true, identity: ${JSON.stringify(identifyRouter('H168-383'))}, brand: null };`);
  const message = page.run('routerDetectionMessage(routerInspection)');
  assert.match(message, /وجد البرنامج الراوتر: Brovi \/ ZOWEE H168-383 على 192\.168\.8\.1/);
  assert.match(page.run('networkView()'), /data-act="dns-guide-open"/);
  assert.equal(page.run("wizardModelFor({ identity: { id: 'huawei-b535-932a' } })"), 'B535-932a');
});

test('auto-detect fills the router name for a known model without a connector', async () => {
  const { catalogEntries, identifyRouter } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canVerifyRouter: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    tab = 7;
    api = async (path, fields) => ({ state, inspection: { address: '192.168.8.1', reachable: true, detection: 'reported',
      identity: ${JSON.stringify(identifyRouter('H168-383'))}, brand: { id: 'huawei', name: 'هواوي (Huawei)', support: 'connector' },
      ...(fields.hint ? { typed: { name: fields.hint, identity: { id: 'unknown' }, brand: null } } : {}) } });
  `);
  await page.run("handleAction('rw-detect')");
  assert.equal(page.run('routerWizard.other'), 'Brovi / ZOWEE H168-383');
  assert.match(page.run('networkView()'), /id="rw-other"[^>]*value="Brovi \/ ZOWEE H168-383"/);
  page.value('rw-model', '');
  page.value('rw-other', 'Brovi / ZOWEE H168-383');
  page.value('rw-address', '192.168.8.1');
  await page.run("handleAction('rw-next1')");
  assert.equal(page.run('routerWizard.step'), 2, 'a Huawei-family router without its own connector tries the LTE family connector');
  assert.equal(page.run('routerWizard.model'), 'HUAWEI-LTE');
});

test('a Huawei router that hides its model goes to the LTE-family connector and asks for the password', async () => {
  const { catalogEntries } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canVerifyRouter: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    tab = 7;
    api = async (path, fields) => ({ state, inspection: { address: '192.168.8.1', reachable: true, detection: 'none', reason: 'unidentified',
      identity: { id: 'unknown', status: 'unknown' }, brand: { id: 'huawei', name: 'هواوي (Huawei)', support: 'connector' },
      ...(fields.hint ? { typed: { name: fields.hint, identity: { id: 'unknown' }, brand: { id: 'huawei', name: 'هواوي (Huawei)' } } } : {}) } });
  `);
  await page.run("handleAction('rw-detect')");
  assert.equal(page.run('routerWizard.model'), 'HUAWEI-LTE');
  assert.match(page.run('routerWizard.detected'), /سيُجرَّب موصّل عائلة هواوي/);
  page.value('rw-model', 'HUAWEI-LTE');
  page.value('rw-address', '192.168.8.1');
  await page.run("handleAction('rw-next1')");
  assert.equal(page.run('routerWizard.step'), 2);
  page.run("routerWizard.step = 1; routerWizard.model = '';");
  page.value('rw-model', '');
  page.value('rw-other', 'HUAWEI-B315s-6F85');
  await page.run("handleAction('rw-next1')");
  assert.equal(page.run('routerWizard.step'), 2);
  assert.equal(page.run('routerWizard.model'), 'HUAWEI-LTE');
});

test('the model info button shows catalog data and a typed exact model beats the family choice', async () => {
  const { catalogEntries, matchRouterName } = require('./router-catalog.cjs');
  const page = browser({
    ...owner,
    network: { ...owner.network, ready: false, canInspect: true, canVerifyRouter: true, canConnectRouter: true, catalog: catalogEntries() },
  }, { HTMLButtonElement: class {}, HTMLSelectElement: class {} });
  page.run(`
    document.activeElement = {};
    tab = 7;
    var sentModels = [];
    api = async (path, fields) => { sentModels.push(fields.model); return { state, inspection: { address: '192.168.9.1', reachable: true, detection: 'manual',
      identity: { id: 'unknown', status: 'unknown' }, brand: { id: 'huawei', name: 'هواوي (Huawei)', support: 'connector', addresses: ['192.168.8.1'] }, vendor: 'Huawei Technologies',
      ...(fields.hint ? { typed: { name: fields.hint, identity: ${JSON.stringify(matchRouterName('B315s-936'))}, brand: { id: 'huawei', name: 'هواوي (Huawei)' } } } : {}) } }; };
  `);
  page.value('rw-model', 'HUAWEI-LTE');
  page.value('rw-other', 'B315s-936');
  page.value('rw-address', '192.168.9.1');
  await page.run("handleAction('rw-info')");
  const view = page.run('networkView()');
  assert.match(view, /بيانات الموديل/);
  assert.match(view, /Huawei B315s-936/);
  assert.match(view, /موصّل تحكم متوفر/);
  assert.match(view, /192\.168\.8\.1/);
  assert.match(view, /الشركة حسب MAC: Huawei Technologies/);
  await page.run("handleAction('rw-next1')");
  assert.equal(page.run('routerWizard.model'), 'B315s-936');
  assert.equal(page.run('routerWizard.step'), 2);
  assert.deepEqual(JSON.parse(page.run('JSON.stringify(sentModels)')), ['', 'B315s-936']);
});

test('the update banner and card read the server state and offer «تحديث الآن» only when an update exists', () => {
  const page = browser({ ...owner, network: { ...owner.network,
    update: { current: '8.0.36', latest: '8.0.37', available: true, notes: 'إصلاحات', checkedAt: 1, status: 'idle', message: '', canApply: true } } });
  assert.equal(page.run('updateBanner()'), '', 'the big banner stays closed until the pill is pressed');
  page.run("handleAction('update-toggle', '')");
  const banner = page.run('updateBanner()');
  assert.match(banner, /يتوفر تحديث جديد: الإصدار 8\.0\.37/);
  assert.match(banner, /data-act="update-apply"/);
  const card = page.run('updateCard()');
  assert.match(card, /فحص التحديثات الآن/);
  assert.match(card, /إصلاحات/);
  const current = browser({ ...owner, network: { ...owner.network,
    update: { current: '8.0.37', latest: '8.0.37', available: false, notes: '', checkedAt: 1, status: 'idle', message: '', canApply: true } } });
  assert.equal(current.run('updateBanner()'), '');
  assert.match(current.run('updateCard()'), /لديك أحدث إصدار/);
  const downloading = browser({ ...owner, network: { ...owner.network,
    update: { current: '8.0.36', latest: '8.0.37', available: true, notes: '', checkedAt: 1, status: 'downloading', message: 'جارٍ تنزيل', progress: 42, canApply: true } } });
  assert.match(downloading.run('updateBanner()'), /aria-valuenow="42"[^]*>42%</);
  const installing = browser({ ...owner, network: { ...owner.network,
    update: { current: '8.0.36', latest: '8.0.37', available: true, notes: '', checkedAt: 1, status: 'installing', message: 'تثبيت', progress: 100, canApply: true } } });
  assert.match(installing.run('updateCard()'), /اكتمل 100%/);
});

test('a rule on «الجميع» shows as inherited on a device instead of «مسموح»', () => {
  const page = browser({ ...owner, rules: [{ id: 5, t: 'all', c: 'YouTube', kind: 'دائم' }] });
  page.run("filterScope = 'd11'");
  const row = page.run("ruleRow('YouTube', state.rules)");
  assert.match(row, /من قاعدة «جميع الأجهزة»|من قاعدة «/);
  assert.doesNotMatch(row, /rule-state open/);
  const view = page.run('rulesView()');
  assert.match(view, /قاعدة موروثة/);
});

test('«ما الجديد» opens the settings section with the release notes visible', () => {
  const page = browser({ ...owner, network: { ...owner.network,
    update: { current: '8.0.40', latest: '8.0.41', available: true, notes: '# الجديد\n- شريط تقدم', checkedAt: 1, status: 'idle', message: '', canApply: true } } });
  page.run("handleAction('update-toggle', '')");
  assert.doesNotMatch(page.run('updateBanner()'), /شريط تقدم/);
  page.run("handleAction('update-notes', '')");
  assert.match(page.run('updateBanner()'), /شريط تقدم/, 'the notes open right under the green banner');
  assert.match(page.run('updateBanner()'), /إخفاء ما الجديد/);
  page.run("handleAction('status-open', 'sec-update')");
  assert.equal(page.run('tab'), 9);
  assert.match(page.run('views[9]()'), /شريط تقدم/);
});

test('the sidebar has no «شرح القسم» speech button', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /شرح القسم|data-act="speak"/);
  assert.doesNotMatch(clientSource, /SpeechSynthesis|case 'speak'/);
});

test('the assistant pill is green when active, orange when not enabled, neutral before the check', () => {
  const mk = (a) => browser({ ...owner, network: { ...owner.network, assistant: a } }).run('connectionStrip()');
  assert.match(mk({ ready: true }), /help-pill link-on[^>]*>[\s\S]*?<b>نشط<\/b>/);
  assert.match(mk({ ready: false }), /help-pill link-warn[^>]*>[\s\S]*?<b>غير مفعّل<\/b>/);
  assert.match(mk({}), /help-pill"[^>]*>[\s\S]*?<b>مساعدة<\/b>/);
});

test('an update button sits in the top status strip right after «المساعدة», and only when an update exists', () => {
  const none = browser({ ...owner, network: { ...owner.network, assistant: { ready: true }, update: { current: '8.0.42', latest: '8.0.42', available: false, status: 'idle', canApply: true } } });
  assert.match(none.run('connectionStrip()'), /is-ok[\s\S]*محدَّث 8\.0\.42/, 'up to date: a green pill that says so');
  assert.doesNotMatch(none.run('connectionStrip()'), /is-new/);
  const page = browser({ ...owner, network: { ...owner.network, assistant: { ready: true }, update: { current: '8.0.41', latest: '8.0.42', available: true, notes: 'x', status: 'idle', canApply: true } } });
  const strip = page.run('connectionStrip()');
  assert.match(strip, /help-pill[\s\S]*update-pill/, 'the update pill comes right after the help pill');
  assert.match(strip, /التحديث<\/span><b>متوفر 8\.0\.42/);
  assert.match(strip, /link-on help-pill|help-pill link-on/, 'an active assistant gets a green pill');
  assert.match(strip, /<b>نشط<\/b>/);
  assert.match(strip, /is-new/, 'an update turns the pill orange');
  assert.equal(page.run('updateBanner()'), '');
  page.run("handleAction('update-toggle', '')");
  assert.match(page.run('updateBanner()'), /data-act="update-apply"/);
  const busy = browser({ ...owner, network: { ...owner.network, assistant: { ready: true }, update: { current: '8.0.41', latest: '8.0.42', available: true, status: 'downloading', progress: 42, message: 'تنزيل', canApply: true } } });
  assert.match(busy.run('connectionStrip()'), /42%/);
  const failed = browser({ ...owner, network: { ...owner.network, assistant: { ready: true }, update: { current: '8.0.41', latest: '8.0.42', available: true, status: 'failed', message: 'x', canApply: true } } });
  assert.match(failed.run('connectionStrip()'), /is-fail/, 'a failed update turns the pill red');
  assert.match(busy.run('updateBanner()'), /update-progress/, 'while installing, the progress bar shows without pressing anything');
});
