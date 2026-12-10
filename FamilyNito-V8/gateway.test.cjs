'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { createGateway, normalizeMac, contentRevision, contentPlanRevision } = require('./gateway.cjs');

const CHILD = '02:00:00:00:00:11';
const OWNER = '02:00:00:00:00:12';
const UNLISTED = '02:00:00:00:00:13';
const TEST_PASSWORD = 'unit-fixture';
const CONNECTOR = 'http://127.0.0.1:8767';

test('connector endpoint restrictions reject other destinations before making a request', async () => {
    const unconfigured = createGateway();
    assert.deepEqual(await unconfigured.read(), {
        configured: false, ready: false, router: null,
        capabilities: { pause: false, applicationFiltering: false, siteFiltering: false, contentPolicy: false,
            essentialServices: false, bypassProtection: false, hotspot: false }, wifiPresence: null, devices: [],
    });
    await assert.rejects(unconfigured.setPaused(CHILD, true), { code: 'gatewayUnconfigured' });
    for (const url of ['http://127.0.0.1:8768/', 'http://192.168.1.1:8443/', 'https://example.com:8443/',
        'https://127.0.0.1:8443/', 'http://127.0.0.1:8767/phone/', 'http://u:p@127.0.0.1:8767/']) {
        assert.throws(() => createGateway({ url, password: TEST_PASSWORD }), { code: 'invalidGateway' });
    }
    assert.throws(() => createGateway({ url: 'https://192.168.44.1:8443/', password: TEST_PASSWORD }), { code: 'missingGatewayCA' });
    assert.throws(() => createGateway({ url: CONNECTOR, password: TEST_PASSWORD, protectedMacs: ['invalid'] }), { code: 'invalidProtectedDevices' });
    assert.throws(() => createGateway({ url: CONNECTOR }), { code: 'missingGatewayCredentials' });
    assert.equal(normalizeMac('02-1A-0C-0C-01-FF'), '02:1a:0c:0c:01:ff');
    assert.equal(normalizeMac('01:00:5e:00:00:11'), null);
});

test('OpenWrt Wi-Fi presence uses only fresh marked station snapshots from the authorized source', async t => {
    const privateURL = 'https://192.168.44.1:8443';
    const capture = Date.now();
    const snapshot = { version: 1, configured: true, ready: true,
        associatedMacs: [CHILD, '02:00:00:00:00:AA', CHILD], capturedAt: capture };
    let wifiPresence = snapshot;
    function stubRequest(allowedURL, manualOnly) {
        return (url, options, response) => {
            assert.equal(url.origin, allowedURL);
            assert.equal(url.pathname, '/api/state');
            assert.equal(options.headers.Authorization, `Basic ${Buffer.from(`admin:${TEST_PASSWORD}`).toString('base64')}`);
            const req = new EventEmitter();
            req.end = () => queueMicrotask(() => {
                const stream = new PassThrough();
                stream.statusCode = 200;
                stream.headers = { 'content-type': 'application/json' };
                response(stream);
                stream.end(JSON.stringify({ ready: true, manualOnly, demo: false, devices: [],
                    router: { model: manualOnly ? 'GHTelcom H138-380' : 'OpenWrt' }, wifiPresence }));
                req.emit('close');
            });
            return req;
        };
    }
    t.mock.method(https, 'request', stubRequest(privateURL, false));
    t.mock.method(http, 'request', stubRequest(CONNECTOR, true));
    const openwrt = createGateway({ url: privateURL, password: TEST_PASSWORD, ca: 'fixture certificate' });
    const huawei = createGateway({ url: CONNECTOR, password: TEST_PASSWORD });

    assert.deepEqual((await openwrt.read()).wifiPresence, {
        configured: true, ready: true, associatedMacs: [CHILD, '02:00:00:00:00:aa'], capturedAt: capture,
    });
    assert.equal((await huawei.read()).wifiPresence, null);
    const unknown = { configured: true, ready: false, associatedMacs: [], capturedAt: null };
    wifiPresence = { ...snapshot, ready: false };
    assert.deepEqual((await openwrt.read()).wifiPresence, unknown);
    wifiPresence = { ...snapshot, associatedMacs: [CHILD, 'invalid'] };
    assert.deepEqual((await openwrt.read()).wifiPresence, unknown);
    wifiPresence = { ...snapshot, capturedAt: null };
    assert.deepEqual((await openwrt.read()).wifiPresence, unknown);
    wifiPresence = { ...snapshot, associatedMacs: [] };
    assert.deepEqual((await openwrt.read()).wifiPresence, { ...unknown, ready: true, capturedAt: capture });
    wifiPresence = { ...snapshot, version: 2 };
    assert.equal((await openwrt.read()).wifiPresence, null);
});

test('OpenWrt content changes require the exact revision in a fresh authenticated read', async t => {
    const privateURL = 'https://192.168.44.1:8443';
    const plan = { policies: [{ mac: CHILD, deviceId: 2, assignmentVersion: 3, blockAll: true,
        allowlistOnly: true, allowDomains: ['staff.example.com', 'school.example.org'], blockDomains: [], restrictDns: true }] };
    const empty = { policies: [] };
    const initialRevision = contentRevision(empty);
    assert.equal(initialRevision, 'cd59036f92de48974d69907bc470ba06f9a27cbf83dea3582fc895678fca4164');
    assert.equal(contentRevision(plan), contentRevision({ policies: [{ ...plan.policies[0], deviceId: 8,
        allowDomains: ['school.example.org', 'staff.example.com', 'staff.example.com'] }] }));
    assert.throws(() => contentRevision({ policies: [{ ...plan.policies[0], blockDomains: ['a.org/4#x'] }] }),
        { code: 'invalidContentPolicy' });
    let currentRevision = initialRevision;
    let currentPlanRevision = initialRevision;
    let autonomousExpiry = false;
    let contentReady = true;
    let leaseChanges = true;
    const requests = [];
    const connector = http.createServer(async (req, res) => {
        requests.push([req.method, req.url]);
        assert.equal(req.headers.authorization, `Basic ${Buffer.from(`admin:${TEST_PASSWORD}`).toString('base64')}`);
        const base = {
            demo: false, ready: true, manualOnly: false, router: { model: 'OpenWrt' },
            devices: [{ mac: CHILD, blocked: false, paused: false, listed: true, canControl: true }],
        };
        let responseRevision = currentRevision;
        let responsePlanRevision = currentPlanRevision;
        if (req.method === 'POST') {
            assert.equal(req.url, '/api/familynito/content');
            assert.equal(req.headers.origin, privateURL);
            assert.equal(req.headers['x-home-internet'], '1');
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const posted = JSON.parse(Buffer.concat(chunks));
            assert.deepEqual(Object.keys(posted.policies[0] || {}), posted.policies.length ?
                ['allowDomains', 'allowlistOnly', 'blockAll', 'blockDomains', 'mac', 'restrictDns'] : []);
            responseRevision = contentRevision(posted);
            responsePlanRevision = contentPlanRevision(posted);
            if (leaseChanges) {
                currentRevision = responseRevision;
                currentPlanRevision = responsePlanRevision;
            }
        } else {
            assert.equal(req.url, '/api/state');
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ...base, content: { version: 1, ready: contentReady,
            revision: contentReady ? responseRevision : null, autonomousExpiry, planRevision: responsePlanRevision } }));
    });
    await new Promise((resolve, reject) => connector.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => connector.close(resolve)));
    const makeRequest = http.request;
    t.mock.method(https, 'request', (url, options, callback) => {
        assert.equal(url.origin, privateURL);
        assert.equal(options.rejectUnauthorized, true);
        assert.equal(options.ca, 'test CA');
        const fixture = new URL(url.pathname, `http://127.0.0.1:${connector.address().port}`);
        return makeRequest(fixture, options, callback);
    });
    const gateway = createGateway({ url: privateURL, password: TEST_PASSWORD, protectedMacs: [OWNER], ca: 'test CA' });
    const before = await gateway.read();
    assert.equal(before.capabilities.contentPolicy, true);
    assert.equal(before.capabilities.hotspot, false);
    await assert.rejects(gateway.setContent({ policies: [{ ...plan.policies[0], mac: OWNER }] }, before),
        { code: 'gatewayDeviceProtected' });
    assert.equal(requests.length, 1);
    const enforced = await gateway.setContent(plan, before);
    assert.equal(enforced.content.revision, contentRevision(plan));
    assert.equal(enforced.devices[0].currentPaused, false);
    assert.deepEqual(requests.map(([method]) => method), ['GET', 'POST', 'GET']);
    assert.equal((await gateway.setContent(plan, enforced)).changed, false);
    assert.equal(requests.length, 3);

    const startsAt = Date.now();
    const timed = { ...plan, expirations: [{ mac: CHILD, startsAt, expiresAt: startsAt + 60_000,
        fallback: { ...plan.policies[0], allowDomains: [] } }] };
    await assert.rejects(gateway.setContent(timed, enforced), { code: 'contentUnsupported' });
    autonomousExpiry = true;
    const verified = await gateway.setContent(timed, await gateway.read());
    assert.equal(verified.content.revision, contentRevision(plan));
    assert.equal(verified.content.planRevision, contentPlanRevision(timed));
    assert.notEqual(verified.content.planRevision, verified.content.revision);

    leaseChanges = false;
    await assert.rejects(gateway.setContent(empty), { code: 'gatewayUnconfirmed' });
    contentReady = false;
    const unavailable = await gateway.read();
    assert.equal(unavailable.capabilities.siteFiltering, false);
    assert.equal(unavailable.content.revision, null);
    await assert.rejects(gateway.setContent(plan, unavailable), { code: 'contentUnsupported' });
});

test('a local fixture receives scoped authenticated writes and proves them with a fresh read', async t => {
    let paused = false;
    let ready = true;
    let demo = false;
    let redirect = false;
    let duplicate = false;
    let persists = true;
    let scheduleBlocks = false;
    const visits = [];
    const state = () => ({
        ready, demo, manualOnly: true, router: { model: 'GHTelcom H138-380', host: '192.168.44.1' },
        devices: [
            { mac: CHILD, hostname: 'هاتف الاختبار', listed: true, paused, blocked: paused || scheduleBlocks, canControl: true },
            { mac: OWNER, hostname: 'المدير', listed: true, paused: false, blocked: false, canControl: false },
            { mac: UNLISTED, listed: false, paused: false, blocked: false, canControl: true },
            ...(duplicate ? [{ mac: CHILD, listed: true }] : []),
        ],
    });
    const fixture = http.createServer(async (req, res) => {
        visits.push([req.method, req.url, req.headers.origin, req.headers['x-home-internet']]);
        const authorized = req.headers.authorization === `Basic ${Buffer.from(`admin:${TEST_PASSWORD}`).toString('base64')}`;
        const reply = (status, payload, headers = {}) => {
            res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
            res.end(JSON.stringify(payload));
        };
        if (!authorized) return reply(401, { password: 'should not be included in an error' });
        if (redirect) return reply(302, {}, { Location: '/unexpected' });
        if (req.method === 'GET' && req.url === '/api/state') return reply(200, state());
        if (req.method !== 'POST' || req.url !== `/api/devices/${CHILD}`) return reply(404, {});
        if (req.headers.origin !== CONNECTOR || req.headers['x-home-internet'] !== '1') return reply(403, {});
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (typeof body.paused !== 'boolean' || Object.keys(body).length !== 1) return reply(400, {});
        if (persists) paused = body.paused;
        return reply(200, state());
    });
    await new Promise((resolve, reject) => fixture.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => fixture.close(resolve)));

    // Keep the production URL validation exercised while redirecting this test's socket to its ephemeral fixture.
    // The fixed port may contain a running owner's connector, which tests must never contact.
    const startRequest = http.request;
    t.mock.method(http, 'request', (url, options, callback) => {
        assert.equal(url.origin, CONNECTOR);
        assert.ok(url.pathname.startsWith('/api/'));
        const target = new URL(url.pathname, `http://127.0.0.1:${fixture.address().port}`);
        return startRequest(target, options, callback);
    });

    const gateway = createGateway({ url: CONNECTOR, password: TEST_PASSWORD });
    const initial = await gateway.read();
    assert.equal(initial.ready, true);
    assert.equal(initial.capabilities.pause, true);
    assert.equal(initial.capabilities.applicationFiltering, false);
    assert.equal(initial.devices[0].name, 'هاتف الاختبار');
    assert.equal(initial.devices[0].currentPaused, false);
    assert.equal(initial.devices[1].canControl, false);
    assert.equal(initial.devices[2].currentPaused, null);
    await assert.rejects(gateway.setPaused(CHILD, true, initial, '["Different fixture","192.168.44.2"]'), { code: 'gatewayRouterChanged' });
    await assert.rejects(gateway.setPaused(OWNER, true), { code: 'gatewayDeviceProtected' });
    await assert.rejects(gateway.setPaused(UNLISTED, true), { code: 'gatewayDeviceProtected' });
    await assert.rejects(gateway.setPaused('02:00:00:00:00:14', true), { code: 'gatewayDeviceProtected' });
    assert.equal(visits.filter(([method]) => method === 'POST').length, 0);

    const beforeWrites = visits.length;
    const stopped = await gateway.setPaused(CHILD, true);
    assert.equal(stopped.changed, true);
    assert.equal(stopped.device.currentPaused, true);
    assert.deepEqual(visits.slice(beforeWrites).map(([method]) => method), ['GET', 'POST', 'GET']);
    assert.deepEqual(visits[beforeWrites + 1], ['POST', `/api/devices/${CHILD}`, CONNECTOR, '1']);
    const unchanged = await gateway.setPaused(CHILD, true);
    assert.equal(unchanged.changed, false);
    assert.equal(visits.at(-1)[0], 'GET');
    const sharedPreflight = await gateway.read();
    const beforeReuse = visits.length;
    assert.equal((await gateway.setPaused(CHILD, false, sharedPreflight)).device.currentPaused, false);
    assert.deepEqual(visits.slice(beforeReuse).map(([method]) => method), ['POST', 'GET']);
    const beforeUntrusted = visits.length;
    assert.equal((await gateway.setPaused(CHILD, false, { ...sharedPreflight })).device.currentPaused, false);
    assert.deepEqual(visits.slice(beforeUntrusted).map(([method]) => method), ['GET']);

    persists = false;
    await assert.rejects(gateway.setPaused(CHILD, true), { code: 'gatewayUnconfirmed' });
    persists = true;
    scheduleBlocks = true;
    await assert.rejects(gateway.setPaused(CHILD, false), { code: 'gatewayUnconfirmed' });
    scheduleBlocks = false;
    ready = false;
    assert.equal((await gateway.read()).devices[0].currentPaused, null);
    await assert.rejects(gateway.setPaused(CHILD, true), { code: 'gatewayNotReady' });
    ready = true;

    const wrong = createGateway({ url: CONNECTOR, password: 'test-invalid' });
    await assert.rejects(wrong.read(), error => error.code === 'gatewayAuth' && !error.message.includes('password'));
    duplicate = true;
    await assert.rejects(gateway.read(), { code: 'gatewayFormat' });
    duplicate = false;
    demo = true;
    await assert.rejects(gateway.read(), { code: 'gatewayUnsupported' });
    demo = false;
    redirect = true;
    await assert.rejects(gateway.read(), { code: 'gatewayRedirect' });
    assert.equal(visits.some(([, path]) => path === '/unexpected'), false);
});
