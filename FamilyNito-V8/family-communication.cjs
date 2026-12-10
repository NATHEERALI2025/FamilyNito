'use strict';

const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { failure, transaction } = require('./access.cjs');
const { DEFAULT_ZONE, activeBetween, intervals, zoneTime } = require('./engine.cjs');

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

class FamilyCommunication {
  constructor(db, key) {
    this.db = db;
    this.key = key;
    db.exec(`
      CREATE TABLE IF NOT EXISTS family_channels(person_id INTEGER PRIMARY KEY, closed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS family_chat_schedules(
        person_id INTEGER PRIMARY KEY, day TEXT NOT NULL, from_time TEXT NOT NULL, to_time TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS family_messages(
        id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL, sender TEXT NOT NULL,
        from_child INTEGER NOT NULL, client_id TEXT NOT NULL, body TEXT, created_at INTEGER NOT NULL,
        urgent INTEGER NOT NULL, UNIQUE(person_id,sender,client_id));
    `);
  }

  protect(text, binding) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(binding));
    const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.');
  }

  unprotect(value, binding) {
    const [iv, tag, ciphertext] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
    const cipher = createDecipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(binding));
    cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(ciphertext), cipher.final()]).toString('utf8');
  }

  binding(personId, sender, id) {
    return JSON.stringify([personId, sender, id]);
  }

  act(action, fields, actor, people, now = Date.now(), timezone = DEFAULT_ZONE) {
    const child = actor.role === 'child';
    const personId = fields.personId;
    if ((!child && actor.role !== 'owner') || !people.some((p) => p.id === personId)
      || (child && actor.personId !== personId)) {
      throw failure(403, 'المحادثة غير متاحة لهذا الحساب.');
    }
    const closed = this.db.prepare('SELECT closed FROM family_channels WHERE person_id=?').get(personId)?.closed;
    if (action === 'chat.toggle') {
      if (actor.role !== 'owner') throw failure(403, 'تغيير إعداد المحادثة متاح للمالك.');
      this.db.prepare(`INSERT INTO family_channels VALUES(?,?) ON CONFLICT(person_id)
        DO UPDATE SET closed=excluded.closed`).run(personId, closed ? 0 : 1);
      return {};
    }
    if (action === 'chat.schedule.save' || action === 'chat.schedule.clear') {
      if (actor.role !== 'owner') throw failure(403, 'تغيير جدول المحادثة متاح للمالك.');
      if (action === 'chat.schedule.clear') {
        this.db.prepare('DELETE FROM family_chat_schedules WHERE person_id=?').run(personId);
      } else {
        const { day, from, to } = fields;
        intervals(day, from, to);
        this.db.prepare(`INSERT INTO family_chat_schedules VALUES(?,?,?,?) ON CONFLICT(person_id)
          DO UPDATE SET day=excluded.day,from_time=excluded.from_time,to_time=excluded.to_time`)
          .run(personId, day, from, to);
      }
      return {};
    }
    if (!['chat.send', 'chat.urgent'].includes(action)) throw failure(404, 'إجراء التواصل غير معروف.');
    const urgent = action === 'chat.urgent';
    if (urgent && !child) throw failure(403, 'إشارة المساعدة تُرسل من حساب الجهاز.');
    if (typeof fields.clientId !== 'string' || !/^[A-Za-z0-9_-]{12,96}$/.test(fields.clientId)) {
      throw failure(400, 'معرف الرسالة غير صالح.');
    }
    const text = urgent ? '' : (typeof fields.text === 'string' ? fields.text.trim() : '');
    if (!urgent && (!text || text.length > 1200)) throw failure(400, 'أدخل رسالة من 1 إلى 1200 حرف.');
    this.expire(now);
    const clientId = fields.clientId;
    const binding = this.binding(personId, actor.id, clientId);
    const find = this.db.prepare('SELECT id,created_at,urgent,body FROM family_messages WHERE person_id=? AND sender=? AND client_id=?');
    const acknowledge = (recorded, duplicate) => {
      if (Boolean(recorded.urgent) !== urgent || (!urgent && this.unprotect(recorded.body, binding) !== text)) {
        throw failure(409, 'معرف الرسالة مستخدم مسبقًا.');
      }
      return { deliveredToServer: true, duplicate, acknowledgedAt: recorded.created_at, id: recorded.id };
    };
    const existing = find.get(personId, actor.id, clientId);
    if (existing) return acknowledge(existing, true);
    if (!urgent) {
      const schedule = this.db.prepare('SELECT * FROM family_chat_schedules WHERE person_id=?').get(personId);
      if (closed || (schedule && !this.scheduleAllows(schedule, now, timezone))) {
        throw failure(403, 'المحادثة مغلقة في هذا الوقت.');
      }
    }
    const body = urgent ? null : this.protect(text, binding);
    const stored = this.db.prepare(`INSERT INTO family_messages(person_id,sender,from_child,client_id,body,created_at,urgent)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(person_id,sender,client_id) DO NOTHING`)
      .run(personId, actor.id, child ? 1 : 0, clientId, body, now, urgent ? 1 : 0);
    if (stored.changes) return { deliveredToServer: true, duplicate: false, acknowledgedAt: now, id: stored.lastInsertRowid };
    return acknowledge(find.get(personId, actor.id, clientId), true);
  }

  expire(now = Date.now()) {
    this.db.prepare('DELETE FROM family_messages WHERE created_at<?').run(now - RETENTION_MS);
  }

  scheduleAllows(schedule, now, timezone) {
    return activeBetween(intervals(schedule.day, schedule.from_time, schedule.to_time), zoneTime(now, timezone));
  }

  removePerson(personId) {
    return transaction(this.db, () => {
      this.db.prepare('DELETE FROM family_chat_schedules WHERE person_id=?').run(personId);
      this.db.prepare('DELETE FROM family_channels WHERE person_id=?').run(personId);
      this.db.prepare('DELETE FROM family_messages WHERE person_id=?').run(personId);
    });
  }

  state(actor, now = Date.now(), timezone = DEFAULT_ZONE, people) {
    if (actor.role !== 'owner' && actor.role !== 'child') {
      return { chatClosed: {}, chatManualClosed: {}, chatSchedules: {}, chatMessages: [], urgent: [] };
    }
    const child = actor.role === 'child';
    const visible = people && new Set(people.map((person) => person.id));
    const shown = (personId) => !visible || visible.has(personId);
    const channels = child ? this.db.prepare('SELECT * FROM family_channels WHERE person_id=?').all(actor.personId)
      : this.db.prepare('SELECT * FROM family_channels').all();
    const schedules = child ? this.db.prepare('SELECT * FROM family_chat_schedules WHERE person_id=?').all(actor.personId)
      : this.db.prepare('SELECT * FROM family_chat_schedules').all();
    const rows = child
      ? this.db.prepare('SELECT * FROM family_messages WHERE person_id=? AND created_at>=? ORDER BY id DESC LIMIT 300').all(actor.personId, now - RETENTION_MS)
      : this.db.prepare('SELECT * FROM family_messages WHERE created_at>=? ORDER BY id DESC LIMIT 1000').all(now - RETENTION_MS);
    const chatMessages = [];
    const urgent = [];
    for (const row of rows.reverse()) {
      if (!shown(row.person_id)) continue;
      const entry = { id: row.id, p: row.person_id, child: Boolean(row.from_child), at: new Date(row.created_at).toISOString() };
      if (row.urgent) urgent.push(entry);
      else chatMessages.push({ ...entry, text: this.unprotect(row.body, this.binding(row.person_id, row.sender, row.client_id)) });
    }
    const chatManualClosed = Object.fromEntries(channels.filter((row) => shown(row.person_id)).map((row) => [row.person_id, Boolean(row.closed)]));
    const chatClosed = { ...chatManualClosed };
    const chatSchedules = {};
    for (const schedule of schedules) {
      const id = schedule.person_id;
      if (!shown(id)) continue;
      chatSchedules[id] = { day: schedule.day, from: schedule.from_time, to: schedule.to_time };
      chatClosed[id] = Boolean(chatManualClosed[id] || !this.scheduleAllows(schedule, now, timezone));
    }
    return { chatClosed, chatManualClosed, chatSchedules, chatMessages, urgent };
  }
}

module.exports = { FamilyCommunication };
