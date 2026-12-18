'use strict';

const http = require('node:http');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { isIPv4 } = require('node:net');

const MAX_RESPONSE_BYTES = 1024 * 1024;
const PREFLIGHT_MAX_AGE_MS = 2000;
const CAPABILITIES = Object.freeze({ pause: false, contentPolicy: false, applicationFiltering: false,
    siteFiltering: false, essentialServices: false, bypassProtection: false, hotspot: false });
const CONTENT_LIMITATIONS = [
    'تعتمد فلترة التطبيقات والنطاقات على عناوين DNS وقد تتأثر بالخوادم المشتركة.',
    'الحماية الجزئية تقيّد DNS المعتاد والمنفذ 853، ولا تكشف كل اتصالات VPN أو DNS المشفّر.',
    'استثناء الخدمات الضرورية يقتصر على النطاقات التي عيّنها المالك ويتطلب اختبارها.',
];
const CONTENT_REVISION = /^[0-9a-f]{64}$/;
const CONTENT_MAX_DEVICES = 128;
const CONTENT_MAX_DOMAINS = 240;
const CONTENT_MAX_ASSIGNMENTS = 1024;
const CONTENT_REQUEST_BYTES = 262144;
const MAX_ALLOWANCE_MS = 120 * 60_000;
const WIFI_STATION_LIMIT = 1024;

class GatewayError extends Error {
    constructor(code, message, status = 502) {
        super(message);
        this.name = 'GatewayError';
        this.code = code;
        this.status = status;
    }
}

function normalizeMac(value) {
    if (typeof value !== 'string') return null;
    const mac = value.trim().toLowerCase().replaceAll('-', ':');
    if (!/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) return null;
    if (mac === '00:00:00:00:00:00' || Number.parseInt(mac.slice(0, 2), 16) % 2) return null;
    return mac;
}

function validDomain(domain) {
    if (typeof domain !== 'string' || domain.length > 253) return false;
    const labels = domain.split('.');
    return labels.length >= 2 && /[a-z]/.test(labels.at(-1))
        && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

function normalizeRows(plan) {
    if (!Array.isArray(plan?.policies) || plan.policies.length > CONTENT_MAX_DEVICES) {
        throw new GatewayError('invalidContentPolicy', 'قائمة سياسات المحتوى غير صالحة أو كبيرة جدًا.', 400);
    }
    const macs = new Set();
    const domains = new Set();
    let assignments = 0;
    const policies = plan.policies.map(row => {
        const mac = normalizeMac(row?.mac);
        if (!mac || macs.has(mac) || ['blockAll', 'allowlistOnly', 'restrictDns'].some(field => typeof row[field] !== 'boolean')) {
            throw new GatewayError('invalidContentPolicy', 'تعريف أحد الأجهزة أو سياساته غير صالح.', 400);
        }
        macs.add(mac);
        const domainList = name => {
            const list = row[name];
            if (!Array.isArray(list) || list.length > CONTENT_MAX_DOMAINS || !list.every(validDomain)) {
                throw new GatewayError('invalidContentPolicy', 'تتضمن قواعد المحتوى نطاقًا غير صالح.', 400);
            }
            for (const domain of list) domains.add(domain);
            const unique = [...new Set(list)].sort();
            assignments += unique.length;
            return unique;
        };
        // Keep the property order consistent with the router's sorted JSON.
        const entry = { allowDomains: domainList('allowDomains'), allowlistOnly: row.allowlistOnly,
            blockAll: row.blockAll, blockDomains: domainList('blockDomains') };
        if (row.essentialDomains !== undefined) {
            const essential = domainList('essentialDomains');
            if (!essential.every(domain => entry.allowDomains.includes(domain))) {
                throw new GatewayError('invalidContentPolicy', 'استثناء ضروري غير مدرج ضمن النطاقات المسموح بها.', 400);
            }
            if (essential.length) entry.essentialDomains = essential;
        }
        return { ...entry, mac, restrictDns: row.restrictDns };
    });
    if (domains.size > CONTENT_MAX_DOMAINS || assignments > CONTENT_MAX_ASSIGNMENTS) {
        throw new GatewayError('invalidContentPolicy', 'تجاوزت قواعد المحتوى عدد النطاقات المسموح.', 400);
    }
    policies.sort((first, second) => first.mac < second.mac ? -1 : Number(first.mac > second.mac));
    return policies;
}

function normalizeContent(plan) {
    const policies = normalizeRows(plan);
    if (plan.expirations === undefined || (Array.isArray(plan.expirations) && plan.expirations.length === 0)) {
        return { policies };
    }
    if (!Array.isArray(plan.expirations) || plan.expirations.length > CONTENT_MAX_DEVICES) {
        throw new GatewayError('invalidContentPolicy', 'قائمة انتهاء السماح غير صالحة.', 400);
    }
    const seen = new Set();
    const expirations = plan.expirations.map(row => {
        const mac = normalizeMac(row?.mac);
        const { expiresAt, startsAt } = row ?? {};
        if (!mac || seen.has(mac) || !Number.isSafeInteger(startsAt) || !Number.isSafeInteger(expiresAt)
            || startsAt <= 0 || expiresAt <= startsAt || expiresAt - startsAt > MAX_ALLOWANCE_MS) {
            throw new GatewayError('invalidContentPolicy', 'مدة انتهاء السماح غير صالحة.', 400);
        }
        seen.add(mac);
        const fallback = normalizeRows({ policies: [row.fallback] })[0];
        if (fallback.mac !== mac) {
            throw new GatewayError('invalidContentPolicy', 'جهاز انتهاء السماح غير مطابق.', 400);
        }
        return { expiresAt, fallback, mac, startsAt };
    }).sort((a, b) => a.mac < b.mac ? -1 : Number(a.mac > b.mac));
    return { expirations, policies };
}

function revisionOf(content) {
    return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

function contentRevision(plan) {
    return revisionOf({ policies: normalizeRows(plan) });
}

function contentPlanRevision(plan) { return revisionOf(normalizeContent(plan)); }

function privateIPv4(hostname) {
    if (!isIPv4(hostname)) return false;
    const [first, second] = hostname.split('.').map(Number);
    return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}

function configuration(config) {
    let url;
    try {
        url = new URL(config.url);
    } catch {
        throw new GatewayError('invalidGateway', 'عنوان بوابة FamilyNito غير صالح.', 400);
    }
    const local = url.origin === 'http://127.0.0.1:8767' || (config.managed === true
        && url.protocol === 'http:' && url.hostname === '127.0.0.1' && Number(url.port) >= 1024);
    const openwrt = url.protocol === 'https:' && url.port === '8443' && privateIPv4(url.hostname);
    if ((!local && !openwrt) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
        throw new GatewayError('invalidGateway', 'اختر رابط إدارة محليًا يدعمه موصل FamilyNito.', 400);
    }
    if (openwrt && !(Buffer.isBuffer(config.ca) ? config.ca.length : typeof config.ca === 'string' && config.ca.trim())) {
        throw new GatewayError('missingGatewayCA', 'تتطلب بوابة OpenWrt شهادة الثقة الخاصة بها.', 400);
    }
    if (typeof config.password !== 'string' || !config.password || /[\r\n]/.test(config.password)) {
        throw new GatewayError('missingGatewayCredentials', 'يلزم ضبط كلمة مرور حساب إدارة الموصل على الخادم.', 400);
    }
    if (config.protectedMacs !== undefined && !Array.isArray(config.protectedMacs)) {
        throw new GatewayError('invalidProtectedDevices', 'قائمة الأجهزة المحمية غير صالحة.', 400);
    }
    const protectedMacs = new Set((config.protectedMacs || []).map(normalizeMac));
    if (protectedMacs.has(null)) {
        throw new GatewayError('invalidProtectedDevices', 'أحد معرّفات الأجهزة المحمية غير صالح.', 400);
    }
    const requestedTimeout = config.timeoutMs;
    const timeoutMs = Number.isInteger(requestedTimeout) && requestedTimeout >= 100 && requestedTimeout <= 30000
        ? requestedTimeout : 8000;
    return {
        url,
        local,
        ca: openwrt ? config.ca : undefined,
        authorization: `Basic ${Buffer.from(`admin:${config.password}`, 'utf8').toString('base64')}`,
        protectedMacs,
        canWrite: (local && config.managed !== true) || protectedMacs.size > 0,
        managed: config.managed === true,
        timeoutMs,
    };
}

const WIFI_MODES = new Set(['wpa2', 'wpa2wpa3', 'wpa3']);

function request(options, path, body) {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = { Accept: 'application/json', Authorization: options.authorization };
    if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = payload.length;
        headers['X-Home-Internet'] = '1';
        headers.Origin = options.url.origin;
    }

    return new Promise((resolve, reject) => {
        const transport = options.local ? http : https;
        const target = new URL(path, options.url);
        const req = transport.request(target, {
            method: payload ? 'POST' : 'GET', headers, agent: false,
            ...(options.local ? {} : { ca: options.ca, rejectUnauthorized: true }),
        }, res => {
            if (res.statusCode !== 200) {
                res.destroy();
                if (res.statusCode === 401 || res.statusCode === 403) {
                    reject(new GatewayError('gatewayAuth', 'لم تقبل البوابة بيانات الدخول أو الصلاحية.'));
                } else if (res.statusCode >= 300 && res.statusCode < 400) {
                    reject(new GatewayError('gatewayRedirect', 'أعادت البوابة التوجيه إلى عنوان آخر.'));
                } else {
                    reject(new GatewayError('gatewayRejected', 'لم تؤكد البوابة قبول الطلب.'));
                }
                return;
            }
            const mime = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
            if (mime !== 'application/json') {
                res.destroy();
                reject(new GatewayError('gatewayFormat', 'استجابة البوابة ليست من موصل مدعوم.'));
                return;
            }
            let size = 0;
            const chunks = [];
            res.on('data', chunk => {
                size += chunk.length;
                if (size > MAX_RESPONSE_BYTES) {
                    reject(new GatewayError('gatewayFormat', 'تجاوزت استجابة البوابة الحجم المسموح.'));
                    res.destroy();
                    return;
                }
                chunks.push(chunk);
            });
            res.on('error', () => reject(new GatewayError('gatewayUnavailable', 'انقطع الاتصال بالبوابة.')));
            res.on('end', () => {
                try {
                    resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                } catch {
                    reject(new GatewayError('gatewayFormat', 'تعذرت قراءة استجابة البوابة.'));
                }
            });
        });
        const timeout = setTimeout(() => {
            reject(new GatewayError('gatewayTimeout', 'انتهى وقت انتظار البوابة.'));
            req.destroy();
        }, options.timeoutMs);
        req.on('close', () => clearTimeout(timeout));
        req.on('error', () => reject(new GatewayError('gatewayUnavailable', 'تعذر الوصول إلى البوابة أو التحقق من اتصالها.')));
        req.end(payload);
    });
}

function observedWifi(payload, options) {
    const observed = payload.wifiPresence;
    if (options.local || observed?.version !== 1 || typeof observed.configured !== 'boolean') return null;
    const unknown = { configured: observed.configured, ready: false, associatedMacs: [], capturedAt: null };
    if (!unknown.configured || observed.ready !== true || !Array.isArray(observed.associatedMacs)
        || observed.associatedMacs.length > WIFI_STATION_LIMIT || !Number.isSafeInteger(observed.capturedAt)
        || observed.capturedAt <= 0) return unknown;
    const macs = observed.associatedMacs.map(normalizeMac);
    if (macs.includes(null)) return unknown;
    return { ...unknown, ready: true, associatedMacs: [...new Set(macs)].sort(), capturedAt: observed.capturedAt };
}

function observedState(payload, options) {
    if (!payload || payload.demo !== false || typeof payload.ready !== 'boolean' || !Array.isArray(payload.devices)
        || typeof payload.manualOnly !== 'boolean' || payload.manualOnly !== options.local
        || !payload.router || typeof payload.router.model !== 'string') {
        throw new GatewayError('gatewayUnsupported', 'لم تؤكد الاستجابة وجود بوابة تشغيل مدعومة.');
    }
    const known = new Map();
    const inventoryCapturedAt = options.managed && payload.ready && Number.isSafeInteger(payload.inventoryCapturedAt)
        && payload.inventoryCapturedAt > 0 ? payload.inventoryCapturedAt : null;
    for (const row of payload.devices) {
        const mac = normalizeMac(row?.mac);
        if (!mac) continue;
        if (known.has(mac)) {
            throw new GatewayError('gatewayFormat', 'تكرر معرّف جهاز في استجابة البوابة.');
        }
        const listed = row.listed === true;
        const addresses = inventoryCapturedAt && row.presence === 'connected' && Array.isArray(row.addresses)
            ? [...new Set(row.addresses.slice(0, 8).filter((address) => typeof address === 'string' && isIPv4(address)))] : [];
        known.set(mac, {
            mac,
            name: String(row.name || row.hostname || mac).slice(0, 100),
            currentPaused: payload.ready && listed && typeof row.blocked === 'boolean' ? row.blocked : null,
            explicitPaused: payload.ready && listed && typeof row.paused === 'boolean' ? row.paused : null,
            known: listed,
            ...(inventoryCapturedAt && ['connected', 'offline'].includes(row.presence) ? { presence: row.presence } : {}),
            ...(typeof (row.deviceHostname || row.hostname) === 'string' ? { hostname: (row.deviceHostname || row.hostname).slice(0, 100) } : {}),
            ...(inventoryCapturedAt && typeof row.typeHint === 'string' ? { typeHint: row.typeHint.slice(0, 80) } : {}),
            ...(inventoryCapturedAt && Array.isArray(row.typeHints) ? {
                typeHints: row.typeHints.slice(0, 3).filter((value) => typeof value === 'string').map((value) => value.slice(0, 80)),
            } : {}),
            ...(inventoryCapturedAt && Array.isArray(row.modelHints) ? {
                modelHints: row.modelHints.slice(0, 4).filter((value) => typeof value === 'string').map((value) => value.slice(0, 80)),
            } : {}),
            ...(inventoryCapturedAt && Array.isArray(row.osHints) ? {
                osHints: row.osHints.slice(0, 4).filter((value) => typeof value === 'string').map((value) => value.slice(0, 80)),
            } : {}),
            ...(addresses.length === 1 ? { inventoryAddress: addresses[0] } : {}),
            ...(typeof row.controlNote === 'string' && row.controlNote ? { controlNote: row.controlNote.slice(0, 200) } : {}),
            canControl: payload.ready && listed && options.canWrite && row.canControl === true && !options.protectedMacs.has(mac),
        });
    }
    const contentSupported = !options.local && payload.content?.version === 1;
    const contentReady = !!(contentSupported && payload.ready && options.canWrite
        && payload.content.ready === true && CONTENT_REVISION.test(payload.content.revision));
    const autonomousExpiry = !!(contentReady && payload.content.autonomousExpiry === true
        && CONTENT_REVISION.test(payload.content.planRevision));
    return {
        configured: true,
        ready: payload.ready,
        router: { model: payload.router.model.slice(0, 100), host: String(payload.router.host || '').slice(0, 100) },
        ...(inventoryCapturedAt ? { inventoryCapturedAt } : {}),
        capabilities: { ...CAPABILITIES, pause: options.canWrite, contentPolicy: contentReady,
            applicationFiltering: contentReady, siteFiltering: contentReady,
            essentialServices: contentReady, bypassProtection: contentReady, autonomousExpiry },
        content: contentSupported ? {
            ready: contentReady, revision: contentReady ? payload.content.revision : null, limitations: CONTENT_LIMITATIONS,
            autonomousExpiry, planRevision: autonomousExpiry ? payload.content.planRevision : null,
        } : null,
        wifiPresence: observedWifi(payload, options),
        devices: [...known.values()],
    };
}

function routerIdentity(report) {
    const { model, host } = report?.router || {};
    return typeof model === 'string' && model && typeof host === 'string' && host ? JSON.stringify([model, host]) : null;
}

function createGateway(config) {
    if (!config?.url) {
        return {
            read: async () => ({ configured: false, ready: false, router: null, capabilities: { ...CAPABILITIES },
                wifiPresence: null, devices: [] }),
            setPaused: async () => { throw new GatewayError('gatewayUnconfigured', 'لم تُضبط بوابة الشبكة.', 503); },
            setContent: async () => { throw new GatewayError('gatewayUnconfigured', 'لم تُضبط بوابة الشبكة.', 503); },
            readWifi: async () => { throw new GatewayError('gatewayUnconfigured', 'لم تُضبط بوابة الشبكة.', 503); },
            setWifi: async () => { throw new GatewayError('gatewayUnconfigured', 'لم تُضبط بوابة الشبكة.', 503); },
            contentRevision, contentPlanRevision,
        };
    }

    const options = configuration(config);
    const receivedAt = new WeakMap();
    async function read() {
        const report = observedState(await request(options, '/api/state'), options);
        receivedAt.set(report, performance.now());
        return report;
    }
    async function setPaused(value, paused, preflight, expectedRouter) {
        const mac = normalizeMac(value);
        if (!mac || typeof paused !== 'boolean') throw new GatewayError('invalidPolicy', 'بيانات سياسة الجهاز غير صالحة.', 400);
        const fresh = performance.now() - receivedAt.get(preflight) <= PREFLIGHT_MAX_AGE_MS;
        const before = fresh ? preflight : await read();
        if (!before.ready) throw new GatewayError('gatewayNotReady', 'حالة البوابة مجهولة حاليًا.', 503);
        if (expectedRouter && routerIdentity(before) !== expectedRouter) {
            throw new GatewayError('gatewayRouterChanged', 'تغيّرت هوية الراوتر. راجع الربط قبل تغيير سياسة الجهاز.', 409);
        }
        const prior = before.devices.find(device => device.mac === mac);
        if (!prior?.canControl) throw new GatewayError('gatewayDeviceProtected', 'الجهاز مجهول أو محمي أو غير مدعوم للتحكم.', 409);
        if (prior.currentPaused === paused && prior.explicitPaused === paused) {
            return { ...before, device: prior, changed: false };
        }

        const acknowledged = observedState(await request(options, `/api/devices/${mac}`, { paused }), options);
        if (!acknowledged.ready || (expectedRouter && routerIdentity(acknowledged) !== expectedRouter)
            || !acknowledged.devices.some(device => device.mac === mac && device.known)) {
            throw new GatewayError('gatewayUnconfirmed', 'تعذر تأكيد حالة الجهاز من البوابة.');
        }
        const after = await read();
        const device = after.devices.find(item => item.mac === mac);
        if (!after.ready || (expectedRouter && routerIdentity(after) !== expectedRouter)
            || !device?.known || device.currentPaused !== paused || device.explicitPaused !== paused) {
            throw new GatewayError('gatewayUnconfirmed', 'تعذر تأكيد حالة الجهاز من البوابة.');
        }
        const confirmed = { ...after, device, changed: true };
        receivedAt.set(confirmed, receivedAt.get(after));
        return confirmed;
    }

    async function setContent(plan, preflight) {
        if (options.local) {
            throw new GatewayError('contentUnsupported', 'فلترة المحتوى غير متاحة عبر موصل الراوتر الحالي.', 409);
        }
        const body = normalizeContent(plan);
        if (Buffer.byteLength(JSON.stringify(body)) > CONTENT_REQUEST_BYTES) {
            throw new GatewayError('invalidContentPolicy', 'قائمة قواعد المحتوى كبيرة جدًا.', 400);
        }
        if ([...body.policies, ...(body.expirations || [])].some(row => options.protectedMacs.has(row.mac))) {
            throw new GatewayError('gatewayDeviceProtected', 'أحد الأجهزة محمي من تغيير سياسة المحتوى.', 409);
        }
        const expected = revisionOf({ policies: body.policies });
        const fresh = performance.now() - receivedAt.get(preflight) <= PREFLIGHT_MAX_AGE_MS;
        const before = fresh ? preflight : await read();
        if (!before.content?.ready) {
            throw new GatewayError('contentUnsupported', 'بوابة OpenWrt لم تؤكد دعم فلترة المحتوى.', 409);
        }
        const extended = !!body.expirations?.length || body.policies.some(row => row.essentialDomains?.length);
        if (extended && !before.content.autonomousExpiry) {
            throw new GatewayError('contentUnsupported', 'حدّث موصل OpenWrt لتطبيق استثناءات المحتوى بأمان.', 409);
        }
        const expectedPlan = before.content.autonomousExpiry ? revisionOf(body) : null;
        const matches = observed => observed.content?.ready && observed.content.revision === expected
            && (!expectedPlan || observed.content.planRevision === expectedPlan);
        if (matches(before)) return { ...before, changed: false };
        const acknowledged = observedState(await request(options, '/api/familynito/content', body), options);
        if (!matches(acknowledged)) {
            throw new GatewayError('gatewayUnconfirmed', 'لم تؤكد البوابة تثبيت قواعد المحتوى المطلوبة.');
        }
        const after = await read();
        if (!matches(after)) {
            throw new GatewayError('gatewayUnconfirmed', 'تعذر التحقق من إصدار قواعد المحتوى على البوابة.');
        }
        const confirmed = { ...after, changed: true };
        receivedAt.set(confirmed, receivedAt.get(after));
        return confirmed;
    }
    function wifiResult(payload) {
        if (payload?.ok !== true) {
            throw new GatewayError('wifiRejected', typeof payload?.message === 'string' && payload.message
                ? payload.message.slice(0, 200) : 'تعذر تنفيذ إعدادات الواي فاي على الراوتر.', 502);
        }
        const wifi = payload.wifi;
        const modes = Array.isArray(wifi?.securityModes) ? wifi.securityModes.filter((m) => WIFI_MODES.has(m)) : [];
        const networks = Array.isArray(wifi?.networks) ? wifi.networks.slice(0, 8).map((n) => ({
            ssid: typeof n?.ssid === 'string' ? n.ssid.slice(0, 64) : '',
            security: typeof n?.security === 'string' ? n.security.slice(0, 16) : 'other',
            hidden: typeof n?.hidden === 'boolean' ? n.hidden : null,
        })) : [];
        if (!networks.length || !modes.length) throw new GatewayError('wifiFormat', 'صيغة إعدادات الواي فاي غير مدعومة.', 502);
        const guest = wifi.guest?.supported === true ? { supported: true, enabled: wifi.guest.enabled === true,
            ssid: typeof wifi.guest.ssid === 'string' ? wifi.guest.ssid.slice(0, 64) : '' } : { supported: false };
        return { networks, securityModes: modes, strongest: modes.includes(wifi.strongest) ? wifi.strongest : modes.at(-1), guest };
    }
    async function readWifi() {
        if (!options.local) throw new GatewayError('wifiUnsupported', 'إعدادات الواي فاي متاحة مع الراوتر المربوط مباشرة فقط.', 409);
        return wifiResult(await request({ ...options, timeoutMs: Math.max(options.timeoutMs, 15000) }, '/api/wifi'));
    }
    async function setWifi(change) {
        if (!options.local) throw new GatewayError('wifiUnsupported', 'إعدادات الواي فاي متاحة مع الراوتر المربوط مباشرة فقط.', 409);
        return wifiResult(await request({ ...options, timeoutMs: 60000 }, '/api/wifi', change));
    }
    function dnsResult(payload) {
        if (payload?.ok !== true) {
            throw new GatewayError('dnsRejected', typeof payload?.message === 'string' && payload.message
                ? payload.message.slice(0, 200) : 'تعذر تنفيذ إعداد DNS على الراوتر.', 502);
        }
        const dns = payload.dns;
        const ip = (value) => (typeof value === 'string' && isIPv4(value) ? value : '');
        if (!dns || typeof dns.manual !== 'boolean') throw new GatewayError('dnsFormat', 'صيغة إعدادات DHCP غير مدعومة.', 502);
        return { manual: dns.manual, primary: ip(dns.primary), secondary: ip(dns.secondary), routerAddress: ip(dns.routerAddress) };
    }
    async function readDhcpDns() {
        if (!options.local) throw new GatewayError('dnsUnsupported', 'تحويل DNS متاح مع الراوتر المربوط مباشرة فقط.', 409);
        return dnsResult(await request({ ...options, timeoutMs: Math.max(options.timeoutMs, 15000) }, '/api/dhcp-dns'));
    }
    async function setDhcpDns(change) {
        if (!options.local) throw new GatewayError('dnsUnsupported', 'تحويل DNS متاح مع الراوتر المربوط مباشرة فقط.', 409);
        return dnsResult(await request({ ...options, timeoutMs: 45000 }, '/api/dhcp-dns', change));
    }
    return { read, setPaused, setContent, readWifi, setWifi, readDhcpDns, setDhcpDns, contentRevision, contentPlanRevision };
}

module.exports = { createGateway, GatewayError, normalizeMac, contentRevision, contentPlanRevision, routerIdentity };
