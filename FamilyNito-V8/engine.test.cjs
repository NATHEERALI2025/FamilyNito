"use strict";

const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { Engine } = require("./engine.cjs");

const START = Date.parse("2026-12-03T13:00:00.000Z");
const OWNER = { role: "owner", id: 9 };
const MAC = "02:00:00:00:00:11";
const ADMIN_MAC = "02:00:00:00:00:12";

function fixture(db, paused = false) {
    const engine = new Engine(db);
    const first = engine.act("person.add", { n: "الابن", sex: "ذكر" }, OWNER, START).id;
    const second = engine.act("person.add", { n: "الابنة", sex: "أنثى" }, OWNER, START).id;
    const deviceId = engine.act("device.add", { n: "جوال", type: "جوال", p: first, mac: MAC }, OWNER, START).id;
    engine.observe([{ mac: MAC, canControl: true, paused }, { mac: ADMIN_MAC, canControl: false, paused: false }], START);
    const child = { role: "child", deviceId, personId: first, assignmentVersion: 1 };
    return { engine, first, second, deviceId, child };
}

test("last seen follows fresh positive snapshots, survives restart, and ignores older or disconnected reads", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const engine = new Engine(db);
        const router = "link-one";
        const sample = (at, presence, rows = [{ mac: MAC, name: "هاتف", presence, connected: presence === "connected" }]) =>
            engine.observe(rows, at + 5, { router, capturedAt: at });
        const inventory = (at, source = engine) => source.state(at).deviceInventory;
        sample(START, "connected");
        sample(START + 1000, "offline");
        sample(START + 500, "connected");
        assert.deepEqual(inventory(START + 1005, new Engine(db)).devices,
            [{ mac: MAC, name: "هاتف", lastSeenAt: START, presence: "offline", type: "جوال", typeSource: "name" }]);
        sample(START + 2000, "offline", []);
        assert.equal(inventory(START + 2005).devices[0].presence, "unknown");
        sample(START + 3000, "connected");
        assert.equal(inventory(START + 3005).devices[0].lastSeenAt, START + 3000);
        assert.equal(inventory(START + 50_000).current, false);
        engine.observe(null, START + 3500);
        assert.equal(inventory(START + 3501).devices[0].presence, "unknown");
        engine.observe([{ mac: MAC, connected: false, presence: "offline" }], START + 4000,
            { router: "link-two", capturedAt: START + 4000, reset: true });
        assert.equal(inventory(START + 4000).devices[0].lastSeenAt, null);
    } finally { db.close(); }
});

test("device inventory uses explicit router categories and strong names without guessing a generic brand", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const engine = new Engine(db);
        const names = ["iPhone-Khalid", "iPad Pro", "DESKTOP-S3", "BRAVIA TV", "HP-LaserJet", "PS5", "HONOR", "TV Printer"];
        const rows = names.map((name, index) => ({ mac: `02:00:00:00:00:0${index + 1}`, name, presence: "connected", connected: true }));
        rows.push({ mac: "02:00:00:00:00:09", name: "unknown alias", presence: "offline", connected: false, typeHint: "printer" });
        engine.observe(rows, START, { router: "test-link", capturedAt: START });
        const classified = engine.state(START).deviceInventory.devices.map(({ type, typeSource }) => [type, typeSource]);
        assert.deepEqual(classified, [
            ["جوال", "name"], ["آيباد", "name"], ["كمبيوتر", "name"], ["تلفزيون", "name"], ["طابعة", "name"],
            ["بلايستيشن", "name"], [undefined, undefined], [undefined, undefined], ["طابعة", "router"],
        ]);
        assert.equal(engine.state(START).discovered.some(device => device.mac === rows.at(-1).mac), false);
    } finally { db.close(); }
});

test("inventory labels distinguish same-name phones and survive observations without granting control", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const engine = new Engine(db);
        const rows = [MAC, ADMIN_MAC].map((mac) => ({ mac, name: "HONOR", presence: "connected", connected: true, canControl: false }));
        engine.observe(rows, START, { router: "site", capturedAt: START });
        const change = { mac: MAC, alias: "جوالي HONOR", type: "جوال" };
        assert.throws(() => engine.act("network.deviceLabel", change, { role: "delegate", rights: "full" }, START), { status: 403 });
        engine.act("network.deviceLabel", change, OWNER, START);
        engine.observe(rows, START + 1000, { router: "site", capturedAt: START + 1000 });
        const state = engine.state(START + 1200);
        const [mine, other] = state.deviceInventory.devices;
        assert.equal(mine.alias, change.alias);
        assert.equal(mine.userType, "جوال");
        assert.equal(other.alias, undefined);
        assert.equal(other.userType, undefined);
        assert.equal(state.discovered.find((device) => device.mac === MAC).canControl, false);
        assert.deepEqual(engine.desired(START + 1200), []);
    } finally { db.close(); }
});

test("browser type is a display suggestion scoped to the linked router and survives a fresh observation", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const engine = new Engine(db);
        const rows = [{ mac: MAC, name: "HONOR", presence: "connected", connected: true, canControl: false }];
        engine.observe(rows, START, { router: "site", capturedAt: START });
        const change = { mac: MAC, type: "جوال", binding: "site" };
        assert.throws(() => engine.act("network.identifyDevice", { ...change, binding: "other" }, OWNER, START), { status: 409 });
        assert.throws(() => engine.act("network.identifyDevice", change, OWNER, START + 25_000), { status: 409 });
        engine.act("network.identifyDevice", change, OWNER, START + 10);
        engine.observe(rows, START + 1000, { router: "site", capturedAt: START + 1000 });
        const state = engine.state(START + 1200);
        assert.equal(state.deviceInventory.devices[0].type, "جوال");
        assert.equal(state.deviceInventory.devices[0].typeSource, "browser");
        assert.equal(state.discovered[0].canControl, false);
        assert.equal(JSON.stringify(state).includes('inventoryAddress'), false);
    } finally { db.close(); }
});

test("owner reviews require a name, explicit type and current router and never create network permission", () => {
    const directory = mkdtempSync(join(tmpdir(), "familynito-device-review-"));
    const database = join(directory, "test.sqlite");
    let db = new DatabaseSync(database);
    try {
        const engine = new Engine(db);
        const rows = [{ mac: MAC, presence: "connected", canControl: true }];
        engine.observe(rows, START, { router: "site", capturedAt: START });
        const change = { mac: MAC, binding: "site", name: "جهاز الطفل", type: "جوال", decision: "approved" };
        const review = (fields, actor = OWNER, at = START) => engine.act("network.deviceReview", fields, actor, at);
        assert.throws(() => review(change, { role: "delegate", rights: "full" }), { status: 403 });
        assert.throws(() => review({ ...change, name: " " }), { status: 400 });
        assert.throws(() => review({ ...change, type: "" }), { status: 400 });
        assert.throws(() => review({ ...change, binding: "other" }), { status: 409, code: "staleInventory" });
        assert.throws(() => review(change, OWNER, START + 45_000), { status: 409, code: "staleInventory" });
        assert.throws(() => review({ ...change, mac: ADMIN_MAC }), { status: 409 });
        review(change);
        review({ ...change, mac: ADMIN_MAC, name: "جهاز جديد", decision: "rejected", preconnect: true });
        const original = engine.state(START);
        assert.equal(original.deviceInventory.devices[0].review.name, change.name);
        assert.deepEqual(original.deviceInventory.reviewedUnseen, [{ mac: ADMIN_MAC, review: {
            name: "جهاز جديد", type: "جوال", decision: "rejected", decidedAt: new Date(START).toISOString(),
        } }]);
        assert.deepEqual(original.devices, []);
        assert.deepEqual(engine.desired(START), []);
        db.close();
        db = new DatabaseSync(database);
        const restarted = new Engine(db);
        restarted.observe(rows, START + 100, { router: "site", capturedAt: START + 100 });
        assert.equal(restarted.state(START + 100).deviceInventory.devices[0].review.decision, "approved");
        restarted.observe(rows, START + 200, { router: "other", capturedAt: START + 200 });
        assert.equal(restarted.state(START + 200).deviceInventory.devices[0].review, undefined);
        assert.equal(restarted.state(START + 200).deviceInventory.reviewedUnseen, undefined);
    } finally {
        db.close();
        rmSync(directory, { recursive: true, force: true });
    }
});

test("FN-REQUEST-002 keeps historical labels and time across edits, moves, and database restart", () => {
    const directory = mkdtempSync(join(tmpdir(), "familynito-requests-"));
    const database = join(directory, "test.sqlite");
    let db = new DatabaseSync(database);
    try {
        const { engine, first, second, child, deviceId } = fixture(db);
        const request = engine.act("request.create", { deviceId, minutes: 15, reason: "واجب", clientId: "test-first" }, child, START);
        assert.deepEqual(engine.act("request.create", { deviceId, minutes: 15, reason: "واجب", clientId: "test-first" }, child, START), { id: request.id, duplicate: true });
        engine.act("person.rename", { id: first, n: "اسم جديد" }, OWNER, START + 50);
        engine.act("device.rename", { id: deviceId, n: "اسم جهاز جديد" }, OWNER, START + 55);
        engine.act("device.assign", { id: deviceId, p: second }, OWNER, START + 100);
        engine.act("device.assign", { id: deviceId, p: first }, OWNER, START + 200);
        assert.throws(() => engine.act("request.decide", { id: request.id, approve: true }, OWNER, START + 250), { status: 409, code: "staleRequest" });
        assert.throws(() => engine.act("request.create", { deviceId, minutes: 15 }, child, START + 250), { status: 403 });
        db.close();

        db = new DatabaseSync(database);
        const reopened = new Engine(db);
        const [historical] = reopened.state(START + 250).requests;
        assert.equal(historical.requesterName, "الابن");
        assert.equal(historical.deviceName, "جوال");
        assert.equal(historical.deviceType, "جوال");
        assert.equal(historical.createdAt, new Date(START).toISOString());
        assert.equal(historical.assignmentVersion, 1);
        assert.equal(historical.status, "ملغى لتغير الإسناد");
        assert.equal(historical.reason, "واجب");
        assert.equal(reopened.state(START + 250).devices[0].assignmentVersion, 3);
        assert.equal(reopened.act("request.create", { deviceId, minutes: 15 }, { ...child, assignmentVersion: 3 }, START + 250).id > request.id, true);
    } finally {
        db.close();
        rmSync(directory, { recursive: true, force: true });
    }
});

test("an accepted exception is revoked on transfer without changing its historical decision", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, second, child, deviceId } = fixture(db);
        engine.act("mode.set", { mode: "نوم", target: "all" }, OWNER, START);
        const request = engine.act("request.create", { deviceId, minutes: 15 }, child, START);
        assert.throws(() => engine.act("request.decide", { id: request.id, approve: true }, child, START), { status: 403 });
        engine.act("request.decide", { id: request.id, approve: true }, OWNER, START + 1);
        assert.deepEqual(engine.desired(START + 1), [{ deviceId, mac: MAC, assignmentVersion: 1, paused: false }]);
        assert.deepEqual(engine.desired(START + 1, false), [{ deviceId, mac: MAC, assignmentVersion: 1, paused: true }]);
        engine.act("device.assign", { id: deviceId, p: second }, OWNER, START + 2);
        const [history] = engine.state(START + 2).requests;
        assert.equal(history.status, "مقبول");
        assert.equal(history.decidedAt, new Date(START + 1).toISOString());
        assert.equal(history.revokedAt, new Date(START + 2).toISOString());
        assert.deepEqual(engine.desired(START + 2), [{ deviceId, mac: MAC, assignmentVersion: 2, paused: true }]);
    } finally { db.close(); }
});

test("removing a person requires explicit reassignment and revokes all old device permissions", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, first, second, child, deviceId } = fixture(db);
        const secondMac = "02:00:00:00:00:21";
        const secondDevice = engine.act("device.add", { n: "لوحي", type: "لوحي", p: first, mac: secondMac }, OWNER, START).id;
        engine.observe([{ mac: MAC, canControl: true, paused: false }, { mac: secondMac, canControl: true, paused: false }], START);
        const accepted = engine.act("request.create", { deviceId, minutes: 15 }, child, START).id;
        engine.act("request.decide", { id: accepted, approve: true }, OWNER, START + 1);
        const pending = engine.act("request.create", { deviceId: secondDevice, minutes: 15 }, { ...child, deviceId: secondDevice }, START + 1).id;
        const createRule = target => engine.act("rule.save", { target, category: "YouTube", mode: "دائم" }, OWNER, START + 1);
        createRule(`p${first}`);
        createRule(`d${deviceId}`);
        const retained = createRule(`p${second}`).id;
        engine.act("mode.set", { target: `p${first}`, mode: "نوم" }, OWNER, START + 1);
        const before = engine.state(START + 2);
        assert.throws(() => engine.act("person.remove", { id: first }, OWNER, START + 2), { status: 409, code: "reassignmentRequired" });
        assert.throws(() => engine.act("person.remove", { id: first, reassignTo: first }, OWNER, START + 2), { status: 400 });
        assert.throws(() => engine.act("person.remove", { id: first, reassignTo: second }, { role: "delegate", full: true }, START + 2), { status: 403 });
        assert.deepEqual(engine.state(START + 2), before);
        assert.deepEqual(engine.act("person.remove", { id: first, reassignTo: second }, OWNER, START + 2),
            { id: first, reassignedDeviceIds: [deviceId, secondDevice] });

        const after = engine.state(START + 2);
        assert.deepEqual(after.people.map(person => person.id), [second]);
        assert.deepEqual(after.devices.map(device => [device.p, device.assignmentVersion]), [[second, 2], [second, 2]]);
        assert.deepEqual(after.rules.map(rule => rule.id), [retained]);
        assert.equal(after.mode, "عادي");
        const approved = after.requests.find(request => request.id === accepted);
        assert.equal(approved.status, "مقبول");
        assert.equal(approved.requesterName, "الابن");
        assert.equal(approved.revokedReason, "assignmentChanged");
        assert.equal(approved.revokedAt, new Date(START + 2).toISOString());
        assert.equal(after.requests.find(request => request.id === pending).status, "ملغى لتغير الإسناد");
        assert.throws(() => engine.act("request.decide", { id: pending, approve: true }, OWNER, START + 3), { status: 409 });
        assert.throws(() => engine.act("request.create", { deviceId, minutes: 15 }, child, START + 3), { status: 403 });
    } finally { db.close(); }
});

test("a protected device blocks the entire family reassignment, while an unlinked profile can be removed", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, first, second } = fixture(db);
        engine.act("device.add", { n: "الإدارة", type: "كمبيوتر", p: first, mac: ADMIN_MAC }, OWNER, START);
        const before = engine.state(START);
        assert.throws(() => engine.act("person.remove", { id: first, reassignTo: second }, OWNER, START), { status: 403 });
        assert.deepEqual(engine.state(START), before);
        assert.deepEqual(engine.act("person.remove", { id: second }, OWNER, START), { id: second, reassignedDeviceIds: [] });
        assert.equal(engine.state(START).people.length, 1);
        assert.ok(engine.state(START).devices.every(device => device.p === first && device.assignmentVersion === 1));
    } finally { db.close(); }
});

test("temporary exception restores confirmed baseline, and disconnected hardware does not report success", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, child, deviceId } = fixture(db, true);
        const request = engine.act("request.create", { deviceId, minutes: 1 }, child, START);
        engine.act("request.decide", { id: request.id, approve: true }, OWNER, START);
        assert.equal(engine.state(START).devices[0].state, 2);
        assert.equal(engine.desired(START)[0].paused, false);
        engine.recordApplied(MAC, false, START + 1);
        assert.deepEqual(engine.legacyRestorePlan(START + 1), [{ mac: MAC, paused: true }]);
        engine.observe([{ mac: MAC, canControl: true, paused: false }], START + 60_000);
        assert.equal(engine.state(START + 60_000).devices[0].state, 0);
        assert.equal(engine.desired(START + 60_000)[0].paused, true);
        engine.observe(null, START + 60_001);
        assert.equal(engine.state(START + 60_001).devices[0].state, null);
        assert.deepEqual(engine.desired(START + 60_001), []);
        assert.deepEqual(engine.legacyRestorePlan(START + 60_001), []);
    } finally { db.close(); }
});

test("transfer to an adult without consent removes the previous assignment's effective exception", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, child, deviceId } = fixture(db, true);
        const adult = engine.act("person.add", { n: "البالغ", sex: "ذكر", adult: true }, OWNER, START).id;
        const request = engine.act("request.create", { deviceId, minutes: 15 }, child, START);
        engine.act("request.decide", { id: request.id, approve: true }, OWNER, START);
        engine.recordApplied(MAC, false, START + 1);
        engine.act("device.assign", { id: deviceId, p: adult }, OWNER, START + 2);
        assert.deepEqual(engine.desired(START + 2), [{ deviceId, mac: MAC, assignmentVersion: 2, paused: true }]);
        engine.recordApplied(MAC, true, START + 3);
        assert.deepEqual(engine.desired(START + 3), []);
        const control = { target: `d${deviceId}`, state: 0 };
        assert.throws(() => engine.act("policy.setState", control, OWNER, START + 4), { code: "consentRequired" });
        assert.throws(() => engine.act("person.consent", { id: adult }, OWNER, START + 4), { status: 403 });
        engine.act("person.consent", { id: adult }, { role: "delegate", personId: adult }, START + 4);
        engine.act("policy.setState", control, OWNER, START + 5);
        assert.deepEqual(engine.desired(START + 5), [{ deviceId, mac: MAC, assignmentVersion: 2, paused: false }]);
    } finally { db.close(); }
});

test("overnight schedules use the selected time zone and reject opposite overlaps", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const night = Date.parse("2026-12-03T23:00:00.000+03:00");
        const later = Date.parse("2026-12-04T05:00:00.000+03:00");
        const { engine, deviceId } = fixture(db);
        engine.act("schedule.save", { target: `d${deviceId}`, day: "الخميس", from: "22:00", to: "06:00", kind: "block" }, OWNER, START);
        assert.throws(() => engine.act("schedule.save", { target: "all", day: "الجمعة", from: "05:00", to: "07:00", kind: "allow" }, OWNER, START), { code: "scheduleConflict" });
        for (const time of [night, later, later + 60 * 60_000]) {
            engine.observe([{ mac: MAC, canControl: true, paused: false }], time);
            assert.equal(engine.desired(time)[0].paused, time < later + 60 * 60_000);
        }
    } finally { db.close(); }
});

test("scoped smart modes retain family defaults and protect the owner's exact target", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, first, second, deviceId } = fixture(db);
        const otherMac = "02:00:00:00:00:31";
        const other = engine.act("device.add", { n: "الجهاز الآخر", p: second, mac: otherMac }, OWNER, START).id;
        const observe = time => engine.observe([{ mac: MAC, canControl: true, paused: false },
            { mac: otherMac, canControl: true, paused: false }], time);
        const delegate = { role: "delegate", rights: "full", scope: { personId: first } };
        const active = time => engine.desired(time).filter(row => row.paused).map(row => row.deviceId);
        const set = (target, mode, actor = OWNER, duration = null, at = START) => engine.act("mode.set", { target, mode, duration }, actor, at);
        observe(START);
        set("all", "نوم");
        assert.deepEqual(active(START), [deviceId, other]);
        assert.throws(() => set("all", "عادي", delegate), { status: 403 });
        assert.throws(() => set(`p${second}`, "عادي", delegate), { status: 403 });
        set(`p${first}`, "عادي", delegate, 1, START + 1);
        assert.deepEqual(active(START + 1), [other]);
        assert.equal(engine.state(START + 1).mode, "نوم");
        assert.equal(engine.state(START + 1).devices.find(row => row.id === deviceId).mode, "عادي");
        const boundary = START + 60_001;
        observe(boundary);
        assert.deepEqual(active(boundary), [deviceId, other]);
        assert.deepEqual(engine.state(boundary).modePolicies, [{ mode: "نوم", target: "all", end: null }]);

        set(`d${deviceId}`, "نوم", OWNER, null, boundary + 1);
        set(`p${first}`, "عادي", delegate, null, boundary + 2);
        assert.deepEqual(active(boundary + 2), [deviceId, other]);
        assert.throws(() => set(`d${deviceId}`, "عادي", delegate, null, boundary + 2), { status: 403 });
        assert.equal(engine.state(boundary + 2).devices.find(row => row.id === deviceId).mode, "نوم");
    } finally { db.close(); }
});

test("a device and its person can each have a duration, with deterministic fallback on expiry", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, first, deviceId } = fixture(db);
        const set = (target, mode, duration = null) => engine.act("mode.set", { target, mode, duration }, OWNER, START);
        const deviceMode = time => engine.state(time).devices.find(row => row.id === deviceId).mode;
        set("all", "نوم");
        set(`p${first}`, "مذاكرة", 2);
        set(`d${deviceId}`, "ترفيه", 1);
        assert.equal(deviceMode(START), "ترفيه");
        assert.equal(deviceMode(START + 59_999), "ترفيه");
        assert.equal(deviceMode(START + 60_000), "مذاكرة");
        assert.equal(deviceMode(START + 120_000), "نوم");
    } finally { db.close(); }
});

test("a legacy targeted mode migrates and is removed on reassignment without cancelling other modes", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, first, second, child, deviceId } = fixture(db);
        const old = engine.read();
        delete old.modePolicies;
        old.mode = "نوم";
        old.modePolicy = { mode: "نوم", target: `d${deviceId}`, end: null };
        db.prepare("UPDATE family_engine SET data=? WHERE id=1").run(JSON.stringify(old));
        const restored = new Engine(db);
        assert.equal(restored.state(START).devices[0].mode, "نوم");
        assert.deepEqual(restored.state(START).modePolicies, [{ mode: "نوم", target: `d${deviceId}`, end: null }]);
        restored.act("mode.set", { target: "all", mode: "نوم" }, OWNER, START);
        restored.act("mode.set", { target: `p${second}`, mode: "مذاكرة" }, OWNER, START);
        const request = restored.act("request.create", { deviceId, minutes: 15 }, child, START).id;
        restored.act("request.decide", { id: request, approve: true }, OWNER, START + 1);
        restored.act("device.assign", { id: deviceId, p: second }, OWNER, START + 2);
        const moved = restored.state(START + 2);
        assert.equal(moved.devices[0].mode, "مذاكرة");
        assert.deepEqual(moved.modePolicies.map(row => row.target), ["all", `p${second}`]);
        assert.equal(moved.requests[0].requesterName, "الابن");
        assert.equal(moved.requests[0].revokedReason, "assignmentChanged");
        restored.act("device.assign", { id: deviceId, p: first }, OWNER, START + 3);
        assert.equal(restored.state(START + 3).devices[0].mode, "نوم");
        assert.deepEqual(restored.desired(START + 3), [{ deviceId, mac: MAC, assignmentVersion: 3, paused: true }]);
    } finally { db.close(); }
});

test("content rules preserve their weekday and compile only during the selected overnight window", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, deviceId } = fixture(db);
        const target = `d${deviceId}`;
        assert.throws(() => engine.act("rule.save", { target, category: "YouTube", mode: "زمني", day: "يوم آخر",
            from: "22:00", to: "06:00" }, OWNER, START), { status: 400 });
        engine.act("rule.save", { target, category: "YouTube", mode: "زمني", day: "الخميس",
            from: "22:00", to: "06:00" }, OWNER, START);
        assert.equal(engine.state(START).rules[0].day, "الخميس");
        const dayCases = [
            ["2026-12-03T21:59:00+03:00", false], ["2026-12-03T22:01:00+03:00", true],
            ["2026-12-04T05:59:00+03:00", true], ["2026-12-04T06:01:00+03:00", false],
            ["2026-12-04T22:01:00+03:00", false],
        ];
        for (const [stamp, active] of dayCases) {
            const time = Date.parse(stamp);
            engine.observe([{ mac: MAC, canControl: true, paused: false }], time);
            assert.equal(engine.contentPlan(time).some(policy => policy.blockDomains.includes("youtube.com")), active);
        }
        engine.transaction(state => {
            delete state.rules[0].day;
            delete state.rules[0].intervals;
        });
        const legacyTime = Date.parse("2026-12-04T22:01:00+03:00");
        assert.equal(engine.state(legacyTime).rules[0].day, "كل يوم");
        assert.equal(engine.contentPlan(legacyTime)[0].blockDomains.includes("youtube.com"), true);
    } finally { db.close(); }
});

test("mode allowlists respect deny rules, explicit cuts keep essential domains, and unconfigured modes cannot cut internet", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, deviceId, child } = fixture(db);
        const target = `d${deviceId}`;
        const settings = (key, value) => engine.act("settings.update", { key, value }, OWNER, START);
        const selected = engine.act("mode.set", { mode: "مذاكرة", target }, OWNER, START);
        assert.equal(selected.contentConfigured, false);
        assert.deepEqual(engine.contentPlan(START), []);
        assert.throws(() => settings("educationDomains", ["https://school.example/lesson"]), { status: 400 });
        assert.throws(() => engine.act("settings.update", { key: "essentialDomains", value: [] }, child, START), { status: 403 });
        settings("educationDomains", [" School.Example.", "school.example", "course.video.example"]);
        settings("essentialDomains", ["help.example"]);
        settings("entertainmentDomains", ["games.example"]);
        engine.act("rule.save", { target: "all", category: "video.example", mode: "دائم" }, OWNER, START);
        engine.act("rule.save", { target: "all", category: "help.example", mode: "دائم" }, OWNER, START);
        engine.act("rule.save", { target: "all", category: "VPN", mode: "دائم" }, OWNER, START);
        assert.deepEqual(engine.state(START).settings.educationDomains, ["course.video.example", "school.example"]);
        assert.equal(engine.state(START).rules.find(rule => rule.c === "VPN").support, "unsupported");
        const [study] = engine.contentPlan(START);
        assert.deepEqual(study, { deviceId, assignmentVersion: 1, mac: MAC, blockAll: false, allowlistOnly: true,
            allowDomains: ["help.example", "school.example"], blockDomains: ["video.example"], restrictDns: true });
        engine.act("mode.set", { mode: "ترفيه", target, duration: 1 }, OWNER, START);
        assert.deepEqual(engine.contentPlan(START)[0].allowDomains, ["games.example", "help.example"]);
        engine.observe([{ mac: MAC, canControl: true, paused: false }], START + 60_000);
        assert.equal(engine.contentPlan(START + 60_000)[0].allowlistOnly, false);
        settings("bypass", false);
        engine.act("policy.setState", { target, state: 2 }, OWNER, START + 60_000);
        const [paused] = engine.contentPlan(START + 60_000);
        assert.deepEqual(paused, { deviceId, assignmentVersion: 1, mac: MAC, blockAll: true, allowlistOnly: true,
            allowDomains: ["help.example"], blockDomains: [], restrictDns: false });
    } finally { db.close(); }
});

test("narrow exceptions and denials preserve the other parts of a parent domain", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, deviceId } = fixture(db);
        const target = `d${deviceId}`;
        engine.act("settings.update", { key: "essentialDomains", value: ["safe.example.com"] }, OWNER, START);
        engine.act("settings.update", { key: "educationDomains", value: ["school.example.org"] }, OWNER, START);
        engine.act("rule.save", { target, category: "example.com", mode: "دائم" }, OWNER, START);
        engine.act("rule.save", { target, category: "video.school.example.org", mode: "دائم" }, OWNER, START);
        engine.act("mode.set", { target, mode: "مذاكرة" }, OWNER, START);
        const [plan] = engine.contentPlan(START);
        assert.deepEqual(plan.allowDomains, ["safe.example.com", "school.example.org"]);
        assert.deepEqual(plan.essentialDomains, ["safe.example.com"]);
        assert.deepEqual(plan.blockDomains, ["example.com", "video.school.example.org"]);
    } finally { db.close(); }
});

test("content snapshots preserve restrictions for a verified offline device and omit protected or unconsented targets", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, first, deviceId } = fixture(db);
        engine.act("device.add", { n: "جهاز الإدارة", type: "كمبيوتر", p: first, mac: ADMIN_MAC }, OWNER, START);
        const adult = engine.act("person.add", { n: "فرد بالغ", adult: true }, OWNER, START).id;
        const rule = { target: "all", category: "Roblox", mode: "دائم" };
        engine.act("rule.save", rule, OWNER, START);
        const [active] = engine.contentPlan(START);
        assert.deepEqual(active.blockDomains, ["rbxcdn.com", "roblox.com"]);
        engine.observe([{ mac: MAC, canControl: false, connected: false, paused: null }], START + 100);
        assert.deepEqual(engine.contentPlan(START + 100), [active]);
        engine.observe([{ mac: MAC, canControl: true, paused: false }], START + 200);
        engine.act("device.assign", { id: deviceId, p: adult }, OWNER, START + 300);
        assert.deepEqual(engine.contentPlan(START + 300), []);
        engine.act("person.consent", { id: adult }, { role: "delegate", personId: adult }, START + 400);
        assert.equal(engine.contentPlan(START + 400)[0].assignmentVersion, 2);
    } finally { db.close(); }
});

test("daily quota counts connected minutes, pauses at the limit, accepts extra time and resets the next day", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, first, child } = fixture(db);
        const row = [{ mac: MAC, canControl: true, paused: false }];
        assert.throws(() => engine.act("person.quota", { id: first, minutes: 30 }, child), { status: 403 });
        engine.act("person.quota", { id: first, minutes: 15 }, OWNER, START);
        assert.equal(engine.desired(START)[0].paused, false);
        for (let minute = 1; minute <= 16; minute += 1) engine.observe(row, START + minute * 60_000);
        const at = START + 16 * 60_000;
        assert.equal(engine.state(at).usage[first].minutes, 16);
        assert.equal(engine.desired(at)[0].paused, true);
        engine.act("quota.extra", { id: first, minutes: 30 }, OWNER, at);
        assert.equal(engine.state(at).usage[first].extra, 30);
        assert.equal(engine.desired(at)[0].paused, false);
        const tomorrow = START + 24 * 3_600_000;
        engine.observe(row, tomorrow);
        assert.ok(engine.state(tomorrow).usage[first].minutes <= 2);
        assert.equal(engine.desired(tomorrow)[0].paused, false);
        engine.act("person.quota", { id: first, minutes: 0 }, OWNER, tomorrow);
        assert.equal(engine.state(tomorrow).usage[first].quota, 0);
    } finally {
        db.close();
    }
});

test("a pause decided while the device is away is kept and applied once the device reconnects", () => {
    const db = new DatabaseSync(":memory:");
    try {
        const { engine, deviceId } = fixture(db, false);
        engine.observe([{ mac: MAC, connected: false, presence: "offline" }, { mac: ADMIN_MAC, canControl: false, paused: false }], START + 100);
        const result = engine.act("policy.setState", { target: `d${deviceId}`, state: 2 }, OWNER, START + 200);
        assert.equal(result.queued, 0);
        assert.equal(result.waiting, 1);
        assert.deepEqual(engine.desired(START + 300), []);
        assert.equal(engine.state().devices.find(d => d.id === deviceId).intent, 2);
        engine.observe([{ mac: MAC, canControl: true, paused: false }, { mac: ADMIN_MAC, canControl: false, paused: false }], START + 400);
        assert.deepEqual(engine.desired(START + 500), [{ deviceId, mac: MAC, assignmentVersion: 1, paused: true }]);
    } finally { db.close(); }
});
