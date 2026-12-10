'use strict';

const { createCipheriv, createDecipheriv, randomBytes, scrypt } = require('node:crypto');
const { promisify } = require('node:util');
const { gzipSync, gunzipSync } = require('node:zlib');
const { failure, transaction } = require('./access.cjs');

const derive = promisify(scrypt);
const MAGIC = Buffer.from('FNV8BK01');
const HEADER = MAGIC.length + 16 + 12;
const MAX_BACKUP = 8 * 1024 * 1024;
const MAX_CONTENT = 32 * 1024 * 1024;
const KDF = { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const collections = ['people', 'devices', 'requests', 'schedules', 'rules', 'events', 'blocks'];

function validPassphrase(value) {
  if (typeof value !== 'string' || value.length < 16 || value.length > 128) {
    throw failure(400, 'اختر عبارة مرور للنسخة الاحتياطية من 16 إلى 128 حرفًا.');
  }
  return value;
}

function invalid() { return failure(400, 'تعذر قراءة النسخة الاحتياطية. تحقق من الملف وعبارة المرور.'); }
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function identifier(value) { return Number.isSafeInteger(value) && value > 0; }

function routerIdentity(router) {
  return typeof router?.model === 'string' && router.model.trim() && typeof router.host === 'string' && router.host.trim()
    ? JSON.stringify([router.model, router.host]) : null;
}

function legacyBaseline(observed) {
  return typeof observed?.restorePaused === 'boolean' && (observed.managed === true
    || typeof observed.pendingLegacy?.paused === 'boolean');
}

async function encrypt(snapshot, passphrase) {
  const plain = Buffer.from(JSON.stringify(snapshot));
  if (plain.length > MAX_CONTENT) throw failure(413, 'تجاوز حجم البيانات الحد المتاح للنسخة الاحتياطية.');
  const body = gzipSync(plain);
  if (body.length + HEADER + 16 > MAX_BACKUP) throw failure(413, 'تجاوز حجم البيانات الحد المتاح للنسخة الاحتياطية.');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = Buffer.concat([MAGIC, salt, iv]);
  const key = await derive(validPassphrase(passphrase), salt, 32, KDF);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(header);
    const ciphertext = Buffer.concat([cipher.update(body), cipher.final()]);
    return Buffer.concat([header, cipher.getAuthTag(), ciphertext]);
  } finally { key.fill(0); }
}

async function decrypt(file, passphrase) {
  validPassphrase(passphrase);
  if (!Buffer.isBuffer(file) || file.length <= HEADER + 16 || file.length > MAX_BACKUP
      || !file.subarray(0, MAGIC.length).equals(MAGIC)) throw invalid();
  const salt = file.subarray(MAGIC.length, MAGIC.length + 16);
  const iv = file.subarray(MAGIC.length + 16, HEADER);
  const key = await derive(passphrase, salt, 32, KDF);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(file.subarray(0, HEADER));
    decipher.setAuthTag(file.subarray(HEADER, HEADER + 16));
    const body = Buffer.concat([decipher.update(file.subarray(HEADER + 16)), decipher.final()]);
    return JSON.parse(gunzipSync(body, { maxOutputLength: MAX_CONTENT }).toString('utf8'));
  } catch { throw invalid(); }
  finally { key.fill(0); }
}

function verifySnapshot(snapshot) {
  if (!object(snapshot) || snapshot.version !== 1 || !object(snapshot.family) || !object(snapshot.chat)) throw invalid();
  const { family, chat } = snapshot;
  const ids = new Set();
  for (const collection of collections) {
    if (!Array.isArray(family[collection])) throw invalid();
    for (const row of family[collection]) {
      if (!object(row) || !identifier(row.id) || ids.has(row.id)) throw invalid();
      ids.add(row.id);
    }
  }
  if (!identifier(family.nextId) || [...ids].some((id) => id >= family.nextId) || !object(family.settings)
    || typeof family.settings.timezone !== 'string') throw invalid();
  try { new Intl.DateTimeFormat('ar', { timeZone: family.settings.timezone }); }
  catch { throw invalid(); }
  const people = new Set(family.people.map((person) => person.id));
  const devices = new Set(family.devices.map((device) => device.id));
  const addresses = new Set();
  for (const device of family.devices) {
    if (!people.has(device.p) || !identifier(device.assignmentVersion) || device.assignmentVersion === Number.MAX_SAFE_INTEGER
      || typeof device.mac !== 'string' || !/^(?:[\da-f]{2}:){5}[\da-f]{2}$/.test(device.mac) || addresses.has(device.mac)) throw invalid();
    addresses.add(device.mac);
  }
  function target(value) {
    if (value === 'all') return true;
    if (typeof value !== 'string' || !/^[pd]\d+$/.test(value)) return false;
    return (value[0] === 'p' ? people : devices).has(Number(value.slice(1)));
  }
  function intervals(rows) {
    return Array.isArray(rows) && rows.length <= 14 && rows.every((range) => Array.isArray(range) && range.length === 2
      && range.every((point) => Number.isInteger(point) && point >= 0 && point <= 10080) && range[0] < range[1]);
  }
  if (family.schedules.some((row) => !target(row.t) || !intervals(row.intervals)) || family.rules.some((row) => !target(row.t)
    || typeof row.c !== 'string' || (row.intervals != null && !intervals(row.intervals)))) throw invalid();
  if (!Array.isArray(chat.channels) || !Array.isArray(chat.messages) || !object(chat.schedules)
    || chat.channels.some((row) => !object(row) || !people.has(row.person_id) || ![0, 1].includes(row.closed))
    || Object.keys(chat.schedules).some((id) => !people.has(Number(id)))) throw invalid();
  for (const row of chat.messages) {
    if (!object(row) || !people.has(row.person_id) || ![0, 1].includes(row.from_child) || ![0, 1].includes(row.urgent)
      || typeof row.sender !== 'string' || !/^(?:owner|child:\d+)$/.test(row.sender)
      || typeof row.client_id !== 'string' || !/^[\w-]{12,96}$/.test(row.client_id) || !identifier(row.created_at)
      || (row.urgent ? row.text !== null : typeof row.text !== 'string' || row.text.length > 1200)) throw invalid();
  }
  return { family, chat };
}

class FamilyBackup {
  constructor(db, engine, communication) {
    this.db = db;
    this.engine = engine;
    this.communication = communication;
    db.exec(`CREATE TABLE IF NOT EXISTS backup_review (id INTEGER PRIMARY KEY CHECK(id=1), restored_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS backup_legacy_cleanup (
        mac TEXT PRIMARY KEY, paused INTEGER NOT NULL CHECK(paused IN (0,1)), router TEXT,
        ambiguous INTEGER NOT NULL CHECK(ambiguous IN (0,1)), generation TEXT NOT NULL
      )`);
  }

  review() { return this.db.prepare('SELECT restored_at FROM backup_review WHERE id=1').get()?.restored_at ?? null; }
  resume() { this.db.prepare('DELETE FROM backup_review WHERE id=1').run(); }

  cleanupSummary(report) {
    const registered = new Set(this.engine.read().devices.map((device) => device.mac));
    const router = report?.ready === true ? routerIdentity(report.router) : null;
    return this.db.prepare('SELECT mac, paused, router FROM backup_legacy_cleanup ORDER BY mac').all()
      .filter((row) => !registered.has(row.mac)).map((row) => ({ mac: row.mac, paused: Boolean(row.paused),
        status: !row.router || (router && router !== row.router) ? 'manual' : 'pending' }));
  }

  cleanupIntents(report) {
    if (this.review()) return [];
    const registered = new Set(this.engine.read().devices.map((device) => device.mac));
    const orphaned = this.db.prepare('SELECT * FROM backup_legacy_cleanup ORDER BY mac').all();
    const prune = this.db.prepare('DELETE FROM backup_legacy_cleanup WHERE mac=? AND generation=?');
    const observedPending = this.db.prepare('UPDATE backup_legacy_cleanup SET ambiguous=0 WHERE mac=? AND generation=?');
    const router = report?.ready === true ? routerIdentity(report.router) : null;
    const observations = router && Array.isArray(report.devices) ? new Map(report.devices.map((device) => [device.mac, device])) : new Map();
    const intents = [];
    for (const row of orphaned) {
      if (registered.has(row.mac)) {
        prune.run(row.mac, row.generation);
        continue;
      }
      if (!router || row.router !== router) continue;
      const current = observations.get(row.mac);
      if (!current?.known || !current.canControl || typeof current.currentPaused !== 'boolean'
        || current.explicitPaused !== current.currentPaused) continue;
      const paused = Boolean(row.paused);
      const alreadyRestored = current.currentPaused === paused;
      if (alreadyRestored && row.ambiguous) continue;
      if (row.ambiguous) observedPending.run(row.mac, row.generation);
      intents.push({ mac: row.mac, paused, router, alreadyRestored, generation: row.generation });
    }
    return intents;
  }

  confirmCleanup(intent) {
    this.db.prepare('DELETE FROM backup_legacy_cleanup WHERE mac=? AND generation=?').run(intent.mac, intent.generation);
  }

  async save(passphrase, now = Date.now()) {
    const family = this.engine.read();
    const members = new Set(family.people.map((person) => person.id));
    const chat = {
      channels: this.db.prepare('SELECT person_id,closed FROM family_channels').all().filter((row) => members.has(row.person_id)),
      schedules: this.communication.state({ role: 'owner' }, now, family.settings.timezone, family.people).chatSchedules || {},
      messages: this.db.prepare('SELECT * FROM family_messages WHERE created_at>=? ORDER BY id').all(now - 30 * 86400000)
        .filter((row) => members.has(row.person_id)).map(({ body, ...row }) => ({ ...row, text: row.urgent ? null
          : this.communication.unprotect(body, this.communication.binding(row.person_id, row.sender, row.client_id)) })),
    };
    family.observations = {};
    delete family.routerInventory;
    family.gatewayOnline = false;
    return encrypt({ version: 1, family, chat }, passphrase);
  }

  async restore(file, passphrase, now = Date.now()) {
    const { family, chat } = verifySnapshot(await decrypt(file, passphrase));
    delete family.routerInventory;
    const iso = new Date(now).toISOString();
    family.gatewayOnline = false;
    const previous = this.engine.read();
    const restoredMacs = new Set(family.devices.map((device) => device.mac));
    const currentMacs = new Set(previous.devices.map((device) => device.mac));
    family.observations = Object.fromEntries(family.devices.filter(({ mac }) => currentMacs.has(mac) && legacyBaseline(previous.observations[mac]))
      .map(({ mac }) => [mac, { ...previous.observations[mac], connected: false }]));
    family.blocks = [];
    family.mode = 'عادي';
    family.modePolicy = null;
    family.modePolicies = [];
    for (const device of family.devices) {
      device.assignmentVersion++;
      device.intent = null;
    }
    for (const request of family.requests) {
      if (request.status === 'بانتظار القرار') {
        request.status = 'ملغى عند الاستعادة';
        request.decidedAt = iso;
        request.decidedBy = 'النظام';
      } else if (request.status === 'مقبول' && request.activeUntil > now && !request.revokedAt) {
        request.revokedAt = iso;
        request.revokedReason = 'backupRestored';
      }
    }
    return transaction(this.db, () => {
      const discard = this.db.prepare('DELETE FROM backup_legacy_cleanup WHERE mac=?');
      for (const mac of new Set([...restoredMacs, ...currentMacs])) discard.run(mac);
      const queue = this.db.prepare('INSERT INTO backup_legacy_cleanup(mac,paused,router,ambiguous,generation) VALUES(?,?,?,?,?)');
      for (const mac of currentMacs) {
        const observed = previous.observations[mac];
        if (restoredMacs.has(mac) || !legacyBaseline(observed)) continue;
        const ambiguous = typeof observed.pendingLegacy?.paused === 'boolean' && observed.pendingLegacy.paused !== observed.restorePaused;
        queue.run(mac, Number(observed.restorePaused), observed.restoreRouter ?? null, Number(ambiguous), randomBytes(12).toString('hex'));
      }
      this.db.exec(`DELETE FROM family_channels; DELETE FROM family_messages; DELETE FROM family_chat_schedules;
        DELETE FROM invites; DELETE FROM sessions WHERE role <> 'owner'; DELETE FROM delegate_enrollment;
        DELETE FROM delegate_credentials; DELETE FROM access_notices;
        DELETE FROM notification_subscriptions WHERE device_id IS NOT NULL;`);
      this.db.prepare('UPDATE grants SET revoked_at=? WHERE revoked_at IS NULL').run(now);
      for (const row of chat.channels) this.db.prepare('INSERT INTO family_channels VALUES (?, ?)').run(row.person_id, row.closed);
      for (const [personId, schedule] of Object.entries(chat.schedules)) {
        this.communication.act('chat.schedule.save', { ...schedule, personId: Number(personId) }, { role: 'owner' }, family.people, now, family.settings.timezone);
      }
      const add = this.db.prepare(`INSERT INTO family_messages(person_id,sender,from_child,client_id,body,created_at,urgent)
        VALUES (?, ?, ?, ?, ?, ?, ?)`);
      for (const row of chat.messages) {
        if (row.created_at < now - 30 * 86400000) continue;
        const body = row.urgent ? null : this.communication.protect(row.text, this.communication.binding(row.person_id, row.sender, row.client_id));
        add.run(row.person_id, row.sender, row.from_child, row.client_id, body, row.created_at, row.urgent);
      }
      this.engine.audit(family, 'استعادة نسخة عائلية مشفّرة ومراجعة السياسات قبل استئناف التنفيذ', now);
      this.db.prepare('UPDATE family_engine SET data=? WHERE id=1').run(JSON.stringify(family));
      this.db.prepare('INSERT OR REPLACE INTO backup_review VALUES (1, ?)').run(iso);
      return { restoredAt: iso, people: family.people.length, devices: family.devices.length };
    });
  }
}

module.exports = { FamilyBackup, MAX_BACKUP };
