'use strict';

const { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt,
  scryptSync, timingSafeEqual } = require('node:crypto');

const SESSION_LIMIT = 12 * 60 * 60 * 1000;
const INVITE_LIMIT = 10 * 60 * 1000;
const OWNER_CODE_LIMIT = 5 * 60 * 1000;
const OWNER_CODE_ATTEMPTS = 5;
const DAY = 24 * 60 * 60 * 1000;
const HASH = /^[A-Za-z0-9_-]{16,128}$/;
const MFA_INTERVAL = 30_000;
const MFA_MAX_CONFIRM_ATTEMPTS = 6;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DELEGATE_ID = /^FND[A-Z2-7]{16}$/;

function failure(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function asciiDigits(value) {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15));
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function base32(bytes) {
  let pending = 0;
  let bits = 0;
  let result = '';
  for (const byte of bytes) {
    pending = (pending << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += BASE32[(pending >> bits) & 31];
    }
  }
  if (bits) result += BASE32[(pending << (5 - bits)) & 31];
  return result;
}

function totp(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const code = (mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}

function matchingStep(secret, supplied, now, lastUsed = -1) {
  if (typeof supplied !== 'string') return null;
  const digits = asciiDigits(supplied.trim());
  if (!/^\d{6}$/.test(digits)) return null;
  const value = Buffer.from(digits);
  const step = Math.floor(now / MFA_INTERVAL);
  for (const candidate of [step, step - 1, step + 1]) {
    if (candidate >= 0 && candidate > lastUsed && timingSafeEqual(value, Buffer.from(totp(secret, candidate)))) return candidate;
  }
  return null;
}

function recoveryDigest(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const material = value.toUpperCase().replace(/[\s-]/g, '');
  if (!/^FN[A-Z2-7]{24}$/.test(material)) return null;
  return digest(`FamilyNito recovery v1:${material}`);
}

function passwordFields(password) {
  const salt = randomBytes(24).toString('hex');
  return [salt, scryptSync(password, salt, 64).toString('hex')];
}

function validOwnerPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

function delegateId(value) {
  if (typeof value !== 'string' || value.length > 40) return null;
  const compact = value.toUpperCase().replace(/[\s-]/g, '');
  return DELEGATE_ID.test(compact) ? 'FND-' + compact.slice(3).match(/.{4}/g).join('-') : null;
}

function verifyDelegatePassword(password, record) {
  const badCredentials = () => failure(401, 'معرّف المفوّض أو كلمة مروره غير صحيحة.', 'invalidPassword');
  if (typeof password !== 'string' || password.length < 16 || password.length > 128) throw badCredentials();
  const check = scryptSync(password, record?.salt || 'FamilyNito delegate credential check', 64);
  const expected = record ? Buffer.from(record.verifier, 'hex') : Buffer.alloc(64);
  if (!timingSafeEqual(check, expected) || !record) throw badCredentials();
}

class Access {
  constructor(db, seedPassword, storageKey) {
    this.db = db;
    this.mfaKey = Buffer.isBuffer(storageKey) && storageKey.length === 32
      ? Buffer.from(hkdfSync('sha256', storageKey, Buffer.alloc(0), 'FamilyNito MFA key v1', 32)) : null;
    this.ownerCodeKey = this.mfaKey
      ? Buffer.from(hkdfSync('sha256', storageKey, Buffer.alloc(0), 'FamilyNito owner pairing code v1', 32)) : null;
    db.exec(`
      CREATE TABLE IF NOT EXISTS owner_secret (row INTEGER PRIMARY KEY CHECK(row=1), salt TEXT NOT NULL, verifier TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, role TEXT NOT NULL, rights TEXT,
        person_id INTEGER, device_id INTEGER, assignment_version INTEGER, grant_id INTEGER, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS grants (
        id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL, rights TEXT NOT NULL,
        expires_at INTEGER NOT NULL, accepted_at INTEGER, revoked_at INTEGER, scope TEXT, duration_days INTEGER);
      CREATE TABLE IF NOT EXISTS invites (
        code_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, person_id INTEGER, device_id INTEGER,
        assignment_version INTEGER, grant_id INTEGER, expires_at INTEGER NOT NULL, accepted_at INTEGER, attempts_left INTEGER);
      CREATE TABLE IF NOT EXISTS owner_mfa (
        row INTEGER PRIMARY KEY CHECK(row=1), encrypted TEXT NOT NULL, last_step INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mfa_enrollment (
        challenge_hash TEXT PRIMARY KEY, session_hash TEXT NOT NULL UNIQUE, encrypted TEXT NOT NULL,
        expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS recovery_codes (code_hash TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS delegate_credentials (
        grant_id INTEGER PRIMARY KEY, login_id TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, verifier TEXT NOT NULL,
        encrypted TEXT NOT NULL, last_step INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS delegate_enrollment (
        grant_id INTEGER PRIMARY KEY, session_hash TEXT NOT NULL, challenge_hash TEXT NOT NULL UNIQUE,
        login_id TEXT NOT NULL, salt TEXT NOT NULL, verifier TEXT NOT NULL, encrypted TEXT NOT NULL,
        expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    `);
    const grantColumns = db.prepare('PRAGMA table_info(grants)').all();
    if (!grantColumns.some((column) => column.name === 'scope')) db.exec('ALTER TABLE grants ADD COLUMN scope TEXT');
    if (!grantColumns.some((column) => column.name === 'duration_days')) db.exec('ALTER TABLE grants ADD COLUMN duration_days INTEGER');
    const inviteColumns = db.prepare('PRAGMA table_info(invites)').all();
    if (!inviteColumns.some((column) => column.name === 'attempts_left')) db.exec('ALTER TABLE invites ADD COLUMN attempts_left INTEGER');
    if (seedPassword !== undefined && !this.hasOwner()) {
      if (!validOwnerPassword(seedPassword)) {
        throw failure(503, 'يلزم تعيين كلمة مرور المالك قبل تشغيل FamilyNito للمرة الأولى.');
      }
      this.insertOwner(seedPassword);
    }
  }

  hasOwner() {
    return !!this.db.prepare('SELECT 1 FROM owner_secret WHERE row=1').get();
  }

  insertOwner(password) {
    this.db.prepare('INSERT INTO owner_secret VALUES(1, ?, ?) ON CONFLICT(row) DO NOTHING')
      .run(...passwordFields(password));
  }

  enrollOwner(password, confirmation, now = Date.now()) {
    return transaction(this.db, () => {
      if (this.hasOwner()) {
        throw failure(409, 'حساب المالك جاهز. حدّث الصفحة وسجّل الدخول.', 'ownerAlreadyConfigured');
      }
      if (!validOwnerPassword(password)) {
        throw failure(400, 'اختر كلمة مرور من 8 إلى 128 خانة. يمكن أن تكون أرقامًا فقط.', 'invalidPassword');
      }
      if (confirmation !== password) {
        throw failure(400, 'كلمتا المرور غير متطابقتين.', 'passwordMismatch');
      }
      this.insertOwner(password);
      return this.newSession({ role: 'owner', id: 'owner' }, now);
    });
  }

  newSession(account, now) {
    const token = randomBytes(32).toString('base64url');
    this.db.prepare(`INSERT INTO sessions
      (token_hash, account_id, role, rights, person_id, device_id, assignment_version, grant_id, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(digest(token), account.id, account.role, account.rights ?? null,
      account.personId ?? null, account.deviceId ?? null, account.assignmentVersion ?? null,
      account.grantId ?? null, Math.min(now + SESSION_LIMIT, account.expiresAt ?? Infinity));
    return token;
  }

  verifyPassword(password) {
    if (typeof password !== 'string' || password.length > 128 || !password) {
      throw failure(401, 'كلمة المرور غير صحيحة.', 'invalidPassword');
    }
    const record = this.db.prepare('SELECT salt, verifier FROM owner_secret WHERE row=1').get();
    if (!record || !timingSafeEqual(scryptSync(password, record.salt, 64), Buffer.from(record.verifier, 'hex'))) {
      throw failure(401, 'كلمة المرور غير صحيحة.', 'invalidPassword');
    }
  }

  login(password, now = Date.now(), factor) {
    return transaction(this.db, () => {
      this.verifyPassword(password);
      this.requireFactor(factor, now);
      return this.newSession({ role: 'owner', id: 'owner' }, now);
    });
  }

  confirmOwner(password, code, now = Date.now()) {
    return transaction(this.db, () => {
      this.verifyPassword(password);
      this.requireFactor(code, now);
    });
  }

  mfaStatus() {
    return {
      enabled: !!this.db.prepare('SELECT 1 FROM owner_mfa WHERE row=1').get(),
      recoveryRemaining: this.db.prepare('SELECT count(*) AS count FROM recovery_codes').get().count,
    };
  }

  requireOwnerSession(token, now) {
    const hash = typeof token === 'string' && HASH.test(token) ? digest(token) : null;
    if (!hash || !this.db.prepare("SELECT 1 FROM sessions WHERE token_hash=? AND role='owner' AND expires_at>?").get(hash, now)) {
      throw failure(403, 'إدارة المصادقة تخص حساب المالك.');
    }
    return hash;
  }

  requireMfaKey() {
    if (!this.mfaKey) throw failure(503, 'مفتاح حماية المصادقة غير متاح.');
    return this.mfaKey;
  }

  encryptSecret(value, label) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.requireMfaKey(), iv);
    cipher.setAAD(Buffer.from(label));
    const encrypted = Buffer.concat([cipher.update(value), cipher.final()]);
    return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
  }

  decryptSecret(value, label) {
    try {
      const [iv, tag, encrypted] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
      const decipher = createDecipheriv('aes-256-gcm', this.requireMfaKey(), iv);
      decipher.setAAD(Buffer.from(label));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]);
    } catch {
      throw failure(503, 'تعذر فتح إعداد المصادقة. يمكنك استخدام رمز استعادة محفوظ.');
    }
  }

  requireFactor(code, now) {
    const owner = this.db.prepare('SELECT encrypted, last_step FROM owner_mfa WHERE row=1').get();
    if (!owner) return;
    if (typeof code !== 'string' || !code.trim()) throw failure(401, 'أدخل رمز تطبيق المصادقة.', 'mfaRequired');
    const step = matchingStep(this.decryptSecret(owner.encrypted, 'owner'), code, now, owner.last_step);
    if (step === null) throw failure(401, 'الرمز غير صالح أو سبق استخدامه. انتظر رمزًا جديدًا.', 'invalidMfa');
    this.db.prepare('UPDATE owner_mfa SET last_step=? WHERE row=1').run(step);
  }

  beginMfa(password, token, now = Date.now()) {
    return transaction(this.db, () => {
      const sessionHash = this.requireOwnerSession(token, now);
      this.verifyPassword(password);
      if (this.mfaStatus().enabled) throw failure(409, 'المصادقة بخطوتين مفعّلة بالفعل.');
      const challenge = randomBytes(24).toString('base64url');
      const challengeHash = digest(challenge);
      const rawSecret = randomBytes(20);
      const secret = base32(rawSecret);
      this.db.prepare('DELETE FROM mfa_enrollment WHERE expires_at<=? OR session_hash=?').run(now, sessionHash);
      this.db.prepare('INSERT INTO mfa_enrollment(challenge_hash,session_hash,encrypted,expires_at) VALUES(?,?,?,?)')
        .run(challengeHash, sessionHash, this.encryptSecret(rawSecret, `enrollment:${challengeHash}`), now + INVITE_LIMIT);
      return { challenge, secret, otpAuthUrl: `otpauth://totp/FamilyNito:Owner?secret=${secret}&issuer=FamilyNito&algorithm=SHA1&digits=6&period=30` };
    });
  }

  confirmMfa(challenge, code, token, now = Date.now()) {
    const result = transaction(this.db, () => {
      const sessionHash = this.requireOwnerSession(token, now);
      if (this.mfaStatus().enabled) throw failure(409, 'المصادقة بخطوتين مفعّلة بالفعل.');
      const challengeHash = typeof challenge === 'string' && HASH.test(challenge) ? digest(challenge) : null;
      const record = this.db.prepare(`SELECT * FROM mfa_enrollment
        WHERE challenge_hash=? AND session_hash=? AND expires_at>? AND attempts<?`)
        .get(challengeHash, sessionHash, now, MFA_MAX_CONFIRM_ATTEMPTS);
      if (!record) throw failure(409, 'انتهت محاولة الإعداد. ابدأ إعداد المصادقة من جديد.', 'expiredMfaEnrollment');
      const secret = this.decryptSecret(record.encrypted, `enrollment:${challengeHash}`);
      const step = matchingStep(secret, code, now);
      if (step === null) {
        this.db.prepare('UPDATE mfa_enrollment SET attempts=attempts+1 WHERE challenge_hash=?').run(challengeHash);
        return null;
      }
      this.db.prepare('INSERT INTO owner_mfa VALUES(1, ?, ?)').run(this.encryptSecret(secret, 'owner'), step);
      this.db.prepare('DELETE FROM mfa_enrollment').run();
      this.invalidateOtherOwners(sessionHash);
      return { recoveryCodes: this.replaceRecoveryCodes() };
    });
    if (!result) throw failure(401, 'رمز تطبيق المصادقة غير صحيح.', 'invalidMfa');
    return result;
  }

  invalidateOtherOwners(sessionHash) {
    this.db.prepare("DELETE FROM sessions WHERE role='owner' AND token_hash<>?").run(sessionHash);
    this.db.prepare("DELETE FROM invites WHERE kind='owner'").run();
  }

  replaceRecoveryCodes() {
    const codes = Array.from({ length: 8 }, () => 'FN-' + base32(randomBytes(15)).match(/.{4}/g).join('-'));
    this.db.prepare('DELETE FROM recovery_codes').run();
    const insert = this.db.prepare('INSERT INTO recovery_codes VALUES(?)');
    for (const code of codes) insert.run(recoveryDigest(code));
    return codes;
  }

  regenerateRecoveryCodes(password, code, token, now = Date.now()) {
    return transaction(this.db, () => {
      this.requireOwnerSession(token, now);
      this.verifyPassword(password);
      this.requireFactor(code, now);
      return { recoveryCodes: this.replaceRecoveryCodes() };
    });
  }

  disableMfa(password, code, token, now = Date.now()) {
    return transaction(this.db, () => {
      const sessionHash = this.requireOwnerSession(token, now);
      this.verifyPassword(password);
      if (!this.mfaStatus().enabled) throw failure(409, 'المصادقة بخطوتين غير مفعّلة.');
      this.requireFactor(code, now);
      this.db.prepare('DELETE FROM owner_mfa').run();
      this.db.prepare('DELETE FROM mfa_enrollment').run();
      this.invalidateOtherOwners(sessionHash);
    });
  }

  recover(recoveryCode, newPassword, now = Date.now()) {
    if (!validOwnerPassword(newPassword)) {
      throw failure(400, 'اختر كلمة مرور جديدة من 8 إلى 128 خانة. يمكن أن تكون أرقامًا فقط.');
    }
    const hash = recoveryDigest(recoveryCode);
    return transaction(this.db, () => {
      if (!hash || !this.db.prepare('SELECT 1 FROM recovery_codes WHERE code_hash=?').get(hash)) {
        throw failure(401, 'رمز الاستعادة غير صالح أو سبق استخدامه.');
      }
      this.db.prepare('UPDATE owner_secret SET salt=?,verifier=? WHERE row=1').run(...passwordFields(newPassword));
      this.db.prepare('DELETE FROM recovery_codes').run();
      this.db.prepare('DELETE FROM owner_mfa').run();
      this.db.prepare('DELETE FROM mfa_enrollment').run();
      this.db.prepare('DELETE FROM sessions').run();
      this.db.prepare('DELETE FROM invites').run();
      this.db.prepare('DELETE FROM delegate_credentials').run();
      this.db.prepare('DELETE FROM delegate_enrollment').run();
      this.db.prepare('UPDATE grants SET revoked_at=? WHERE revoked_at IS NULL').run(now);
    });
  }

  activeGrant(id, state, now) {
    const grant = this.db.prepare('SELECT * FROM grants WHERE id=?').get(id);
    if (!grant || grant.revoked_at !== null || grant.expires_at <= now
      || !['full', 'limited'].includes(grant.rights)
      || !state.people.some((person) => person.id === grant.person_id && person.adult)) return null;
    const scope = grant.scope === 'all' ? 'all' : { personId: Number(grant.scope ?? grant.person_id) };
    if (scope !== 'all' && !state.people.some((person) => person.id === scope.personId)) return null;
    return { ...grant, scope };
  }

  delegateAccount(grant, role = 'delegate', expiresAt = grant.expires_at) {
    return { id: `delegate:${grant.id}`, role, personId: grant.person_id, rights: role === 'delegate' ? grant.rights : null,
      grantId: grant.id, expiresAt };
  }

  delegateSetupSession(token, state, now) {
    const actor = this.session(token, state, now);
    if (actor?.role !== 'delegateEnrollment') {
      throw failure(403, 'يلزم قبول دعوة تفويض صالحة أولًا.');
    }
    const hash = digest(token);
    return { hash, row: this.db.prepare('SELECT grant_id, expires_at FROM sessions WHERE token_hash=?').get(hash) };
  }

  beginDelegate(token, password, state, now = Date.now()) {
    if (typeof password !== 'string' || password.length < 16 || password.length > 128) {
      throw failure(400, 'اختر كلمة مرور خاصة بالمفوّض من 16 إلى 128 حرفًا.');
    }
    return transaction(this.db, () => {
      const { hash, row } = this.delegateSetupSession(token, state, now);
      const challenge = randomBytes(24).toString('base64url');
      const challengeHash = digest(challenge);
      const loginId = delegateId('FND' + base32(randomBytes(10)));
      const rawSecret = randomBytes(20);
      const secret = base32(rawSecret);
      const [salt, verifier] = passwordFields(password);
      this.db.prepare('DELETE FROM delegate_enrollment WHERE expires_at<=? OR grant_id=?').run(now, row.grant_id);
      this.db.prepare(`INSERT INTO delegate_enrollment(grant_id,session_hash,challenge_hash,login_id,salt,verifier,encrypted,expires_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(row.grant_id, hash, challengeHash, loginId, salt, verifier,
          this.encryptSecret(rawSecret, `delegate-enrollment:${challengeHash}`), Math.min(row.expires_at, now + INVITE_LIMIT));
      return { challenge, loginId, secret,
        otpAuthUrl: `otpauth://totp/FamilyNito:${encodeURIComponent(loginId)}?secret=${secret}&issuer=FamilyNito&algorithm=SHA1&digits=6&period=30` };
    });
  }

  confirmDelegate(token, challenge, factor, state, now = Date.now()) {
    const result = transaction(this.db, () => {
      const { hash, row } = this.delegateSetupSession(token, state, now);
      const challengeHash = typeof challenge === 'string' && HASH.test(challenge) ? digest(challenge) : null;
      const record = this.db.prepare(`SELECT * FROM delegate_enrollment
        WHERE grant_id=? AND session_hash=? AND challenge_hash=? AND expires_at>? AND attempts<?`)
        .get(row.grant_id, hash, challengeHash, now, MFA_MAX_CONFIRM_ATTEMPTS);
      if (!record) throw failure(409, 'انتهت محاولة الإعداد. ابدأ إعداد المصادقة من جديد.', 'expiredMfaEnrollment');
      let secret;
      try { secret = this.decryptSecret(record.encrypted, `delegate-enrollment:${challengeHash}`); }
      catch { throw failure(503, 'تعذر فتح إعداد مصادقة المفوّض. اطلب من المالك دعوة جديدة.'); }
      const step = matchingStep(secret, factor, now);
      if (step === null) {
        this.db.prepare('UPDATE delegate_enrollment SET attempts=attempts+1 WHERE grant_id=?').run(row.grant_id);
        return null;
      }
      const grant = this.activeGrant(row.grant_id, state, now);
      if (!grant) throw failure(403, 'لم يعد التفويض متاحًا.');
      this.db.prepare('INSERT INTO delegate_credentials VALUES (?,?,?,?,?,?)')
        .run(grant.id, record.login_id, record.salt, record.verifier, this.encryptSecret(secret, `delegate:${grant.id}`), step);
      this.db.prepare('DELETE FROM delegate_enrollment WHERE grant_id=?').run(grant.id);
      this.db.prepare('DELETE FROM sessions WHERE grant_id=?').run(grant.id);
      return { loginId: record.login_id, session: this.newSession(this.delegateAccount(grant), now) };
    });
    if (!result) throw failure(401, 'رمز تطبيق مصادقة المفوّض غير صحيح.', 'invalidMfa');
    return result;
  }

  delegateLogin(loginId, password, factor, state, now = Date.now()) {
    const canonical = delegateId(loginId);
    return transaction(this.db, () => {
      const record = this.db.prepare('SELECT * FROM delegate_credentials WHERE login_id=?').get(canonical);
      verifyDelegatePassword(password, record);
      const grant = this.activeGrant(record.grant_id, state, now);
      if (!grant || grant.accepted_at === null) throw failure(403, 'انتهى التفويض أو أُوقف. اطلب دعوة جديدة من المالك.');
      if (typeof factor !== 'string' || !factor.trim()) throw failure(401, 'أدخل رمز تطبيق مصادقة المفوّض.', 'mfaRequired');
      let secret;
      try { secret = this.decryptSecret(record.encrypted, `delegate:${grant.id}`); }
      catch { throw failure(503, 'تعذر فتح إعداد مصادقة المفوّض. اطلب من المالك دعوة جديدة.'); }
      const step = matchingStep(secret, factor, now, record.last_step);
      if (step === null) throw failure(401, 'الرمز غير صالح أو سبق استخدامه. انتظر رمزًا جديدًا.', 'invalidMfa');
      this.db.prepare('UPDATE delegate_credentials SET last_step=? WHERE grant_id=?').run(step, grant.id);
      return this.newSession(this.delegateAccount(grant), now);
    });
  }

  session(token, state, now = Date.now()) {
    if (typeof token !== 'string' || !HASH.test(token)) return null;
    const row = this.db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?').get(digest(token), now);
    if (!row) return null;
    if (row.role === 'child') {
      const device = state.devices.find((item) => item.id === row.device_id);
      if (!device || device.p !== row.person_id || device.assignmentVersion !== row.assignment_version) return null;
    }
    if (row.role === 'delegate' || row.role === 'delegateEnrollment') {
      const grant = this.activeGrant(row.grant_id, state, now);
      if (!grant || grant.accepted_at === null || row.person_id !== grant.person_id || row.account_id !== `delegate:${grant.id}`) return null;
      const credentials = this.db.prepare('SELECT login_id FROM delegate_credentials WHERE grant_id=?').get(grant.id);
      if (!credentials) return { id: row.account_id, role: 'delegateEnrollment' };
      if (row.role !== 'delegate') return null;
      return { id: row.account_id, role: 'delegate', rights: grant.rights, personId: grant.person_id, scope: grant.scope,
        loginId: credentials.login_id, deviceId: null, assignmentVersion: null };
    }
    return { id: row.account_id, role: row.role, rights: row.rights, personId: row.person_id,
      deviceId: row.device_id, assignmentVersion: row.assignment_version };
  }

  logout(token) {
    if (typeof token !== 'string' || !HASH.test(token)) return;
    const hash = digest(token);
    this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash);
    this.db.prepare('DELETE FROM delegate_enrollment WHERE session_hash=?').run(hash);
  }

  ownerCodeDigest(code) {
    if (!this.ownerCodeKey) throw failure(503, 'مفتاح حماية رمز جوال المالك غير متاح.');
    return createHmac('sha256', this.ownerCodeKey).update(code).digest('hex');
  }

  createOwnerCode(now) {
    const previous = this.db.prepare("SELECT code_hash FROM invites WHERE kind='owner' AND attempts_left IS NOT NULL").get();
    let code, hash;
    do {
      code = String(randomInt(100_000)).padStart(5, '0');
      hash = this.ownerCodeDigest(code);
    } while (hash === previous?.code_hash);
    const expiresAt = now + OWNER_CODE_LIMIT;
    this.db.prepare("DELETE FROM invites WHERE kind='owner' AND (accepted_at IS NULL OR attempts_left IS NOT NULL)").run();
    this.db.prepare("INSERT INTO invites(code_hash,kind,expires_at,attempts_left) VALUES(?,'owner',?,?)")
      .run(hash, expiresAt, OWNER_CODE_ATTEMPTS);
    return { code, expiresAt };
  }

  consumeOwnerCodeAttempt(now) {
    this.db.prepare(`UPDATE invites SET attempts_left=attempts_left-1 WHERE kind='owner'
      AND attempts_left>0 AND accepted_at IS NULL AND expires_at>?`).run(now);
  }

  createInvite(kind, fields, state, now = Date.now()) {
    const account = { kind };
    if (kind === 'child') {
      const device = state.devices.find((item) => item.id === fields.deviceId);
      if (!device?.verified || !device.p || (fields.personId !== undefined && device.p !== fields.personId)) {
        throw failure(409, 'حدّد جهازًا موثقًا ومسندًا إلى فرد أولًا.');
      }
      account.personId = device.p;
      account.deviceId = device.id;
      account.assignmentVersion = device.assignmentVersion;
    } else if (kind === 'delegate') {
      if (!['full', 'limited'].includes(fields.role) || ![1, 7, 30].includes(fields.days)
          || fields.adult !== true || !state.people.find((item) => item.id === fields.personId)?.adult) {
        throw failure(400, 'التفويض يتطلب فردًا بالغًا ونطاقًا ومدة صحيحة.');
      }
      account.personId = fields.personId;
      const scope = fields.scope ?? fields.personId;
      if (scope !== 'all' && !state.people.some((person) => person.id === Number(scope))) {
        throw failure(400, 'حدّد فردًا معروفًا لنطاق التفويض.');
      }
      account.scope = String(scope);
    } else if (kind !== 'owner') {
      throw failure(400, 'نوع الاقتران غير صالح.');
    }
    return transaction(this.db, () => {
      this.db.prepare('DELETE FROM invites WHERE expires_at<=? AND accepted_at IS NULL AND attempts_left IS NULL').run(now);
      if (kind === 'owner') return this.createOwnerCode(now);
      if (kind === 'delegate') {
        account.grantId = Number(this.db.prepare('INSERT INTO grants(person_id,rights,expires_at,scope,duration_days) VALUES(?,?,?,?,?)')
          .run(account.personId, fields.role, now + fields.days * DAY, account.scope, fields.days).lastInsertRowid);
      }
      const code = randomBytes(14).toString('base64url');
      const expiresAt = now + INVITE_LIMIT;
      this.db.prepare(`INSERT INTO invites(code_hash,kind,person_id,device_id,assignment_version,grant_id,expires_at)
        VALUES(?,?,?,?,?,?,?)`).run(digest(code), kind, account.personId ?? null, account.deviceId ?? null,
        account.assignmentVersion ?? null, account.grantId ?? null, expiresAt);
      return { code, expiresAt };
    });
  }

  redeem(code, state, now = Date.now(), factor) {
    const invalid = () => failure(401, 'رمز الاقتران غير صالح أو انتهت مدته. اطلب رمزًا جديدًا إذا لزم.');
    if (typeof code !== 'string' || code.length > 128) throw invalid();
    const digits = asciiDigits(code.trim());
    const short = /^\d{5}$/.test(digits);
    if (!short && !HASH.test(code)) throw invalid();
    const result = transaction(this.db, () => {
      const hash = short ? this.ownerCodeDigest(digits) : digest(code);
      const invite = this.db.prepare(`SELECT * FROM invites WHERE code_hash=? AND expires_at>?
        AND accepted_at IS NULL AND (attempts_left IS NULL OR attempts_left>0)`).get(hash, now);
      if (!invite) {
        if (short) this.consumeOwnerCodeAttempt(now);
        return null;
      }
      const account = { role: invite.kind, id: 'owner' };
      if (invite.kind === 'owner') {
        try { this.requireFactor(factor, now); }
        catch (error) {
          if (!short || error.code !== 'invalidMfa') throw error;
          this.consumeOwnerCodeAttempt(now);
          return error;
        }
      }
      if (invite.kind === 'child') {
        const device = state.devices.find((item) => item.id === invite.device_id);
        if (!device?.verified || device.p !== invite.person_id || device.assignmentVersion !== invite.assignment_version) {
          throw failure(409, 'تغيّر إسناد الجهاز. اطلب اقترانًا جديدًا.');
        }
        Object.assign(account, { id: `child:${device.id}`, personId: device.p, deviceId: device.id,
          assignmentVersion: device.assignmentVersion });
      } else if (invite.kind === 'delegate') {
        const grant = this.activeGrant(invite.grant_id, state, now);
        if (!grant || grant.accepted_at !== null) throw failure(401, 'التفويض غير متاح.');
        Object.assign(account, this.delegateAccount(grant, 'delegateEnrollment', Math.min(now + INVITE_LIMIT, grant.expires_at)));
        this.db.prepare('UPDATE grants SET accepted_at=? WHERE id=?').run(now, grant.id);
      }
      this.db.prepare('UPDATE invites SET accepted_at=? WHERE code_hash=?').run(now, hash);
      return this.newSession(account, now);
    });
    // Commit a failed short-code attempt before reporting it to the caller.
    if (result instanceof Error) throw result;
    if (!result) throw invalid();
    return result;
  }

  listGrants() {
    return this.db.prepare(`SELECT grants.*, delegate_credentials.grant_id AS verified_grant FROM grants
      LEFT JOIN delegate_credentials ON delegate_credentials.grant_id=grants.id ORDER BY grants.id DESC`).all().map((row) => ({
      id: row.id, p: row.person_id, role: row.rights, end: row.expires_at,
      acceptedAt: row.accepted_at, revoked: row.revoked_at !== null, days: row.duration_days,
      scope: row.scope === 'all' ? 'all' : Number(row.scope ?? row.person_id),
      mfaReady: row.verified_grant !== null,
    }));
  }

  revokeGrant(id, now = Date.now()) {
    if (!Number.isSafeInteger(id) || id < 1) throw failure(400, 'رقم التفويض غير صالح.');
    return transaction(this.db, () => {
      const updated = this.db.prepare('UPDATE grants SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(now, id);
      if (!updated.changes) throw failure(404, 'التفويض غير موجود أو ملغى.');
      this.db.prepare('DELETE FROM sessions WHERE grant_id=?').run(id);
      this.db.prepare('DELETE FROM invites WHERE grant_id=?').run(id);
      this.db.prepare('DELETE FROM delegate_enrollment WHERE grant_id=?').run(id);
      this.db.prepare('DELETE FROM delegate_credentials WHERE grant_id=?').run(id);
    });
  }

  revokeDeletedPerson(id, movedDeviceIds, now = Date.now()) {
    if (!Number.isSafeInteger(id) || id < 1 || !Array.isArray(movedDeviceIds)
      || movedDeviceIds.some((deviceId) => !Number.isSafeInteger(deviceId) || deviceId < 1)) {
      throw failure(400, 'بيانات نقل الأجهزة غير صالحة.');
    }
    return transaction(this.db, () => {
      const scope = String(id);
      const relatedGrants = 'SELECT id FROM grants WHERE person_id=? OR scope=?';
      this.db.prepare('UPDATE grants SET revoked_at=? WHERE revoked_at IS NULL AND (person_id=? OR scope=?)')
        .run(now, id, scope);
      this.db.prepare(`DELETE FROM sessions WHERE person_id=? OR grant_id IN (${relatedGrants})`).run(id, id, scope);
      this.db.prepare(`DELETE FROM invites WHERE person_id=? OR grant_id IN (${relatedGrants})`).run(id, id, scope);
      this.db.prepare(`DELETE FROM delegate_enrollment WHERE grant_id IN (${relatedGrants})`).run(id, scope);
      this.db.prepare(`DELETE FROM delegate_credentials WHERE grant_id IN (${relatedGrants})`).run(id, scope);
      const sessions = this.db.prepare('DELETE FROM sessions WHERE device_id=?');
      const invites = this.db.prepare('DELETE FROM invites WHERE device_id=?');
      for (const deviceId of new Set(movedDeviceIds)) {
        sessions.run(deviceId);
        invites.run(deviceId);
      }
    });
  }
}

module.exports = { Access, failure, transaction, SESSION_LIMIT };
