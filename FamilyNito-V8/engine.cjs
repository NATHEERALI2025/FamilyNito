"use strict";

const { randomUUID } = require("node:crypto");
const { DEVICE_TYPES, detectedType, modelName } = require("./device-identification.cjs");

const DAY = 86_400_000;
const MINUTE = 60_000;
const INVENTORY_LIMIT = 4096;
const INVENTORY_FRESHNESS = 45_000;
const DEFAULT_ZONE = "Asia/Riyadh";
const PENDING = "بانتظار القرار";
const APPROVED = "مقبول";
const REJECTED = "مرفوض";
const MOVED = "ملغى لتغير الإسناد";
const MODES = ["عادي", "نوم", "مذاكرة", "ترفيه"];
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const DOMAIN_SETTINGS = ["essentialDomains", "educationDomains", "entertainmentDomains"];
const SETTINGS = new Set(["bypass", "essential", "notify", "autoUpdate", "autoUpdateWhen", "autoDnsFilter", "retentionDays", "timezone", ...DOMAIN_SETTINGS]);
const CONTROLS = new Set(["policy.setState", "device.block", "device.unblock", "request.decide"]);
const OWNER_ONLY = new Set(["person.setAdult", "device.assign", "device.wifiAlert", "network.deviceLabel", "network.deviceReview", "network.identifyDevice", "person.remove", "settings.update", "report.clear", "person.quota", "quota.extra"]);
const RULE_TYPES = new Map([["دائم", "دائم"], ["permanent", "دائم"], ["زمني", "زمني"], ["timed", "زمني"], ["مدة يومية", "مدة يومية"]]);
const DOMAIN = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z](?:[a-z\d-]{0,61}[a-z\d])$/i;
const SERVICE_DOMAINS = new Map([
    ["Snapchat", ["snapchat.com", "sc-cdn.net"]],
    ["TikTok", ["tiktok.com"]],
    ["Instagram", ["instagram.com"]],
    ["YouTube", ["youtube.com", "youtu.be", "googlevideo.com", "ytimg.com"]],
    ["Netflix", ["netflix.com"]],
    ["Roblox", ["roblox.com", "rbxcdn.com"]],
    ["Facebook", ["facebook.com"]],
]);
const formatters = new Map();

class EngineError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function bad(message, code = "invalidInput") { throw new EngineError(400, code, message); }
function forbidden(message = "ما عندك صلاحية لهذا الإجراء.") { throw new EngineError(403, "forbidden", message); }
function conflict(message, code = "conflict") { throw new EngineError(409, code, message); }

function numeric(value, min, max, label) {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) bad(label);
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) bad(label);
    return number;
}

function idValue(value) { return numeric(value, 1, Number.MAX_SAFE_INTEGER, "المعرّف غير صالح."); }

function label(value, max, message, optional = false) {
    if (optional && (value == null || value === "")) return "";
    if (typeof value !== "string") bad(message);
    const clean = value.trim();
    if ((!optional && !clean) || clean.length > max || /[\u0000-\u001f\u007f]/u.test(clean)) bad(message);
    return clean;
}

function dnsDomain(value) {
    const domain = label(value, 254, "أدخل اسم نطاق صالحًا.").toLowerCase().replace(/\.$/, "");
    if (domain.length > 253 || !DOMAIN.test(domain)) bad("أدخل اسم نطاق صالحًا دون عنوان URL أو مسار.");
    return domain;
}

function domainList(values) {
    if (!Array.isArray(values) || values.length > 24) bad("أدخل قائمة لا تتجاوز 24 نطاقًا.");
    return [...new Set(values.map(dnsDomain))].sort();
}

function ruleDomains(category) {
    return SERVICE_DOMAINS.get(category) || (DOMAIN.test(category) ? [category.toLowerCase()] : []);
}

function coversDomain(parent, domain) {
    return domain === parent || domain.endsWith(`.${parent}`);
}

function macAddress(value) {
    const clean = typeof value === "string" ? value.trim().toLowerCase().replace(/-/g, ":") : "";
    if (!/^(?:[a-f\d]{2}:){5}[a-f\d]{2}$/.test(clean) || clean === "00:00:00:00:00:00"
        || (Number.parseInt(clean.slice(0, 2), 16) & 1)) bad("عنوان MAC غير صالح.");
    return clean;
}

function fresh() {
    return {
        people: [], devices: [], schedules: [], rules: [], events: [], requests: [], blocks: [],
        modePolicies: [],
        settings: { bypass: true, essential: true, notify: true, timezone: DEFAULT_ZONE, retentionDays: 90,
            essentialDomains: [], educationDomains: [], entertainmentDomains: [] },
        gatewayOnline: false, observations: {}, nextId: 1,
    };
}

function updateInventory(state, rows, now, { router, capturedAt, reset }) {
    if (reset) delete state.routerInventory;
    if (!router || !Number.isSafeInteger(capturedAt) || capturedAt <= 0 || capturedAt > now + 2000
        || now - capturedAt >= INVENTORY_FRESHNESS) return;
    const previous = state.routerInventory?.router === router ? state.routerInventory : null;
    if (previous && previous.capturedAt >= capturedAt) return;
    const recent = new Map(previous?.devices.map(device => [device.mac, device]));
    for (const row of rows.slice(0, INVENTORY_LIMIT)) {
        if (row.presence !== "connected" && row.presence !== "offline") continue;
        let mac;
        try { mac = macAddress(row.mac); } catch { continue; }
        const last = recent.get(mac);
        recent.set(mac, {
            mac, name: (typeof row.name === "string" && row.name.slice(0, 100)) || last?.name || "", presence: row.presence,
            reportedAt: capturedAt, lastSeenAt: row.presence === "connected" ? capturedAt : last?.lastSeenAt ?? null,
            ...detectedType(row),
            ...(() => {
                const model = modelName([...(Array.isArray(row.modelHints) ? row.modelHints : []), row.hostname, row.name]) || last?.model;
                return model ? { model } : {};
            })(),
            ...(last?.browserType ? { browserType: last.browserType } : {}),
            ...(last?.alias ? { alias: last.alias } : {}),
            ...(last?.userType ? { userType: last.userType } : {}),
        });
    }
    const cutoff = now - state.settings.retentionDays * DAY;
    const devices = [...recent.values()]
        .filter(device => device.reportedAt === capturedAt || (device.lastSeenAt !== null && device.lastSeenAt >= cutoff))
        .sort((a, b) => Number(b.reportedAt === capturedAt) - Number(a.reportedAt === capturedAt) || b.lastSeenAt - a.lastSeenAt)
        .slice(0, INVENTORY_LIMIT);
    state.routerInventory = { router, capturedAt, devices };
}

function present(state, key, value) {
    const item = state[key].find(row => row.id === idValue(value));
    if (!item) throw new EngineError(404, "notFound", "العنصر غير موجود.");
    return item;
}

function scopeDevices(state, target) {
    if (target === "all") return state.devices;
    const match = typeof target === "string" && /^([pd])(\d+)$/.exec(target);
    if (!match) bad("حدد فردًا أو جهازًا صالحًا.");
    if (match[1] === "p") {
        const person = present(state, "people", match[2]);
        return state.devices.filter(device => device.p === person.id);
    }
    return [present(state, "devices", match[2])];
}

function assertRole(actor, action) {
    if (actor?.role === "owner") return;
    if (actor?.role === "child" && ["request.create", "person.consent"].includes(action)) return;
    if (actor?.role === "delegate" && action === "person.consent") return;
    if (actor?.role === "delegate" && !OWNER_ONLY.has(action) && (CONTROLS.has(action) || actor.rights === "full" || actor.full === true)) return;
    forbidden();
}

function assertScope(actor, devices, target) {
    if (actor.role !== "delegate") return;
    if (actor.scope === "all" || actor.rights?.all === true) return;
    const allowed = actor.scope?.personId || actor.scopePersonId || actor.personId;
    if (!allowed || target === "all" || (target?.startsWith("p") && target !== `p${allowed}`)
        || devices.some(device => device.p !== allowed)) forbidden();
}

function inScope(target, device) { return target === "all" || target === `d${device.id}` || target === `p${device.p}`; }

function permitsPolicy(person) { return person && (!person.adult || person.consentedAt); }

function confirmedDevice(state, device, now) {
    const observed = state.observations[device.mac];
    return state.gatewayOnline && observed?.connected && observed.canControl
        && typeof observed.paused === "boolean" && now - observed.observedAt < 45_000;
}

function localLegacyBaseline(observed) {
    return !observed.restoreRouter || observed.restoreRouter === observed.router;
}

function activeBetween(windows, currentTime) {
    return windows.some(([from, to]) => currentTime >= from && currentTime < to);
}

function activeModes(state, now) {
    return new Map(state.modePolicies.filter(policy => policy.end == null || policy.end > now)
        .map(policy => [policy.target, policy]));
}

function modeForDevice(modes, device) {
    return (modes.get(`d${device.id}`) ?? modes.get(`p${device.p}`) ?? modes.get("all"))?.mode ?? "عادي";
}

function devicePolicy(state, device, now, currentTime, modes, permitApproval = true) {
    const blocked = device.intent === 2 || state.blocks.some(block => !block.cancelledAt && block.end > now && block.devices.includes(device.id));
    const approved = permitApproval && state.requests.some(request => request.d === device.id && request.requesterId === device.p
        && request.assignmentVersion === device.assignmentVersion && request.status === APPROVED
        && !request.revokedAt && request.activeUntil > now);
    const schedules = state.schedules.filter(schedule => inScope(schedule.t, device));
    const activeSchedules = schedules.filter(schedule => activeBetween(schedule.intervals, currentTime));
    const mode = modeForDevice(modes, device);
    const scheduledBlock = activeSchedules.some(schedule => schedule.kind === "block")
        || (schedules.some(schedule => schedule.kind === "allow") && !activeSchedules.some(schedule => schedule.kind === "allow"));
    const person = state.people.find(item => item.id === device.p);
    const quotaBlock = quotaReached(state, person, now);
    return {
        mode,
        paused: blocked || (!approved && (scheduledBlock || quotaBlock || mode === "نوم")),
        active: device.intent === 0 || approved || blocked || schedules.length > 0 || mode === "نوم" || Boolean(person?.quota),
    };
}

function legacyPauseIntent(state, device, now, currentTime, modes, permitApproval) {
    const observed = state.observations[device.mac];
    if (!confirmedDevice(state, device, now) || !localLegacyBaseline(observed)) return undefined;
    const restore = observed.managed || observed.pendingLegacy ? observed.restorePaused : undefined;
    if (!permitsPolicy(state.people.find(person => person.id === device.p))) return restore;
    const { active, paused } = devicePolicy(state, device, now, currentTime, modes, permitApproval);
    return active ? paused : restore;
}

function clockMinutes(text) {
    if (typeof text !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) bad("أدخل وقتًا صحيحًا بالساعات والدقائق.");
    return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
}

function intervals(day, from, to) {
    const start = clockMinutes(from), end = clockMinutes(to);
    if (start === end) bad("وقت البداية والنهاية لازم يكون مختلفًا.");
    const days = day === "كل يوم" ? DAYS.map((_, index) => index) : [DAYS.indexOf(day)];
    if (days.includes(-1)) bad("حدد يومًا صحيحًا.");
    return days.flatMap(index => start < end
        ? [[index * 1440 + start, index * 1440 + end]]
        : [[index * 1440 + start, (index + 1) * 1440], [((index + 1) % 7) * 1440, ((index + 1) % 7) * 1440 + end]]);
}

const dayFormatters = new Map();
function zoneDay(now, zone) {
    let formatter = dayFormatters.get(zone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
        dayFormatters.set(zone, formatter);
    }
    return formatter.format(now);
}

// الحصة اليومية: دقائق الاستخدام اليوم لكل فرد، تُصفَّر تلقائيًا مع بداية يوم جديد.
function usageToday(state, now) {
    const day = zoneDay(now, state.settings.timezone);
    if (state.usage?.day !== day) state.usage = { day, minutes: {}, extra: {}, lastTick: state.usage?.lastTick ?? null };
    return state.usage;
}

function quotaReached(state, person, now) {
    if (!person?.quota) return false;
    const usage = usageToday(state, now);
    return (usage.minutes[person.id] ?? 0) >= person.quota + (usage.extra[person.id] ?? 0);
}

function zoneTime(now, zone) {
    let formatter = formatters.get(zone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: zone, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23",
        });
        formatters.set(zone, formatter);
    }
    const parts = Object.fromEntries(formatter.formatToParts(now).map(part => [part.type, part.value]));
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday) * 1440
        + Number(parts.hour) * 60 + Number(parts.minute);
}

function validZone(zone) {
    try { return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone; }
    catch { bad("المنطقة الزمنية غير صالحة."); }
}

function stamp(time, zone) {
    return new Date(time).toLocaleString("ar-SA", { timeZone: zone, calendar: "gregory" });
}

function moveDevices(state, devices, person, now) {
    if (devices.some(device => state.observations[device.mac] && !state.observations[device.mac].canControl)) {
        forbidden("جهاز الإدارة محمي من تغيير الإسناد.");
    }
    const ids = new Set(devices.map(device => device.id));
    const targets = new Set(devices.map(device => `d${device.id}`));
    const movedAt = new Date(now).toISOString();
    for (const device of devices) {
        device.p = person.id;
        device.assignmentVersion++;
        device.intent = null;
        device.wifiAlert = false;
    }
    for (const request of state.requests) {
        if (!ids.has(request.d)) continue;
        if (request.status === PENDING) {
            request.status = MOVED;
            request.decidedAt = movedAt;
            request.decidedBy = "النظام";
        } else if (request.status === APPROVED && request.activeUntil > now && !request.revokedAt) {
            request.revokedAt = movedAt;
            request.revokedReason = "assignmentChanged";
        }
    }
    for (const block of state.blocks) block.devices = block.devices.filter(id => !ids.has(id));
    state.blocks = state.blocks.filter(block => block.devices.length > 0);
    removeTargetPolicies(state, targets);
}

function removeTargetPolicies(state, targets) {
    state.schedules = state.schedules.filter(item => !targets.has(item.t));
    state.rules = state.rules.filter(item => !targets.has(item.t));
    state.modePolicies = state.modePolicies.filter(item => !targets.has(item.target));
}

class Engine {
    constructor(db) {
        this.db = db;
        db.exec(`PRAGMA busy_timeout = 5000;
            CREATE TABLE IF NOT EXISTS family_engine (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS network_device_reviews (
                router TEXT NOT NULL, mac TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
                decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')), decided_at TEXT NOT NULL,
                PRIMARY KEY (router, mac))`);
        db.prepare("INSERT OR IGNORE INTO family_engine VALUES (1, ?)").run(JSON.stringify(fresh()));
        this.readRow = db.prepare("SELECT data FROM family_engine WHERE id=1");
        this.writeRow = db.prepare("UPDATE family_engine SET data=? WHERE id=1");
        this.readReviews = db.prepare(`SELECT mac,name,type,decision,decided_at AS decidedAt
            FROM network_device_reviews WHERE router = ?`);
        this.saveReview = db.prepare(`INSERT INTO network_device_reviews VALUES (?,?,?,?,?,?)
            ON CONFLICT(router,mac) DO UPDATE SET name=excluded.name, type=excluded.type,
                decision=excluded.decision, decided_at=excluded.decided_at`);
    }

    read() {
        const state = JSON.parse(this.readRow.get().data);
        if (!Array.isArray(state.modePolicies)) {
            const old = state.modePolicy;
            const targetKnown = old && (old.target === "all" || state.people.some(person => old.target === `p${person.id}`)
                || state.devices.some(device => old.target === `d${device.id}`));
            state.modePolicies = targetKnown && MODES.includes(old.mode) && (old.end == null || Number.isSafeInteger(old.end))
                ? [{ target: old.target, mode: old.mode, end: old.end ?? null, authority: "owner" }] : [];
        }
        delete state.mode;
        delete state.modePolicy;
        return state;
    }

    transaction(change) {
        this.db.exec("BEGIN IMMEDIATE");
        try {
            const state = this.read();
            const result = change(state);
            this.writeRow.run(JSON.stringify(state));
            this.db.exec("COMMIT");
            return result;
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    state(now = Date.now()) {
        const state = this.read();
        delete state.nextId;
        const modes = activeModes(state, now);
        state.modePolicies = [...modes.values()].map(({ mode, target, end }) => ({ mode, target, end }));
        state.modePolicy = state.modePolicies.find(policy => policy.target === "all") ?? null;
        state.mode = state.modePolicy?.mode ?? "عادي";
        state.blocks = state.blocks.filter(block => !block.cancelledAt && block.end > now);
        state.events = state.events.filter(event => event.createdAtMs >= now - state.settings.retentionDays * DAY);
        for (const key of DOMAIN_SETTINGS) state.settings[key] ??= [];
        state.rules = state.rules.map(rule => ({
            ...rule,
            day: rule.day ?? "كل يوم",
            support: ["دائم", "زمني"].includes(RULE_TYPES.get(rule.kind)) && ruleDomains(rule.c).length
                ? "domains" : "unsupported",
        }));
        state.discovered = state.gatewayOnline
            ? Object.values(state.observations)
                .filter(device => device.connected && now - device.observedAt < 45_000)
                .map(({ mac, name, canControl, type, typeSource, controlNote }) => ({ mac, name, canControl,
                    ...(type ? { type, typeSource } : {}), ...(controlNote ? { controlNote } : {}) })) : [];
        const inventory = state.routerInventory;
        if (inventory) {
            const current = state.gatewayOnline && now - inventory.capturedAt < INVENTORY_FRESHNESS;
            const cutoff = now - state.settings.retentionDays * DAY;
            const reviews = new Map(this.readReviews.all(inventory.router).map(({ mac, ...review }) => [mac, review]));
            const devices = inventory.devices
                .filter(device => (current && device.reportedAt === inventory.capturedAt) || (device.lastSeenAt !== null && device.lastSeenAt >= cutoff))
                .map(({ mac, name, presence, reportedAt, lastSeenAt, type, typeSource, alias, userType, browserType, model }) => ({
                    mac, name, lastSeenAt: lastSeenAt >= cutoff ? lastSeenAt : null, ...(model ? { model } : {}),
                    presence: current && reportedAt === inventory.capturedAt ? presence : "unknown",
                    ...(type && (typeSource === "router" || typeSource === "model") ? { type, typeSource }
                        : browserType ? { type: browserType, typeSource: "browser" } : type ? { type, typeSource } : {}),
                    ...(alias ? { alias } : {}),
                    ...(userType ? { userType } : {}),
                    ...(reviews.has(mac) ? { review: reviews.get(mac) } : {}),
                }));
            const listed = new Set(devices.map(({ mac }) => mac));
            const reviewedUnseen = [...reviews].filter(([mac]) => !listed.has(mac)).map(([mac, review]) => ({ mac, review }));
            state.deviceInventory = { router: inventory.router, current, capturedAt: inventory.capturedAt, devices,
                ...(reviewedUnseen.length ? { reviewedUnseen } : {}) };
        }
        delete state.routerInventory;
        state.devices = state.devices.map(device => {
            const observed = state.observations[device.mac];
            const known = state.gatewayOnline && observed?.connected && now - observed.observedAt < 45_000;
            const verified = Boolean(confirmedDevice(state, device, now) && device.p);
            const actual = known && typeof observed.paused === "boolean" ? (observed.paused ? 2 : 0) : null;
            return {
                ...device, state: actual, verified, protected: Boolean(observed && !observed.canControl),
                mode: modeForDevice(modes, device),
                connection: known ? "connected" : observed && !observed.connected ? "offline" : "unknown",
            };
        });
        delete state.observations;
        const usage = state.usage?.day === zoneDay(now, state.settings.timezone) ? state.usage : { minutes: {}, extra: {} };
        state.usage = Object.fromEntries(state.people.map(person => [person.id, {
            minutes: Math.floor(usage.minutes[person.id] ?? 0), quota: person.quota ?? 0, extra: usage.extra[person.id] ?? 0,
        }]));
        return state;
    }

    observe(rows, now = Date.now(), inventory = {}) {
        if (rows !== null && !Array.isArray(rows)) throw new TypeError("Expected confirmed gateway observations");
        return this.transaction(state => {
            state.gatewayOnline = rows !== null;
            if (rows === null) return;
            updateInventory(state, rows, now, inventory);
            const usage = usageToday(state, now);
            const elapsed = usage.lastTick == null ? 0 : Math.min(Math.max(now - usage.lastTick, 0), 2 * MINUTE) / MINUTE;
            usage.lastTick = now;
            if (elapsed > 0) {
                const online = new Set(rows.filter(row => row.presence ? row.presence === "connected" : row.connected !== false)
                    .map(row => { try { return macAddress(row.mac); } catch { return null; } }));
                const people = new Set(state.devices.filter(device => device.p && online.has(device.mac)).map(device => device.p));
                for (const id of people) usage.minutes[id] = Math.round(((usage.minutes[id] ?? 0) + elapsed) * 100) / 100;
            }
            const registered = new Set(state.devices.map(device => device.mac));
            const updated = {};
            for (const [mac, previous] of Object.entries(state.observations)) {
                if (registered.has(mac)) updated[mac] = { ...previous, connected: false };
            }
            for (const row of rows.slice(0, 4096)) {
                let mac;
                try { mac = macAddress(row.mac); } catch { continue; }
                const previous = state.observations[mac];
                const observed = {
                    mac, name: typeof row.name === "string" ? row.name.slice(0, 100) : "",
                    ...detectedType(row),
                    canControl: row.canControl === true, connected: row.connected !== false,
                    ...(typeof row.controlNote === "string" && row.controlNote ? { controlNote: row.controlNote.slice(0, 200) } : {}),
                    paused: typeof row.paused === "boolean" ? row.paused : null, observedAt: now,
                    explicitPaused: typeof row.explicitPaused === "boolean" ? row.explicitPaused : null,
                    managed: previous?.managed === true,
                    restorePaused: previous?.restorePaused ?? false,
                    router: row.router ?? null,
                    restoreRouter: previous?.restoreRouter ?? null,
                    pendingLegacy: previous?.pendingLegacy ?? null,
                    contentVerified: row.connected === false
                        ? (previous?.contentVerified ?? previous?.canControl === true)
                        : row.canControl === true && typeof row.paused === "boolean",
                };
                const pending = observed.pendingLegacy;
                if (pending && localLegacyBaseline(observed) && observed.connected && observed.canControl
                    && observed.paused === pending.paused && row.explicitPaused === pending.paused) {
                    this.confirmLegacyWrite(state, observed, pending.paused, now);
                }
                updated[mac] = observed;
            }
            state.observations = updated;
        });
    }

    desired(now = Date.now(), permitApproval = true) {
        const state = this.read();
        const currentTime = zoneTime(now, state.settings.timezone);
        const modes = activeModes(state, now);
        const result = [];
        for (const device of state.devices) {
            const paused = legacyPauseIntent(state, device, now, currentTime, modes, permitApproval);
            if (paused !== undefined) result.push({ deviceId: device.id, mac: device.mac, assignmentVersion: device.assignmentVersion, paused });
        }
        return result;
    }

    legacyRestorePlan(now = Date.now()) {
        const state = this.read();
        return state.devices.filter(device => {
            const observed = state.observations[device.mac];
            return confirmedDevice(state, device, now) && localLegacyBaseline(observed) && (observed.managed || observed.pendingLegacy);
        })
            .map(({ mac }) => ({ mac, paused: state.observations[mac].restorePaused }));
    }

    wifiWatchTargets(now = Date.now()) {
        const state = this.read();
        if (!state.gatewayOnline) return [];
        const currentTime = zoneTime(now, state.settings.timezone);
        const modes = activeModes(state, now);
        return state.devices.filter(device => {
            if (!device.wifiAlert || state.people.find(person => person.id === device.p)?.adult !== false) return false;
            const observed = state.observations[device.mac];
            if (!(observed?.connected ? observed.canControl : observed?.contentVerified)) return false;
            const policy = devicePolicy(state, device, now, currentTime, modes);
            const domains = policy.mode === "مذاكرة" ? state.settings.educationDomains
                : policy.mode === "ترفيه" ? state.settings.entertainmentDomains : [];
            return policy.paused || Boolean(domains?.length);
        }).map(({ id, mac, assignmentVersion }) => ({ id, mac, assignmentVersion }));
    }

    contentPlan(now = Date.now(), { state = this.read(), observedAt = now, permitApproval = true, deviceId, requireVerified = true } = {}) {
        if (requireVerified && !state.gatewayOnline) return [];
        const currentTime = zoneTime(now, state.settings.timezone);
        const modes = activeModes(state, now);
        const essential = state.settings.essentialDomains ?? [];
        const policies = [];
        for (const device of state.devices.filter(row => deviceId === undefined || row.id === deviceId)) {
            const observed = state.observations[device.mac];
            const verified = !requireVerified || confirmedDevice(state, device, observedAt) || (!observed?.connected && observed?.contentVerified);
            if (!verified || !permitsPolicy(state.people.find(person => person.id === device.p))) continue;

            const { mode, paused } = devicePolicy(state, device, now, currentTime, modes, permitApproval);
            const modeDomains = (mode === "مذاكرة" ? state.settings.educationDomains
                : mode === "ترفيه" ? state.settings.entertainmentDomains : []) ?? [];
            const blocked = state.rules.filter(rule => {
                if (!inScope(rule.t, device)) return false;
                if (rule.kind === "دائم" || rule.kind === "permanent") return true;
                if (rule.kind !== "زمني" && rule.kind !== "timed") return false;
                const windows = rule.intervals ?? intervals(rule.day ?? "كل يوم", rule.from, rule.to);
                return activeBetween(windows, currentTime);
            }).flatMap(rule => ruleDomains(rule.c));
            const blockDomains = paused ? [] : [...new Set(blocked)]
                .filter(domain => !essential.some(allowed => coversDomain(allowed, domain))).sort();
            const essentialDomains = essential.filter(domain => blockDomains.some(block => coversDomain(block, domain)));
            const allowlistOnly = paused ? essential.length > 0 : modeDomains.length > 0;
            if (!paused && !allowlistOnly && blockDomains.length === 0) continue;

            const allowDomains = new Set(essential);
            if (!paused) {
                for (const domain of modeDomains) {
                    if (!blockDomains.some(block => coversDomain(block, domain))) allowDomains.add(domain);
                }
            }
            policies.push({
                deviceId: device.id, assignmentVersion: device.assignmentVersion, mac: device.mac,
                blockAll: paused, allowlistOnly, allowDomains: [...allowDomains].sort(), blockDomains,
                restrictDns: state.settings.bypass !== false, ...(essentialDomains.length && { essentialDomains }),
            });
        }
        return policies;
    }

    contentPlanWithExpiry(now = Date.now(), autonomousExpiry = false) {
        const state = this.read();
        const policies = this.contentPlan(now, { state, permitApproval: autonomousExpiry });
        if (!autonomousExpiry || !state.gatewayOnline) return { policies };
        const approvals = new Map();
        const devices = new Map(state.devices.map(device => [device.id, device]));
        const active = new Map(policies.map(policy => [policy.deviceId, policy]));
        for (const request of state.requests) {
            const device = devices.get(request.d);
            if (request.status !== APPROVED || request.revokedAt || request.activeUntil <= now
                || !device || request.requesterId !== device.p || request.assignmentVersion !== device.assignmentVersion
                || active.get(device.id)?.blockAll) continue;
            if ((approvals.get(device.id)?.activeUntil ?? 0) < request.activeUntil) approvals.set(device.id, request);
        }
        const expirations = [];
        for (const [deviceId, request] of approvals) {
            const expiresAt = request.activeUntil;
            const [fallback] = this.contentPlan(expiresAt, { state, observedAt: now, permitApproval: false, deviceId });
            if (fallback) {
                expirations.push({ mac: fallback.mac, expiresAt, startsAt: expiresAt - request.min * MINUTE, fallback });
            }
        }
        return expirations.length ? { policies, expirations } : { policies };
    }

    beginLegacyWrite(intent, permitApproval, now = Date.now()) {
        return this.transaction(state => {
            const device = state.devices.find(item => item.mac === intent.mac);
            if (!device || (intent.assignmentVersion !== undefined && intent.assignmentVersion !== device.assignmentVersion)
                || !confirmedDevice(state, device, now)) return false;
            const observed = state.observations[intent.mac];
            if (!localLegacyBaseline(observed)) return false;
            if (observed.pendingLegacy && observed.pendingLegacy.paused !== intent.paused && observed.explicitPaused !== observed.paused) return false;
            if (intent.assignmentVersion !== undefined) {
                const expected = legacyPauseIntent(state, device, now, zoneTime(now, state.settings.timezone), activeModes(state, now), permitApproval);
                if (expected !== intent.paused) return false;
            }
            if (!observed.managed && !observed.pendingLegacy) observed.restorePaused = observed.paused === true;
            observed.restoreRouter ??= observed.router;
            observed.pendingLegacy = { paused: intent.paused, assignmentVersion: device.assignmentVersion };
            return true;
        });
    }

    confirmLegacyWrite(state, observed, paused, now) {
        if (!observed.managed && !observed.pendingLegacy) observed.restorePaused = observed.paused === true;
        observed.managed = observed.restorePaused !== paused;
        observed.paused = paused;
        observed.observedAt = now;
        observed.pendingLegacy = null;
        observed.restoreRouter = observed.managed ? (observed.restoreRouter ?? observed.router ?? null) : null;
        this.audit(state, paused ? "أكدت البوابة إيقاف جهاز" : "أكدت البوابة إعادة اتصال جهاز", now);
    }

    recordApplied(mac, paused, now = Date.now()) {
        return this.transaction(state => {
            const observed = state.observations[mac];
            if (observed?.canControl && localLegacyBaseline(observed)) this.confirmLegacyWrite(state, observed, paused, now);
        });
    }

    audit(state, message, now) {
        state.events.unshift({ id: state.nextId++, s: message, t: stamp(now, state.settings.timezone), createdAtMs: now });
        state.events = state.events.filter(event => event.createdAtMs >= now - state.settings.retentionDays * DAY).slice(0, 4096);
    }

    act(action, fields, actor, now = Date.now()) {
        assertRole(actor, action);
        if (fields == null || typeof fields !== "object" || Array.isArray(fields)) bad("بيانات الإجراء غير صالحة.");
        return this.transaction(state => {
            const result = this.mutate(state, action, fields, actor, now);
            if (result?.audit) this.audit(state, result.audit, now);
            if (!result) return {};
            const { audit, ...response } = result;
            return response;
        });
    }

    mutate(state, action, data, actor, now) {
        const add = (collection, fields) => {
            const row = { id: state.nextId++, ...fields };
            state[collection].push(row);
            return row;
        };
        const scoped = (target, policy = false) => {
            const devices = scopeDevices(state, target);
            assertScope(actor, devices, target);
            if (!policy) return devices;
            if (target === "all") return devices.filter(device => permitsPolicy(state.people.find(person => person.id === device.p)));
            const person = target.startsWith("p") ? present(state, "people", target.slice(1)) : present(state, "people", devices[0].p);
            if (!permitsPolicy(person)) conflict("يلزم قبول البالغ قبل ضبط سياسة شخصية له.", "consentRequired");
            return devices;
        };
        const iso = new Date(now).toISOString();

        switch (action) {
            case "person.add": {
                const n = label(data.n, 80, "أدخل اسمًا مناسبًا للفرد.");
                const sex = ["ذكر", "أنثى", "مشترك"].includes(data.sex) ? data.sex : "مشترك";
                const row = add("people", { n, sex, adult: data.adult === true, consentedAt: null });
                return { id: row.id, audit: "إضافة فرد" };
            }
            case "person.consent": {
                const person = present(state, "people", data.id);
                if (!person.adult || actor.personId !== person.id) forbidden();
                person.consentedAt = iso;
                return { audit: "توثيق موافقة بالغ" };
            }
            case "person.setAdult": {
                const person = present(state, "people", data.id);
                if (typeof data.adult !== "boolean") bad("حدد هل الفرد بالغ أم ابن.");
                person.adult = data.adult;
                if (!data.adult) person.consentedAt = null;
                return { audit: data.adult ? "تحويل فرد إلى بالغ" : "تحويل فرد إلى ابن" };
            }
            case "person.rename": {
                const person = present(state, "people", data.id);
                assertScope(actor, [{p: person.id}], `p${person.id}`);
                person.n = label(data.n, 80, "أدخل اسمًا مناسبًا للفرد.");
                return { audit: "تعديل اسم فرد" };
            }
            case "person.quota": {
                const person = present(state, "people", data.id);
                person.quota = data.minutes == null || data.minutes === "" || Number(data.minutes) === 0
                    ? 0 : numeric(data.minutes, 15, 1440, "الحصة اليومية من 15 دقيقة إلى 24 ساعة.");
                return { audit: person.quota ? "ضبط حصة يومية" : "إلغاء الحصة اليومية" };
            }
            case "quota.extra": {
                const person = present(state, "people", data.id);
                if (!person.quota) conflict("لا توجد حصة يومية لهذا الفرد.");
                const usage = usageToday(state, now);
                const minutes = numeric(data.minutes ?? 30, 5, 240, "الوقت الإضافي غير صالح.");
                usage.extra[person.id] = Math.min((usage.extra[person.id] ?? 0) + minutes, 720);
                return { actionable: true, audit: "إضافة وقت للحصة اليومية" };
            }
            case "person.remove": {
                const person = present(state, "people", data.id);
                const devices = state.devices.filter(device => device.p === person.id);
                if (devices.length) {
                    if (data.reassignTo == null || data.reassignTo === "") {
                        conflict("اختر فردًا آخر لنقل الأجهزة قبل الحذف.", "reassignmentRequired");
                    }
                    const destination = present(state, "people", data.reassignTo);
                    if (destination.id === person.id) bad("اختر فردًا مختلفًا لنقل الأجهزة.");
                    moveDevices(state, devices, destination, now);
                }
                removeTargetPolicies(state, new Set([`p${person.id}`]));
                state.people = state.people.filter(item => item.id !== person.id);
                return { id: person.id, reassignedDeviceIds: devices.map(device => device.id),
                    audit: devices.length ? "حذف فرد ونقل أجهزته وإلغاء الاستثناءات السابقة" : "حذف فرد" };
            }
            case "device.add": {
                const mac = macAddress(data.mac);
                if (state.devices.some(device => device.mac === mac)) conflict("هذا الجهاز مسجل بالفعل.");
                const person = present(state, "people", data.p);
                assertScope(actor, [{ p: person.id }]);
                const n = label(data.n, 100, "أدخل اسم الجهاز.");
                const type = DEVICE_TYPES.includes(data.type) ? data.type : "أخرى";
                const row = add("devices", { n, type, mac, p: person.id, assignmentVersion: 1, intent: null });
                return { id: row.id, audit: "إضافة جهاز" };
            }
            case "device.rename": {
                const device = present(state, "devices", data.id);
                assertScope(actor, [device]);
                device.n = label(data.n, 100, "أدخل اسم الجهاز.");
                return { audit: "تعديل اسم جهاز" };
            }
            case "network.deviceLabel": {
                const mac = macAddress(data.mac);
                const device = state.routerInventory?.devices.find((entry) => entry.mac === mac);
                if (!device) throw new EngineError(404, "notFound", "الجهاز غير موجود في قائمة الراوتر الحالية.");
                const alias = label(data.alias, 80, "أدخل اسمًا صالحًا للجهاز.", true);
                if (data.type !== "" && !DEVICE_TYPES.includes(data.type)) bad("اختر نوعًا صالحًا للجهاز.");
                if (alias) device.alias = alias;
                else delete device.alias;
                if (data.type) device.userType = data.type;
                else delete device.userType;
                return { audit: "تعديل وصف جهاز في قائمة الراوتر" };
            }
            case "network.deviceReview": {
                const mac = macAddress(data.mac);
                const inventory = state.routerInventory;
                const device = inventory?.devices.find((entry) => entry.mac === mac);
                if (!state.gatewayOnline || !inventory || inventory.router !== data.binding
                    || now - inventory.capturedAt >= INVENTORY_FRESHNESS
                    || (data.preconnect !== true && (device?.presence !== "connected" || device.reportedAt !== inventory.capturedAt))) {
                    conflict("حدّث قراءة الراوتر واختر جهازًا متصلًا في الشبكة الحالية.", "staleInventory");
                }
                const name = label(data.name, 80, "أدخل اسمًا صالحًا للجهاز.");
                if (!DEVICE_TYPES.includes(data.type)) bad("اختر نوعًا صالحًا للجهاز.");
                if (data.decision !== "approved" && data.decision !== "rejected") bad("اختر قرارًا صالحًا للمراجعة.");
                this.saveReview.run(inventory.router, mac, name, data.type, data.decision, iso);
                return { audit: data.decision === "approved" ? "تسجيل اعتماد جهاز من المالك" : "تسجيل رفض جهاز من المالك" };
            }
            case "network.identifyDevice": {
                const mac = macAddress(data.mac);
                const inventory = state.routerInventory;
                const device = inventory?.devices.find((entry) => entry.mac === mac);
                if (!state.gatewayOnline || !device || inventory.router !== data.binding
                    || inventory.capturedAt !== device.reportedAt || now - inventory.capturedAt >= 25_000
                    || device.presence !== "connected" || !DEVICE_TYPES.includes(data.type)) {
                    conflict("تعذر مطابقة الجهاز مع آخر قراءة من الراوتر.");
                }
                device.browserType = data.type;
                return { identifiedType: data.type };
            }
            case "device.wifiAlert": {
                const device = present(state, "devices", data.id);
                const person = present(state, "people", device.p);
                if (typeof data.enabled !== "boolean") bad("حدّد حالة تنبيه الغياب من الواي فاي.");
                const observed = state.observations[device.mac];
                if (data.enabled && (person.adult || (observed?.connected && !observed.canControl))) forbidden("تنبيه الواي فاي متاح لأجهزة الأبناء المسندة فقط.");
                device.wifiAlert = data.enabled;
                return { audit: data.enabled ? "تفعيل تنبيه الغياب من الواي فاي" : "إيقاف تنبيه الغياب من الواي فاي" };
            }
            case "device.assign": {
                const device = present(state, "devices", data.id);
                const person = present(state, "people", data.p);
                if (device.p === person.id) return {};
                moveDevices(state, [device], person, now);
                return { assignmentVersion: device.assignmentVersion, audit: "تغيير إسناد جهاز وإلغاء الاستثناءات السابقة" };
            }
            case "policy.setState": {
                const intent = numeric(data.state, 0, 3, "اختر سياسة صحيحة.");
                const permitted = scoped(data.target, true);
                if (!permitted.length) {
                    const all = scopeDevices(state, data.target);
                    if (!all.length) conflict("لا توجد أجهزة مسجلة في هذا الاختيار.", "noControllableDevice");
                    const adults = [...new Set(all.map(device => state.people.find(person => person.id === device.p)?.n).filter(Boolean))];
                    conflict(`أجهزة هذا الاختيار تخص ${adults.length === 1 ? `«${adults[0]}» وهو مسجل كبالغ` : "أفرادًا بالغين"} ولم تُسجَّل موافقته بعد، فلا تُطبَّق عليها القيود. حوّله إلى ابن أو اطلب موافقته من جهازه.`, "consentRequired");
                }
                // القرار يُحفظ لكل الأجهزة المسموح بها؛ ما كان متصلًا يُنفَّذ الآن، وما كان غائبًا يُنفَّذ تلقائيًا عند اتصاله.
                const protectedMacs = permitted.filter(device => state.observations[device.mac]?.connected && !state.observations[device.mac].canControl);
                const devices = permitted.filter(device => confirmedDevice(state, device, now));
                for (const device of permitted) device.intent = intent;
                const count = devices.length;
                const waiting = permitted.length - count;
                if (!count && protectedMacs.length === permitted.length) {
                    conflict("الراوتر لا يسمح بالتحكم في هذه الأجهزة حاليًا (راجع بطاقة الجهاز في «الأجهزة المتصلة» لمعرفة السبب).", "noControllableDevice");
                }
                const actionable = intent === 0 || intent === 2;
                return { queued: actionable ? count : 0, waiting: actionable ? waiting : 0, offline: !state.gatewayOnline, actionable, audit: actionable
                    ? "تسجيل سياسة جهاز بانتظار تأكيد البوابة" : "حفظ اختيار سياسة يحتاج قاعدة تنفيذ مستقلة" };
            }
            case "schedule.save": {
                const devices = scoped(data.target, true);
                const kind = ["block", "حجب", "حظر"].includes(data.kind) ? "block" : "allow";
                const windows = intervals(data.day, data.from, data.to);
                for (const old of state.schedules) {
                    const shared = old.t === data.target || old.t === "all" || data.target === "all"
                        || devices.some(device => inScope(old.t, device));
                    if (shared && old.kind !== kind && old.intervals.some(([from, to]) => windows.some(([a, b]) => a < to && from < b))) {
                        conflict("توجد فترتا سماح وحجب متداخلتان لنفس الأجهزة.", "scheduleConflict");
                    }
                }
                const row = add("schedules", { t: data.target, day: data.day, from: data.from, to: data.to, kind, intervals: windows });
                return { id: row.id, audit: "حفظ جدول للشبكة" };
            }
            case "schedule.remove": {
                const row = present(state, "schedules", data.id);
                scoped(row.t);
                state.schedules = state.schedules.filter(item => item.id !== row.id);
                return { audit: "إزالة جدول" };
            }
            case "rule.save": {
                scoped(data.target, true);
                let category = label(data.category, 254, "أدخل اسم خدمة أو نطاق صالح.");
                if (category.includes(".")) category = dnsDomain(category);
                else if (!/^[\p{L}\p{N} _-]+$/u.test(category)) bad("أدخل اسم خدمة أو نطاق صالح.");
                const kind = RULE_TYPES.get(data.mode);
                if (!kind) bad("حدد نوع القاعدة.");
                const day = data.day ?? "كل يوم";
                if (day !== "كل يوم" && !DAYS.includes(day)) bad("حدد يومًا صحيحًا.");
                const windows = kind === "زمني" ? intervals(day, data.from, data.to) : null;
                const dailyMinutes = kind === "مدة يومية" ? numeric(data.min ?? 60, 1, 1440, "مدة يومية غير صالحة.") : 60;
                state.rules = state.rules.filter(row => !(row.t === data.target && row.c === category));
                const support = kind !== "مدة يومية" && ruleDomains(category).length ? "domains" : "unsupported";
                const row = add("rules", { t: data.target, c: category, kind, day, from: windows ? data.from : "",
                    to: windows ? data.to : "", intervals: windows, support, min: dailyMinutes });
                return { id: row.id, support, applied: false, audit: "حفظ قاعدة محتوى" };
            }
            case "rule.remove": {
                const row = present(state, "rules", data.id);
                scoped(row.t);
                state.rules = state.rules.filter(item => item.id !== row.id);
                return { audit: "إزالة قاعدة محتوى" };
            }
            case "mode.set": {
                if (!MODES.includes(data.mode)) bad("اختر أحد الأوضاع الأربعة.");
                const target = data.target ?? "all";
                if (target !== "all" && (typeof target !== "string" || !/^[pd][1-9]\d*$/.test(target))) bad("حدد نطاق وضع صالحًا.");
                scoped(target, true);
                const minutes = data.duration == null || data.duration === "" ? null : numeric(data.duration, 1, 1440, "المدة غير صالحة.");
                const modes = activeModes(state, now);
                if (actor.role === "delegate" && modes.get(target)?.authority === "owner") {
                    forbidden("تغيير وضع اختاره المالك لهذا النطاق متاح للمالك فقط.");
                }
                modes.set(target, { mode: data.mode, target, end: minutes ? now + minutes * MINUTE : null, authority: actor.role });
                state.modePolicies = [...modes.values()];
                const modeDomains = data.mode === "مذاكرة" ? state.settings.educationDomains : state.settings.entertainmentDomains;
                return { actionable: ["عادي", "نوم"].includes(data.mode),
                    contentConfigured: ["مذاكرة", "ترفيه"].includes(data.mode) && Boolean(modeDomains?.length), audit: "اختيار وضع للأسرة" };
            }
            case "device.block": {
                const devices = scoped(data.target, true).filter(device => confirmedDevice(state, device, now));
                const minutes = numeric(data.minutes, 1, 525600, "مدة القطع غير صالحة.");
                if (!devices.length) conflict("لا أجهزة مستهدفة متاحة للتحكم.");
                const ids = devices.map(device => device.id);
                if (state.blocks.some(block => !block.cancelledAt && block.end > now && block.devices.some(id => ids.includes(id)))) conflict("يوجد قطع مؤقت متداخل.");
                const row = add("blocks", { t: data.target, end: now + minutes * MINUTE, devices: ids, cancelledAt: null });
                return { id: row.id, audit: "حفظ قطع مؤقت للشبكة" };
            }
            case "device.unblock": {
                const row = present(state, "blocks", data.id);
                assertScope(actor, state.devices.filter(device => row.devices.includes(device.id)));
                row.cancelledAt = iso;
                return { audit: "إلغاء القطع المؤقت" };
            }
            case "request.create": {
                const device = present(state, "devices", data.deviceId);
                if (actor.role !== "child" || actor.deviceId !== device.id || actor.personId !== device.p
                    || actor.assignmentVersion !== device.assignmentVersion) forbidden("عُد إلى بوابة جهازك الموثق لإرسال الطلب.");
                if (!confirmedDevice(state, device, now)) conflict("هوية الجهاز غير مؤكدة لدى بوابة الشبكة.", "deviceUnverified");
                const person = present(state, "people", device.p);
                if (!permitsPolicy(person)) forbidden("يلزم قبول البالغ قبل ضبط سياسة شخصية له.");
                const minutes = numeric(data.minutes, 1, 120, "حدد مدة من دقيقة إلى ساعتين.");
                const reason = label(data.reason, 240, "سبب الطلب غير صالح.", true);
                const clientId = data.clientId ? label(data.clientId, 100, "معرّف الطلب غير صالح.") : randomUUID();
                const previous = state.requests.find(item => item.d === device.id && item.requesterId === person.id
                    && item.assignmentVersion === device.assignmentVersion && item.clientId === clientId);
                if (previous) return { id: previous.id, duplicate: true };
                if (state.requests.some(item => item.d === device.id && item.assignmentVersion === device.assignmentVersion && item.status === PENDING)) {
                    conflict("فيه طلب سابق ينتظر القرار لهذا الجهاز.", "duplicateRequest");
                }
                const row = add("requests", {
                    d: device.id, requesterId: person.id, requesterName: person.n, deviceName: device.n, deviceType: device.type,
                    assignmentVersion: device.assignmentVersion, min: minutes, status: PENDING, at: stamp(now, state.settings.timezone),
                    createdAt: iso, reason, clientId, decidedAt: null, decidedBy: null, decidedById: null,
                    activeUntil: null, revokedAt: null, revokedReason: null,
                });
                return { id: row.id, audit: "استلام طلب سماح" };
            }
            case "request.decide": {
                const request = present(state, "requests", data.id);
                if (typeof data.approve !== "boolean") bad("حدد قبول الطلب أو رفضه.");
                if (request.status !== PENDING) conflict("هذا الطلب انتهى أو سبق اتخاذ القرار فيه.", "staleRequest");
                const device = present(state, "devices", request.d);
                assertScope(actor, [device]);
                if (device.p !== request.requesterId || device.assignmentVersion !== request.assignmentVersion) {
                    request.status = MOVED;
                    request.decidedAt = iso;
                    request.decidedBy = "النظام";
                    return { id: request.id, stale: true, audit: "إلغاء طلب لعدم تطابق الإسناد" };
                }
                if (data.approve && data.preventTimedApproval) {
                    conflict("يحتاج السماح المؤقت موصلًا متصلًا ينهي السماح على الراوتر. بقي الطلب بانتظار القرار.", "approvalExpiryUnsupported");
                }
                request.status = data.approve ? APPROVED : REJECTED;
                request.decidedAt = iso;
                request.decidedBy = actor.role === "owner" ? "المالك" : "مفوّض";
                request.decidedById = actor.id ?? null;
                request.activeUntil = data.approve ? now + request.min * MINUTE : null;
                return { id: request.id, queued: data.approve, audit: "تسجيل قرار طلب سماح" };
            }
            case "settings.update": {
                if (!SETTINGS.has(data.key)) bad("الإعداد غير معروف.");
                if (data.key === "essential" && data.value !== true) forbidden("حماية الخدمات الضرورية ثابتة.");
                if (data.key === "timezone") state.settings.timezone = validZone(label(data.value, 100, "المنطقة الزمنية غير صالحة."));
                else if (data.key === "retentionDays") state.settings.retentionDays = numeric(data.value, 1, 365, "مدة الاحتفاظ غير صالحة.");
                else if (DOMAIN_SETTINGS.includes(data.key)) state.settings[data.key] = domainList(data.value);
                else if (data.key === "autoUpdateWhen") {
                    if (!["anytime", "night"].includes(data.value)) bad("اختر وقت التحديث: فورًا أو ليلًا.");
                    state.settings.autoUpdateWhen = data.value;
                }
                else if (typeof data.value === "boolean") state.settings[data.key] = data.value;
                else bad("قيمة الإعداد غير صالحة.");
                return { audit: "تحديث إعداد حماية" };
            }
            case "report.clear":
                state.events = [];
                return {};
            default:
                throw new EngineError(404, "unknownAction", "الإجراء غير معروف.");
        }
    }
}

module.exports = { Engine, EngineError, DEFAULT_ZONE, activeBetween, intervals, zoneTime };
