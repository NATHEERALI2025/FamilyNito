'use strict';

const { normalizeMac } = require('./gateway.cjs');

const HOLD_MS = 90_000;
const MAX_SNAPSHOT_AGE_MS = 45_000;
const MAX_SNAPSHOT_GAP_MS = 45_000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_EVENTS = 1000;
const MAX_DEVICES = 4096;

function positive(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function indexedTargets(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_DEVICES) return null;
  const targets = new Map();
  const addresses = new Set();
  for (const row of rows) {
    const mac = normalizeMac(row?.mac);
    if (!mac || !positive(row.id) || !positive(row.assignmentVersion) || targets.has(row.id) || addresses.has(mac)) return null;
    targets.set(row.id, { assignmentVersion: row.assignmentVersion, mac });
    addresses.add(mac);
  }
  return targets;
}

function associationSet(macs) {
  if (!Array.isArray(macs) || macs.length > MAX_DEVICES) return null;
  const associations = new Set();
  for (const value of macs) {
    const mac = normalizeMac(value);
    if (!mac) return null;
    associations.add(mac);
  }
  return associations;
}

class WifiPresence {
  constructor(db, { holdMs = HOLD_MS, maxSnapshotAgeMs = MAX_SNAPSHOT_AGE_MS, maxSnapshotGapMs = MAX_SNAPSHOT_GAP_MS } = {}) {
    this.holdMs = holdMs;
    this.maxSnapshotAgeMs = maxSnapshotAgeMs;
    this.maxSnapshotGapMs = maxSnapshotGapMs;
    this.latestCapture = null;
    this.tracks = new Map();
    db.exec(`
      CREATE TABLE IF NOT EXISTS wifi_presence_events (
        id INTEGER PRIMARY KEY,
        device_id INTEGER NOT NULL,
        assignment_version INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        occurred_at INTEGER NOT NULL,
        UNIQUE(device_id, assignment_version, started_at)
      );
      CREATE INDEX IF NOT EXISTS wifi_presence_by_time ON wifi_presence_events(occurred_at);
    `);
    this.insertEvent = db.prepare(`INSERT INTO wifi_presence_events(device_id, assignment_version, started_at, occurred_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(device_id, assignment_version, started_at) DO NOTHING`);
    this.queryEvents = db.prepare(`SELECT device_id AS deviceId, assignment_version AS assignmentVersion,
      started_at AS startedAt, occurred_at AS occurredAt FROM wifi_presence_events
      ORDER BY occurred_at DESC, id DESC LIMIT ?`);
    this.pruneOld = db.prepare('DELETE FROM wifi_presence_events WHERE occurred_at <= ?');
    this.pruneExcess = db.prepare(`DELETE FROM wifi_presence_events WHERE id IN (
      SELECT id FROM wifi_presence_events ORDER BY occurred_at DESC, id DESC LIMIT -1 OFFSET ?)`);
    this.deleteEvents = db.prepare('DELETE FROM wifi_presence_events');
  }

  clearTracking() {
    this.tracks.clear();
  }

  forget(deviceId) {
    this.tracks.delete(deviceId);
  }

  erase() {
    this.clearTracking();
    return this.deleteEvents.run().changes;
  }

  expire(now = Date.now()) {
    this.pruneOld.run(now - RETENTION_MS);
  }

  list(limit = 100, now = Date.now()) {
    this.expire(now);
    const bounded = positive(limit) ? Math.min(limit, MAX_EVENTS) : 100;
    return this.queryEvents.all(bounded).map(row => ({ ...row }));
  }

  observe(snapshot, now = Date.now()) {
    this.expire(now);
    const capturedAt = snapshot?.capturedAt;
    if (snapshot?.confirmed !== true || !Number.isSafeInteger(capturedAt)
      || capturedAt < 0 || capturedAt > now || now - capturedAt > this.maxSnapshotAgeMs) {
      this.clearTracking();
      return [];
    }

    const targets = indexedTargets(snapshot.eligible);
    const associations = associationSet(snapshot.associatedMacs);
    if (!targets || !associations) {
      this.clearTracking();
      return [];
    }

    // Eligibility may end between two reads from the same router snapshot.
    for (const [id, track] of this.tracks) {
      const target = targets.get(id);
      if (track.assignmentVersion !== target?.assignmentVersion || track.mac !== target?.mac) this.forget(id);
    }
    if (this.latestCapture !== null && this.latestCapture > now) {
      this.clearTracking();
      this.latestCapture = null;
    }
    if (this.latestCapture !== null) {
      if (capturedAt <= this.latestCapture) return [];
      if (capturedAt - this.latestCapture > this.maxSnapshotGapMs) this.clearTracking();
    }
    this.latestCapture = capturedAt;

    const events = [];
    for (const [deviceId, target] of targets) {
      const track = this.tracks.get(deviceId);
      if (associations.has(target.mac)) {
        if (!track || track.startedAt !== null) this.tracks.set(deviceId, { ...target, startedAt: null, alerted: false });
      } else if (track && !track.alerted) {
        if (track.startedAt === null) track.startedAt = capturedAt;
        else if (capturedAt - track.startedAt >= this.holdMs) {
          const { assignmentVersion, startedAt } = track;
          const saved = this.insertEvent.run(deviceId, assignmentVersion, startedAt, capturedAt);
          track.alerted = true;
          if (saved.changes) events.push({ deviceId, assignmentVersion, startedAt, occurredAt: capturedAt });
        }
      }
    }
    if (events.length) this.pruneExcess.run(MAX_EVENTS);
    return events;
  }
}

module.exports = { WifiPresence };
