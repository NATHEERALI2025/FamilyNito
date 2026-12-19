'use strict';
// التحديث التلقائي: يقرأ latest.json من GitHub يوميًا، وعند وجود إصدار أحدث ينزّل ملف التحديث الموقّع
// (.fnupdate)، يتحقق من بصمته وتوقيعه بمفتاح الإصدار المثبّت في البرنامج، ثم يشغّل المثبّت الذي يعيد تشغيل البرنامج.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { verifyUpdate, compareVersions } = require('./update-package.cjs');

const DEFAULT_URL = 'https://raw.githubusercontent.com/NATHEERALI2025/FamilyNito/main/release/latest.json';
const DAY = 24 * 60 * 60 * 1000;
const RETRY = 6 * 60 * 60 * 1000;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_UPDATE_BYTES = 128 * 1024 * 1024 + 8192;
const VERSION = /^8\.(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})$/;
const SHA256 = /^[a-f0-9]{64}$/;

function validateManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('صيغة بيانات التحديث غير صالحة.');
  const { version, file, sha256, size, notes, publishedAt } = raw;
  if (typeof version !== 'string' || !VERSION.test(version)) throw new Error('رقم الإصدار في بيانات التحديث غير صالح.');
  if (typeof file !== 'string' || !/^https:\/\/[a-z0-9.-]+\/[\x21-\x7e]{1,500}$/i.test(file) || !file.endsWith('.fnupdate')) {
    throw new Error('رابط ملف التحديث غير صالح.');
  }
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) throw new Error('بصمة ملف التحديث غير صالحة.');
  if (!Number.isInteger(size) || size <= 0 || size > MAX_UPDATE_BYTES) throw new Error('حجم ملف التحديث غير صالح.');
  return {
    version, file, sha256: sha256.toLowerCase(), size,
    notes: typeof notes === 'string' ? notes.slice(0, 4000) : '',
    publishedAt: typeof publishedAt === 'string' ? publishedAt.slice(0, 40) : '',
  };
}

async function readLimited(response, limit, onProgress) {
  const declared = Number(response.headers?.get?.('content-length') || 0);
  if (declared > limit) throw new Error('الملف أكبر من الحجم المسموح.');
  const chunks = [];
  let total = 0;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) { await reader.cancel().catch(() => {}); throw new Error('الملف أكبر من الحجم المسموح.'); }
      chunks.push(Buffer.from(value));
      if (onProgress) onProgress(total);
    }
    return Buffer.concat(chunks);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > limit) throw new Error('الملف أكبر من الحجم المسموح.');
  if (onProgress) onProgress(buffer.length);
  return buffer;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PIECE = 2 * 1024 * 1024;

// تنزيل على قطع (Range) مع إعادة المحاولة: إن انقطع الإنترنت أو تباطأ يُكمل من حيث توقف بدل الفشل بعد دقائق طويلة.
async function downloadPieces({ fetchImpl, url, size, userAgent, onProgress, wait = sleep, pieceTimeout = 90000, attempts = 25, deadlineMs = 90 * 60 * 1000, now = Date.now }) {
  const started = now();
  const parts = [];
  let offset = 0;
  let failures = 0;
  while (offset < size) {
    const end = Math.min(size - 1, offset + PIECE - 1);
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(pieceTimeout), cache: 'no-store', headers: { 'user-agent': userAgent, range: `bytes=${offset}-${end}` } });
      if (response.status === 200 && offset === 0) {
        // الخادم تجاهل Range: نقرأ الملف كاملًا كما كان قبل.
        return await readLimited(response, Math.min(MAX_UPDATE_BYTES, size + 4096), onProgress);
      }
      if (response.status !== 206) {
        const problem = new Error(`تعذر تنزيل ملف التحديث (الحالة ${response.status}).`);
        if (response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status)) problem.fatal = true;
        throw problem;
      }
      const piece = await readLimited(response, end - offset + 1 + 16);
      if (piece.length !== end - offset + 1) throw new Error('وصلت قطعة ناقصة من التحديث.');
      parts.push(piece);
      offset += piece.length;
      failures = 0;
      if (onProgress) onProgress(offset);
    } catch (error) {
      if (error?.fatal) throw error;
      if (now() - started > deadlineMs) throw new Error('تعذر إكمال تنزيل التحديث: الاتصال بطيء أو منقطع. حاول لاحقًا.');
      failures += 1;
      if (failures >= attempts) throw new Error('انقطع الاتصال أثناء تنزيل التحديث ولم يعد. تأكد من الإنترنت وحاول مجددًا.');
      await wait(Math.min(20000, 2000 * failures));
    }
  }
  return Buffer.concat(parts);
}

function createUpdateChecker({ version, file, url = DEFAULT_URL, publicKey, fetchImpl = globalThis.fetch, now = Date.now,
  launch, tempDir = os.tmpdir(), launcher = path.join(__dirname, 'update-launcher.cjs'), onProgress = () => {}, downloadWait = sleep } = {}) {
  if (typeof version !== 'string' || !VERSION.test(version)) throw new Error('إصدار البرنامج الحالي غير صالح.');
  let state = { current: version, latest: null, available: false, notes: '', publishedAt: '', checkedAt: 0, error: '',
    status: 'idle', message: '', progress: 0 };
  let pending = null;
  let applying = null;
  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved && typeof saved === 'object' && saved.current === version && saved.manifest) {
        const manifest = validateManifest(saved.manifest);
        state = { ...state, ...describe(manifest), checkedAt: Number(saved.checkedAt) || 0 };
      }
    } catch { /* لا توجد نتيجة محفوظة بعد */ }
  }

  function describe(manifest) {
    const available = compareVersions(manifest.version, version) > 0;
    return { latest: manifest.version, available, notes: available ? manifest.notes : '', publishedAt: manifest.publishedAt, manifest };
  }

  function persist() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ current: version, checkedAt: state.checkedAt, manifest: state.manifest || null }));
    } catch { /* الحفظ اختياري */ }
  }

  function info() {
    const { manifest, ...visible } = state;
    return { ...visible, downloadUrl: manifest?.file || '', size: manifest?.size || 0 };
  }

  function due() {
    if (!state.checkedAt) return true;
    return now() - state.checkedAt >= (state.error ? RETRY : DAY);
  }

  async function check({ force = false } = {}) {
    if (!force && !due()) return info();
    if (pending) return pending;
    pending = (async () => {
      try {
        if (typeof fetchImpl !== 'function') throw new Error('لا يتوفر اتصال للتحقق من التحديثات.');
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000), cache: 'no-store',
          headers: { accept: 'application/json', 'user-agent': `FamilyNito/${version}` } });
        if (!response.ok) throw new Error(`خادم التحديثات ردّ بالحالة ${response.status}.`);
        const body = await readLimited(response, MAX_MANIFEST_BYTES);
        let raw;
        try { raw = JSON.parse(body.toString('utf8')); } catch { throw new Error('بيانات التحديث ليست JSON صالحًا.'); }
        const manifest = validateManifest(raw);
        state = { ...state, ...describe(manifest), checkedAt: now(), error: '' };
        if (state.status === 'failed') state = { ...state, status: 'idle', message: '' };
      } catch (error) {
        const reason = error?.name === 'TimeoutError' ? 'انتهت مهلة الاتصال بخادم التحديثات.'
          : /fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network/i.test(error?.message || '') ? 'تعذر الوصول إلى موقع GitHub — تحقق من اتصال الكمبيوتر بالإنترنت، وسيُعاد الفحص تلقائيًا.'
          : (error?.message || 'تعذر التحقق من التحديثات.');
        state = { ...state, checkedAt: now(), error: reason };
      }
      persist();
      return info();
    })().finally(() => { pending = null; });
    return pending;
  }

  const listeners = new Set();
  function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  function setStatus(status, message = '', progress = state.progress) {
    state = { ...state, status, message, progress };
    const snapshot = info();
    onProgress(snapshot);
    for (const listener of listeners) { try { listener(snapshot); } catch { /* مستمع اختياري */ } }
  }

  async function apply() {
    if (applying) return applying;
    applying = (async () => {
      try {
        if (!state.manifest || !state.available) throw new Error('لا يوجد تحديث متاح. اضغط «فحص التحديثات» أولًا.');
        const manifest = state.manifest;
        setStatus('downloading', `جارٍ تنزيل الإصدار ${manifest.version}…`, 0);
        let lastShown = -1;
        const bundle = await downloadPieces({ fetchImpl, url: manifest.file, size: manifest.size, userAgent: `FamilyNito/${version}`, wait: downloadWait, now, onProgress: (received) => {
          // التنزيل يمثّل 0–85٪ من الشريط، والتحقق والتثبيت الباقي.
          const percent = Math.min(85, Math.floor((received / Math.max(1, manifest.size)) * 85));
          if (percent === lastShown) return;
          lastShown = percent;
          setStatus('downloading', `جارٍ تنزيل الإصدار ${manifest.version}… ${Math.round(received / 1048576)} من ${Math.round(manifest.size / 1048576)} م.ب`, percent);
        } });
        setStatus('verifying', 'جارٍ التحقق من البصمة والتوقيع…', 90);
        if (bundle.length !== manifest.size) throw new Error('حجم الملف المنزَّل لا يطابق بيانات التحديث.');
        if (createHash('sha256').update(bundle).digest('hex') !== manifest.sha256) throw new Error('بصمة الملف المنزَّل لا تطابق بيانات التحديث.');
        const verified = verifyUpdate(bundle, publicKey, version);
        if (verified.version !== manifest.version) throw new Error('إصدار الملف الموقّع لا يطابق بيانات التحديث.');
        const directory = fs.mkdtempSync(path.join(tempDir, 'family-nito-update-'));
        const target = path.join(directory, `FamilyNito-V8-${manifest.version}.fnupdate`);
        fs.writeFileSync(target, bundle, { flag: 'wx' });
        setStatus('installing', `تم التحقق من الإصدار ${manifest.version}. جارٍ التثبيت وإعادة التشغيل…`, 100);
        const start = launch || ((args) => {
          const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: false });
          child.unref();
        });
        start([launcher, target]);
        return info();
      } catch (error) {
        setStatus('failed', error?.name === 'TimeoutError' ? 'انتهت مهلة تنزيل التحديث. حاول مجددًا.' : (error?.message || 'تعذر تطبيق التحديث.'), 0);
        return info();
      } finally { applying = null; }
    })();
    return applying;
  }

  return { check, apply, info, subscribe, validateManifest };
}

module.exports = { createUpdateChecker, downloadPieces, validateManifest, DEFAULT_URL };
