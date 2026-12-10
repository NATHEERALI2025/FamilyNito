'use strict';

const assert = require('node:assert/strict');
const { createHash, createHmac, scryptSync } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const vm = require('node:vm');
const { Access } = require('./access.cjs');

const NOW = 1_700_000_040_000;
const STEP = 30_000;
const PASSWORD = 'original-test-owner-secret';
const DELEGATE_PASSWORD = 'separate-test-delegate-secret';
const REPLACEMENT = 'new-test-owner-password';
const STORAGE_KEY = Buffer.alloc(32, 17);
const STATE = {
  people: [{ id: 4, adult: true }, { id: 5, adult: false }, { id: 6, adult: true }],
  devices: [{ id: 10, p: 5, assignmentVersion: 1, verified: true }],
};

function codeAt(secret, time) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
  const rawKey = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.from(Math.floor(time / STEP).toString(16).padStart(16, '0'), 'hex');
  const hash = createHmac('sha1', rawKey).update(counter).digest();
  const offset = hash.at(-1) % 16;
  const number = [hash[offset] % 128, ...hash.subarray(offset + 1, offset + 4)].reduce((sum, octet) => sum * 256 + octet, 0);
  return String(number % 1_000_000).padStart(6, '0');
}

function invalidCode(secret, now) {
  const valid = new Set([-STEP, 0, STEP].map((offset) => codeAt(secret, now + offset)));
  return ['111111', '222222', '333333', '444444'].find((value) => !valid.has(value));
}

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const access = new Access(db, PASSWORD, STORAGE_KEY);
  const owner = access.login(PASSWORD, NOW);
  return { db, access, owner };
}

function enable(access, token, now = NOW) {
  const enrollment = access.beginMfa(PASSWORD, token, now);
  return { ...enrollment, ...access.confirmMfa(enrollment.challenge, codeAt(enrollment.secret, now), token, now) };
}

function enrollDelegate(access, invite, now = NOW) {
  const pending = access.redeem(invite.code, STATE, now);
  const setup = access.beginDelegate(pending, DELEGATE_PASSWORD, STATE, now);
  return { pending, ...setup, ...access.confirmDelegate(pending, setup.challenge, codeAt(setup.secret, now), STATE, now) };
}

test('a legacy owner password remains usable and an old delegate session can only enroll', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE owner_secret(row INTEGER PRIMARY KEY, salt TEXT NOT NULL, verifier TEXT NOT NULL)');
  const salt = 'legacy-pre-mfa';
  db.prepare('INSERT INTO owner_secret VALUES(1,?,?)').run(salt, scryptSync(PASSWORD, salt, 64).toString('hex'));
  const access = new Access(db, undefined, STORAGE_KEY);
  assert.equal(access.hasOwner(), true);
  assert.equal(access.session(access.login(PASSWORD, NOW), STATE, NOW).role, 'owner');
  assert.deepEqual(access.mfaStatus(), { enabled: false, recoveryRemaining: 0 });
  const invite = access.createInvite('delegate', { personId: 4, role: 'limited', days: 7, adult: true }, STATE, NOW);
  const delegate = access.redeem(invite.code, STATE, NOW);
  db.prepare("UPDATE sessions SET role='delegate',rights='full' WHERE account_id LIKE 'delegate:%'").run();
  assert.deepEqual(access.session(delegate, STATE, NOW), { id: 'delegate:1', role: 'delegateEnrollment' });
  assert.equal(access.listGrants()[0].mfaReady, false);
  assert.throws(() => access.redeem(invite.code, STATE, NOW), { status: 401 });
  const setup = access.beginDelegate(delegate, DELEGATE_PASSWORD, STATE, NOW);
  const ready = access.confirmDelegate(delegate, setup.challenge, codeAt(setup.secret, NOW), STATE, NOW);
  assert.equal(access.session(delegate, STATE, NOW), null);
  assert.equal(access.session(ready.session, STATE, NOW).rights, 'limited');
  assert.equal(access.listGrants()[0].mfaReady, true);
});

test('full and limited delegates verify a separate password and single-use TOTP and keep their grant scopes', (t) => {
  const { db, access } = fixture(t);
  for (const [index, role] of ['full', 'limited'].entries()) {
    const personId = index === 0 ? 4 : 6;
    const invite = access.createInvite('delegate', { personId, scope: 5, role, days: 1, adult: true }, STATE, NOW);
    const pending = access.redeem(invite.code, STATE, NOW);
    assert.equal(access.session(pending, STATE, NOW).role, 'delegateEnrollment');
    assert.throws(() => access.beginDelegate(pending, 'short', STATE, NOW), { status: 400 });
    const setup = access.beginDelegate(pending, DELEGATE_PASSWORD, STATE, NOW);
    assert.match(setup.loginId, /^FND-(?:[A-Z2-7]{4}-){3}[A-Z2-7]{4}$/);
    assert.match(setup.otpAuthUrl, /issuer=FamilyNito/);
    assert.throws(() => access.delegateLogin(setup.loginId, DELEGATE_PASSWORD, codeAt(setup.secret, NOW), STATE, NOW), { status: 401 });
    assert.throws(() => access.confirmDelegate(pending, setup.challenge, invalidCode(setup.secret, NOW), STATE, NOW), { code: 'invalidMfa' });
    const enrolled = access.confirmDelegate(pending, setup.challenge, codeAt(setup.secret, NOW), STATE, NOW);
    assert.equal(enrolled.loginId, setup.loginId);
    assert.equal(access.session(pending, STATE, NOW), null);
    const authenticated = access.session(enrolled.session, STATE, NOW);
    assert.equal(authenticated.role, 'delegate');
    assert.equal(authenticated.rights, role);
    assert.equal(authenticated.personId, personId);
    assert.deepEqual(authenticated.scope, { personId: 5 });
    assert.equal(authenticated.loginId, setup.loginId);
    const record = db.prepare('SELECT encrypted,verifier FROM delegate_credentials WHERE login_id=?').get(setup.loginId);
    assert.ok(!record.encrypted.includes(setup.secret));
    assert.ok(!record.verifier.includes(DELEGATE_PASSWORD));
    assert.throws(() => access.delegateLogin(setup.loginId, PASSWORD, codeAt(setup.secret, NOW + STEP), STATE, NOW + STEP), { code: 'invalidPassword' });
    assert.throws(() => access.delegateLogin(setup.loginId, DELEGATE_PASSWORD, null, STATE, NOW + STEP), { code: 'mfaRequired' });
    assert.throws(() => access.delegateLogin(setup.loginId, DELEGATE_PASSWORD, codeAt(setup.secret, NOW), STATE, NOW), { code: 'invalidMfa' });
    const code = codeAt(setup.secret, NOW + STEP);
    const token = access.delegateLogin(setup.loginId.toLowerCase().replaceAll('-', ' '), DELEGATE_PASSWORD, code, STATE, NOW + STEP);
    assert.deepEqual(access.session(token, STATE, NOW + STEP), authenticated);
    assert.throws(() => access.delegateLogin(setup.loginId, DELEGATE_PASSWORD, code, STATE, NOW + STEP), { code: 'invalidMfa' });
  }
});

test('a delegate enrollment challenge belongs to its current cookie and expires without giving access', (t) => {
  const { db, access, owner } = fixture(t);
  const invite = access.createInvite('delegate', { personId: 4, role: 'full', days: 1, adult: true }, STATE, NOW);
  const first = access.redeem(invite.code, STATE, NOW);
  const second = access.newSession({ id: 'delegate:1', role: 'delegate', grantId: 1, personId: 4, rights: 'full' }, NOW);
  assert.throws(() => access.beginDelegate(owner, DELEGATE_PASSWORD, STATE, NOW), { status: 403 });
  assert.equal(access.session(first, STATE, NOW + 600_001), null);
  const setup = access.beginDelegate(second, DELEGATE_PASSWORD, STATE, NOW);
  assert.throws(() => access.confirmDelegate(first, setup.challenge, codeAt(setup.secret, NOW), STATE, NOW), { code: 'expiredMfaEnrollment' });
  const retried = access.beginDelegate(second, DELEGATE_PASSWORD, STATE, NOW);
  assert.throws(() => access.confirmDelegate(second, setup.challenge, codeAt(setup.secret, NOW), STATE, NOW), { code: 'expiredMfaEnrollment' });
  for (let i = 0; i < 6; i++) {
    assert.throws(() => access.confirmDelegate(second, retried.challenge, invalidCode(retried.secret, NOW), STATE, NOW), { code: 'invalidMfa' });
  }
  assert.throws(() => access.confirmDelegate(second, retried.challenge, codeAt(retried.secret, NOW), STATE, NOW), { code: 'expiredMfaEnrollment' });
  assert.equal(db.prepare('SELECT count(*) count FROM delegate_credentials').get().count, 0);
  assert.equal(access.session(second, STATE, NOW).role, 'delegateEnrollment');
});

test('revocation, expiry and removing the recipient or scope invalidate delegate login', (t) => {
  const { db, access } = fixture(t);
  const invite = access.createInvite('delegate', { personId: 4, scope: 5, role: 'full', days: 1, adult: true }, STATE, NOW);
  const delegate = enrollDelegate(access, invite);
  const code = codeAt(delegate.secret, NOW + STEP);
  const scopeRemoved = { ...STATE, people: STATE.people.filter(({ id }) => id !== 5) };
  const recipientRemoved = { ...STATE, people: STATE.people.filter(({ id }) => id !== 4) };
  for (const state of [scopeRemoved, recipientRemoved]) {
    assert.equal(access.session(delegate.session, state, NOW + STEP), null);
    assert.throws(() => access.delegateLogin(delegate.loginId, DELEGATE_PASSWORD, code, state, NOW + STEP), { status: 403 });
  }
  const afterExpiry = NOW + 86_400_000;
  assert.throws(() => access.delegateLogin(delegate.loginId, DELEGATE_PASSWORD, codeAt(delegate.secret, afterExpiry), STATE, afterExpiry), { status: 403 });
  access.revokeGrant(1, NOW + STEP);
  assert.equal(access.session(delegate.session, STATE, NOW + STEP), null);
  assert.throws(() => access.delegateLogin(delegate.loginId, DELEGATE_PASSWORD, code, STATE, NOW + STEP), { status: 401 });
  assert.equal(db.prepare('SELECT count(*) count FROM delegate_credentials').get().count, 0);
});

test('TOTP enrollment is session-bound, encrypted, rate-limited, and cannot replay a code', (t) => {
  const { db, access, owner } = fixture(t);
  const another = access.login(PASSWORD, NOW);
  const enrollment = access.beginMfa(PASSWORD, owner, NOW);
  const code = codeAt(enrollment.secret, NOW);
  assert.throws(() => access.confirmMfa(enrollment.challenge, code, another, NOW), { code: 'expiredMfaEnrollment' });
  assert.ok(!db.prepare('SELECT encrypted FROM mfa_enrollment').get().encrypted.includes(enrollment.secret));
  for (let i = 0; i < 6; i++) {
    assert.throws(() => access.confirmMfa(enrollment.challenge, invalidCode(enrollment.secret, NOW), owner, NOW), { code: 'invalidMfa' });
  }
  assert.throws(() => access.confirmMfa(enrollment.challenge, code, owner, NOW), { code: 'expiredMfaEnrollment' });
  const expired = access.beginMfa(PASSWORD, owner, NOW);
  assert.throws(() => access.confirmMfa(expired.challenge, codeAt(expired.secret, NOW + 600_000), owner, NOW + 600_000),
    { code: 'expiredMfaEnrollment' });
  const active = enable(access, owner);
  assert.equal(active.recoveryCodes.length, 8);
  assert.ok(!db.prepare('SELECT encrypted FROM owner_mfa').get().encrypted.includes(active.secret));
  assert.ok(!db.prepare('SELECT code_hash FROM recovery_codes').all().some((row) => active.recoveryCodes.includes(row.code_hash)));
  assert.equal(access.session(another, STATE, NOW), null);
  assert.equal(access.session(owner, STATE, NOW).role, 'owner');
  assert.throws(() => access.login(PASSWORD, NOW), { code: 'mfaRequired' });
  assert.throws(() => access.login(PASSWORD, NOW, codeAt(active.secret, NOW)), { code: 'invalidMfa' });
  const arabic = codeAt(active.secret, NOW + STEP).replace(/\d/g, (digit) => String.fromCharCode(0x0660 + Number(digit)));
  assert.equal(access.session(access.login(PASSWORD, NOW + STEP, arabic), STATE, NOW + STEP).role, 'owner');
  assert.throws(() => access.login(PASSWORD, NOW + STEP, arabic), { code: 'invalidMfa' });
});

test('owner mobile pairing and privileged confirmation enforce the same one-time factor', (t) => {
  const { access, owner } = fixture(t);
  const unverified = access.createInvite('owner', {}, STATE, NOW);
  const active = enable(access, owner);
  assert.throws(() => access.redeem(unverified.code, STATE, NOW, codeAt(active.secret, NOW)), { status: 401 });
  const invite = access.createInvite('owner', {}, STATE, NOW + STEP);
  assert.throws(() => access.redeem(invite.code, STATE, NOW + STEP), { code: 'mfaRequired' });
  const code = codeAt(active.secret, NOW + STEP);
  const paired = access.redeem(invite.code, STATE, NOW + STEP, code);
  assert.throws(() => access.confirmOwner(PASSWORD, code, NOW + STEP), { code: 'invalidMfa' });
  const retryAt = NOW + STEP * 2;
  const retry = access.createInvite('owner', {}, STATE, retryAt);
  for (let index = 0; index < 5; index++) {
    assert.throws(() => access.redeem(retry.code, STATE, retryAt, invalidCode(active.secret, retryAt)), { code: 'invalidMfa' });
  }
  assert.throws(() => access.redeem(retry.code, STATE, retryAt, codeAt(active.secret, retryAt)), { status: 401 });
  access.confirmOwner(PASSWORD, codeAt(active.secret, NOW + STEP * 2), NOW + STEP * 2);
  access.disableMfa(PASSWORD, codeAt(active.secret, NOW + STEP * 3), owner, NOW + STEP * 3);
  assert.equal(access.mfaStatus().enabled, false);
  assert.equal(access.session(paired, STATE, NOW + STEP * 3), null);
});

test('owner mobile codes use five digits, expire in five minutes and are replaced by a new code', (t) => {
  const { access } = fixture(t);
  const first = access.createInvite('owner', {}, STATE, NOW);
  assert.match(first.code, /^[0-9]{5}$/);
  assert.equal(first.expiresAt, NOW + 5 * 60_000);
  assert.throws(() => access.redeem(first.code, STATE, first.expiresAt), { status: 401 });

  const now = first.expiresAt + STEP;
  const replaced = access.createInvite('owner', {}, STATE, now);
  const current = access.createInvite('owner', {}, STATE, now);
  assert.notEqual(current.code, replaced.code);
  const wrong = Array.from({ length: 4 }, (_, digit) => String(digit).padStart(5, '0'))
    .filter((code) => code !== current.code)
    .slice(0, 3);
  for (const code of [replaced.code, ...wrong]) {
    assert.throws(() => access.redeem(code, STATE, now), { status: 401 });
  }
  const arabic = current.code.replace(/[0-9]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]);
  const token = access.redeem(arabic, STATE, now);
  assert.equal(access.session(token, STATE, now).role, 'owner');
  assert.throws(() => access.redeem(current.code, STATE, now), { status: 401 });

  const child = access.createInvite('child', { deviceId: 10 }, STATE, now);
  const delegate = access.createInvite('delegate', { personId: 4, role: 'limited', days: 7, adult: true }, STATE, now);
  for (const invite of [child, delegate]) {
    assert.match(invite.code, /^[A-Za-z0-9_-]{19}$/);
    assert.equal(invite.expiresAt, now + 10 * 60_000);
  }
  assert.equal(access.session(access.redeem(child.code, STATE, now), STATE, now).role, 'child');
  assert.equal(access.session(access.redeem(delegate.code, STATE, now), STATE, now).role, 'delegateEnrollment');
});

test('five incorrect mobile codes exhaust the owner invite across database reopen', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'family-nito-owner-pairing-'));
  const filename = path.join(directory, 'household.sqlite');
  let db;
  try {
    db = new DatabaseSync(filename);
    const initial = new Access(db, PASSWORD, STORAGE_KEY);
    const invite = initial.createInvite('owner', {}, STATE, NOW);
    const wrongCodes = Array.from({ length: 6 }, (_, digit) => String(digit).padStart(5, '0'))
      .filter((code) => code !== invite.code)
      .slice(0, 5);
    for (const wrong of wrongCodes.slice(0, 4)) {
      assert.throws(() => initial.redeem(wrong, STATE, NOW), { status: 401 });
    }
    db.close();
    db = undefined;

    db = new DatabaseSync(filename);
    const restarted = new Access(db, undefined, STORAGE_KEY);
    assert.throws(() => restarted.redeem(wrongCodes[4], STATE, NOW), { status: 401 });
    assert.throws(() => restarted.redeem(invite.code, STATE, NOW), { status: 401 });
    assert.equal(restarted.session(restarted.login(PASSWORD, NOW), STATE, NOW).role, 'owner');
    const refreshed = restarted.createInvite('owner', {}, STATE, NOW);
    assert.equal(restarted.session(restarted.redeem(refreshed.code, STATE, NOW), STATE, NOW).role, 'owner');
  } finally {
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('an outstanding long owner invite from V8 still works before its original expiry', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE invites (
    code_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, person_id INTEGER, device_id INTEGER,
    assignment_version INTEGER, grant_id INTEGER, expires_at INTEGER NOT NULL, accepted_at INTEGER)`);
  const code = 'legacy-owner-token1';
  const pending = 'legacy-owner-token2';
  const oldInvite = db.prepare("INSERT INTO invites(code_hash,kind,expires_at) VALUES(?,'owner',?)");
  for (const legacy of [code, pending]) {
    oldInvite.run(createHash('sha256').update(legacy).digest('hex'), NOW + 10 * 60_000);
  }
  const upgraded = new Access(db, PASSWORD, STORAGE_KEY);
  const elapsed = NOW + 9 * 60_000;
  assert.equal(upgraded.session(upgraded.redeem(code, STATE, elapsed), STATE, elapsed).role, 'owner');
  assert.throws(() => upgraded.redeem(code, STATE, elapsed), { status: 401 });
  upgraded.createInvite('owner', {}, STATE, elapsed);
  assert.throws(() => upgraded.redeem(pending, STATE, elapsed), { status: 401 });
});

test('recovery replaces the password and invalidates all sessions, grants, invites and old codes', (t) => {
  const { access, owner } = fixture(t);
  const active = enable(access, owner);
  const childInvite = access.createInvite('child', { deviceId: 10 }, STATE, NOW);
  const child = access.redeem(childInvite.code, STATE, NOW);
  const grantInvite = access.createInvite('delegate', { personId: 4, adult: true, role: 'full', days: 1 }, STATE, NOW);
  const delegate = enrollDelegate(access, grantInvite);
  const outstanding = access.createInvite('owner', {}, STATE, NOW);
  assert.throws(() => access.recover(active.recoveryCodes[0], 'short', NOW), { status: 400 });
  access.recover(active.recoveryCodes[0].toLowerCase(), REPLACEMENT, NOW);
  for (const token of [owner, child, delegate.session]) assert.equal(access.session(token, STATE, NOW), null);
  assert.throws(() => access.delegateLogin(delegate.loginId, DELEGATE_PASSWORD, codeAt(delegate.secret, NOW + STEP), STATE, NOW + STEP), { status: 401 });
  assert.throws(() => access.redeem(outstanding.code, STATE, NOW), { status: 401 });
  assert.equal(access.listGrants()[0].revoked, true);
  assert.throws(() => access.login(PASSWORD, NOW), { status: 401 });
  assert.throws(() => access.recover(active.recoveryCodes[0], 'cannot-reuse-this-secret', NOW), { status: 401 });
  assert.throws(() => access.recover(active.recoveryCodes[1], 'cannot-reuse-others-either', NOW), { status: 401 });
  assert.deepEqual(access.mfaStatus(), { enabled: false, recoveryRemaining: 0 });
  const newSession = access.login(REPLACEMENT, NOW);
  assert.throws(() => access.regenerateRecoveryCodes(PASSWORD, undefined, newSession, NOW), { status: 401 });
  assert.equal(access.regenerateRecoveryCodes(REPLACEMENT, undefined, newSession, NOW).recoveryCodes.length, 8);
});

test('a mismatched vault key cannot authenticate with the stored TOTP secret', (t) => {
  const { db, access, owner } = fixture(t);
  const active = enable(access, owner);
  const incorrectVault = new Access(db, undefined, Buffer.alloc(32, 99));
  assert.throws(() => incorrectVault.login(PASSWORD, NOW + STEP, codeAt(active.secret, NOW + STEP)), { status: 503 });
  incorrectVault.recover(active.recoveryCodes[0], REPLACEMENT, NOW + STEP);
  assert.equal(access.session(access.login(REPLACEMENT, NOW + STEP), STATE, NOW + STEP).role, 'owner');
});

test('removing a person revokes only related scopes, sessions and pending invites', (t) => {
  const { access, owner } = fixture(t);
  const relatedInvite = access.createInvite('delegate', { personId: 4, scope: 5, role: 'full', days: 7, adult: true }, STATE, NOW);
  const unrelatedInvite = access.createInvite('delegate', { personId: 6, scope: 'all', role: 'limited', days: 7, adult: true }, STATE, NOW);
  const pending = access.createInvite('child', { deviceId: 10 }, STATE, NOW);
  const related = enrollDelegate(access, relatedInvite);
  const unrelated = enrollDelegate(access, unrelatedInvite);
  access.revokeDeletedPerson(5, [10], NOW);
  assert.equal(access.session(related.session, STATE, NOW), null);
  assert.equal(access.session(unrelated.session, STATE, NOW).role, 'delegate');
  assert.equal(access.session(owner, STATE, NOW).role, 'owner');
  assert.throws(() => access.redeem(pending.code, STATE, NOW), { status: 401 });
});

test('the first-run page enables owner setup only on the computer', async () => {
  const elements = new Map();
  const submissions = new Map();
  const requests = [];
  let focused;
  let opened;
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, value: '', focus: () => { focused = id; }, reset() {},
      addEventListener(_event, handler) { submissions.set(id, handler); },
      querySelector() { return { disabled: false }; },
    });
    return elements.get(id);
  }
  function load(ownerSetup) {
    const page = vm.createContext({
      document: { body: { dataset: { ownerSetup } }, getElementById: element },
      location: { replace(target) { opened = target; } },
      fetch: async (target, options) => {
        requests.push([target, JSON.parse(options.body)]);
        return { ok: true, json: async () => ({ ok: true }) };
      },
    });
    vm.runInContext(readFileSync(path.join(__dirname, 'login.js'), 'utf8'), page);
  }

  load('remote');
  assert.equal(submissions.size, 0);
  assert.deepEqual(requests, []);

  load('local');
  assert.deepEqual([...submissions.keys()], ['owner-setup-form']);
  assert.equal(focused, 'owner-setup-password');
  element('owner-setup-password').value = PASSWORD;
  element('owner-setup-confirmation').value = PASSWORD;
  await submissions.get('owner-setup-form')({ preventDefault() {} });
  assert.deepEqual(requests, [['/api/owner/setup', { password: PASSWORD, confirmation: PASSWORD }]]);
  assert.equal(opened, '/');
});

test('the login page requests the authenticator code only when challenged and supports account recovery', async () => {
  const elements = new Map();
  const submits = new Map();
  let focused;
  let home;
  let reply;
  const outgoing = [];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, value: '', focus: () => { focused = id; },
      addEventListener(_event, handler) { submits.set(id, handler); },
      querySelector() { return { disabled: false }; }, reset() {},
    });
    return elements.get(id);
  }
  const page = vm.createContext({ document: { body: { dataset: {} }, getElementById: element }, location: { replace(page) { home = page; } },
    fetch: async (target, options) => {
      outgoing.push([target, JSON.parse(options.body)]);
      return { ok: !reply.code, json: async () => reply };
    } });
  vm.runInContext(readFileSync(path.join(__dirname, 'login.js'), 'utf8'), page);
  const submit = (name) => submits.get(name)({ preventDefault() {} });
  element('owner-password').value = PASSWORD;
  reply = { error: 'رمز المصادقة مطلوب.', code: 'mfaRequired' };
  await submit('owner-login');
  assert.deepEqual(outgoing[0], ['/api/login', { password: PASSWORD }]);
  assert.equal(element('owner-factor-group').hidden, false);
  assert.equal(focused, 'owner-factor');
  element('owner-factor').value = '123456';
  reply = { ok: true };
  await submit('owner-login');
  assert.deepEqual(outgoing[1], ['/api/login', { password: PASSWORD, factor: '123456' }]);
  assert.equal(home, '/');
  element('recovery-code').value = 'fixture-code';
  element('new-owner-password').value = REPLACEMENT;
  await submit('owner-recovery');
  assert.deepEqual(outgoing[2], ['/api/recover', { recoveryCode: 'fixture-code', newPassword: REPLACEMENT }]);
  assert.equal(element('owner-factor-group').hidden, true);
  assert.equal(focused, 'owner-password');
  page.location.hash = '#phone-pairing';
  element('invite-code').value = '12345';
  await submit('invite-login');
  assert.deepEqual(outgoing[3], ['/api/join', { code: '12345' }]);
  assert.equal(home, '/?view=mobile');
});

test('the enrollment page accepts independent credentials and shows the delegate login ID after verification', async () => {
  const nodes = new Map();
  const submissions = new Map();
  const forms = [{ hidden: false }, { hidden: false }];
  const actions = [];
  let opened;
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: true, value: '', focus() {}, reset() {},
      addEventListener(event, fn) { if (event === 'submit') submissions.set(id, fn); },
      querySelector() { return { disabled: false }; },
    });
    return nodes.get(id);
  }
  const loginId = 'FND-FIXT-UREA-CCOU-NTAA';
  const page = vm.createContext({ document: { body: { dataset: {} }, getElementById: node, querySelectorAll: () => forms },
    location: { replace(target) { opened = target; } },
    fetch: async (target, options) => {
      if (options.method === 'GET') return { ok: true, json: async () => ({ enrollment: true }) };
      actions.push([target, JSON.parse(options.body)]);
      let result = { ok: true };
      if (target.endsWith('/begin')) result = { challenge: 'test-challenge', secret: 'MFA-TEST-SECRET' };
      if (target.endsWith('/confirm')) result = { ok: true, loginId };
      return { ok: true, json: async () => result };
    } });
  vm.runInContext(readFileSync(path.join(__dirname, 'login.js'), 'utf8'), page);
  await vm.runInContext('showDelegateEnrollment()', page);
  assert.ok(forms.every((form) => form.hidden));
  assert.equal(node('delegate-enrollment').hidden, false);
  const submit = (form) => submissions.get(form)({ preventDefault() {} });
  node('delegate-new-password').value = DELEGATE_PASSWORD;
  await submit('delegate-begin');
  assert.deepEqual(actions[0], ['/api/delegate/enrollment/begin', { password: DELEGATE_PASSWORD }]);
  assert.equal(node('delegate-begin').hidden, true);
  assert.equal(node('delegate-confirm').hidden, false);
  assert.equal(node('delegate-secret').value, 'MFA-TEST-SECRET');
  node('delegate-enroll-factor').value = '123456';
  await submit('delegate-confirm');
  assert.deepEqual(actions[1], ['/api/delegate/enrollment/confirm', { challenge: 'test-challenge', factor: '123456' }]);
  assert.equal(node('delegate-secret').value, '');
  assert.equal(node('delegate-ready').hidden, false);
  assert.equal(node('delegate-ready-id').value, loginId);
  node('delegate-id').value = loginId;
  node('delegate-password').value = DELEGATE_PASSWORD;
  node('delegate-factor').value = '654321';
  await submit('delegate-login');
  assert.deepEqual(actions[2], ['/api/delegate/login', { loginId, password: DELEGATE_PASSWORD, factor: '654321' }]);
  assert.equal(opened, '/');
});
