'use strict';

const { createHash, ECDH } = require('node:crypto');
const { failure } = require('./access.cjs');

function endpointUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw failure(400, 'عنوان إشعارات المتصفح غير صالح.');
  let url;
  try { url = new URL(value); } catch { throw failure(400, 'عنوان إشعارات المتصفح غير صالح.'); }
  const host = url.hostname;
  const approved = host === 'fcm.googleapis.com' || host === 'updates.push.services.mozilla.com'
    || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com');
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || !approved || url.pathname === '/') {
    throw failure(400, 'خدمة الإشعارات هذه غير مدعومة.');
  }
  return url.href;
}

function key(value, bytes) {
  if (typeof value !== 'string' || !/^[\w-]+$/.test(value) || Buffer.from(value, 'base64url').length !== bytes) {
    throw failure(400, 'مفاتيح إشعارات المتصفح غير صالحة.');
  }
  return value;
}

function sessionDigest(token) {
  return createHash('sha256').update(token).digest('hex');
}

class Notifications {
  constructor(db, subject, implementation) {
    this.db = db;
    this.subject = subject;
    if (subject) this.webPush = implementation || require('web-push');
    db.exec(`
      CREATE TABLE IF NOT EXISTS notification_keys (id INTEGER PRIMARY KEY CHECK(id=1), pub TEXT NOT NULL, priv TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notification_subscriptions (
        endpoint TEXT PRIMARY KEY, account_id TEXT NOT NULL, session_hash TEXT NOT NULL,
        device_id INTEGER, assignment_version INTEGER, keys TEXT NOT NULL, updated_at INTEGER NOT NULL);
    `);
    if (!this.webPush) return;
    this.key = db.prepare('SELECT pub, priv FROM notification_keys WHERE id=1').get();
    if (!this.key) {
      const pair = this.webPush.generateVAPIDKeys();
      db.prepare('INSERT OR IGNORE INTO notification_keys VALUES(1, ?, ?)').run(pair.publicKey, pair.privateKey);
      this.key = db.prepare('SELECT pub, priv FROM notification_keys WHERE id=1').get();
    }
  }

  publicKey(actor) {
    return actor.role === 'owner' || actor.role === 'child' ? this.key?.pub : undefined;
  }

  subscribe(actor, token, subscription) {
    if (!this.publicKey(actor)) throw failure(403, 'الإشعارات غير متاحة لهذا الحساب أو العنوان.');
    const endpoint = endpointUrl(subscription?.endpoint);
    const keys = { p256dh: key(subscription?.keys?.p256dh, 65), auth: key(subscription?.keys?.auth, 16) };
    try { ECDH.convertKey(keys.p256dh, 'prime256v1', 'base64url', 'base64url'); }
    catch { throw failure(400, 'مفاتيح إشعارات المتصفح غير صالحة.'); }
    const existing = this.db.prepare('SELECT account_id FROM notification_subscriptions WHERE endpoint=?').get(endpoint);
    if (existing && existing.account_id !== actor.id) throw failure(409, 'ألغِ اشتراك الإشعارات السابق من المتصفح أولًا.');
    const count = this.db.prepare('SELECT COUNT(*) count FROM notification_subscriptions WHERE account_id=?').get(actor.id).count;
    if (!existing && count >= 8) throw failure(409, 'بلغ الحساب الحد الأقصى لاشتراكات الإشعارات.');
    this.db.prepare(`INSERT INTO notification_subscriptions VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET session_hash=excluded.session_hash, keys=excluded.keys,
      assignment_version=excluded.assignment_version, updated_at=excluded.updated_at`)
      .run(endpoint, actor.id, sessionDigest(token), actor.deviceId ?? null, actor.assignmentVersion ?? null, JSON.stringify(keys), Date.now());
  }

  unsubscribe(actor, endpoint) {
    this.db.prepare('DELETE FROM notification_subscriptions WHERE endpoint=? AND account_id=?').run(endpointUrl(endpoint), actor.id);
  }

  removeSession(token) {
    if (typeof token === 'string') this.db.prepare('DELETE FROM notification_subscriptions WHERE session_hash=?').run(sessionDigest(token));
  }

  releaseDevice(deviceId) {
    this.db.prepare('DELETE FROM notification_subscriptions WHERE device_id=?').run(deviceId);
  }

  clearAll() {
    this.db.prepare('DELETE FROM notification_subscriptions').run();
  }

  pruneSessions() {
    this.db.prepare('DELETE FROM notification_subscriptions WHERE session_hash NOT IN (SELECT token_hash FROM sessions)').run();
  }

  send(accountId, topic, message) {
    if (!this.key) return Promise.resolve();
    const targets = this.db.prepare('SELECT endpoint, keys FROM notification_subscriptions WHERE account_id=?').all(accountId);
    return Promise.allSettled(targets.map(async (target) => {
      try {
        await this.webPush.sendNotification({ endpoint: endpointUrl(target.endpoint), keys: JSON.parse(target.keys) },
          JSON.stringify({ topic, message }), {
            TTL: 600, urgency: topic === 'urgent' ? 'high' : 'normal', topic, timeout: 5000,
            contentEncoding: 'aes128gcm', vapidDetails: { subject: this.subject, publicKey: this.key.pub, privateKey: this.key.priv },
          });
      } catch (error) {
        if ([404, 410].includes(error?.statusCode)) this.db.prepare('DELETE FROM notification_subscriptions WHERE endpoint=?').run(target.endpoint);
      }
    }));
  }
}

module.exports = { Notifications, endpointUrl };
