'use strict';

// المساعد الذكي 🆘: يرسل سؤال المالك وتقرير الفحص (بلا كلمات مرور) وصورة يختارها هو إلى خادم المساعد،
// والخادم وحده يحمل مفتاح الذكاء الاصطناعي. الجواب قد يقترح إجراءات من قائمة آمنة ثابتة فقط،
// ولا يُنفَّذ أي إجراء إلا عندما يضغط المالك زره بنفسه.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SAFE_ACTIONS = new Map([
  ['router-diagnose', 'تشغيل فحص وإصلاح الربط'],
  ['network-refresh', 'إعادة الاتصال بالراوتر'],
  ['rw-open', 'فتح معالج ربط الراوتر'],
  ['dns-guide-open', 'فتح دليل الفلترة لأي راوتر'],
  ['hotspot-filter-refresh', 'تحديث حالة الفلترة'],
  ['health-open', 'فتح فحص التشغيل الدائم'],
  ['update-apply', 'تحديث البرنامج الآن'],
]);
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE = 1_500_000;

function readConfig(directory = __dirname, env = process.env) {
  if (env.FAMILYNITO_ASSISTANT_URL) return { url: env.FAMILYNITO_ASSISTANT_URL, key: env.FAMILYNITO_ASSISTANT_KEY || '' };
  try {
    const config = JSON.parse(fs.readFileSync(path.join(directory, 'assistant-config.json'), 'utf8'));
    return { url: typeof config.url === 'string' ? config.url : '', key: typeof config.key === 'string' ? config.key : '' };
  } catch {
    return { url: '', key: '' };
  }
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '';
}

// يحذف أي سطر يشبه كلمة مرور أو مفتاحًا قبل الإرسال، احتياطًا.
function scrub(text) {
  return text.split('\n').filter((line) => !/password|passwd|secret|token|api[-_ ]?key|كلمة (?:ال)?(?:مرور|سر)\s*[:=]/i.test(line)).join('\n');
}

function createAssistant({ db, config = readConfig(), fetchImpl = globalThis.fetch, version = '', timeoutMs = 45000, latestVersion = null } = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS assistant_install (id INTEGER PRIMARY KEY CHECK (id = 1), install TEXT NOT NULL)');
  let install = db.prepare('SELECT install FROM assistant_install WHERE id = 1').get()?.install;
  if (!install) {
    install = crypto.randomUUID();
    db.prepare('INSERT INTO assistant_install (id, install) VALUES (1, ?)').run(install);
  }
  const url = /^https:\/\/[^\s]+$/i.test(config.url || '') ? config.url : '';

  // جاهزية الخادم (هل المفتاح مضبوط؟) تُفحص كل ساعة بلا استهلاك من الحصة.
  let probe = { ready: null, checkedAt: 0, error: '' };
  let probing = null;
  async function checkReady(force = false) {
    if (!url) return probe;
    if (!force && Date.now() - probe.checkedAt < 60 * 60_000) return probe;
    if (probing) return probing;
    probing = (async () => {
      try {
        const response = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(10000),
          headers: config.key ? { apikey: config.key, Authorization: `Bearer ${config.key}` } : {} });
        const data = response.ok ? await response.json().catch(() => null) : null;
        probe = { ready: data?.ok === true ? data.ready === true : null, checkedAt: Date.now(),
          error: response.ok ? '' : `الخادم ردّ بالحالة ${response.status}.` };
      } catch {
        probe = { ready: null, checkedAt: Date.now(), error: 'تعذر الوصول إلى خادم المساعد.' };
      }
      return probe;
    })().finally(() => { probing = null; });
    return probing;
  }

  function status() {
    return { configured: Boolean(url), ready: probe.ready, probeError: probe.error, checkedAt: probe.checkedAt,
      actions: [...SAFE_ACTIONS].map(([id, label]) => ({ id, label })) };
  }

  async function ask(fields = {}) {
    if (!url) {
      const error = new Error('المساعد الذكي غير مفعّل في هذه النسخة بعد.');
      error.status = 503;
      throw error;
    }
    const question = cleanText(fields.question, 1000);
    if (question.length < 3) {
      const error = new Error('اكتب مشكلتك في جملة واحدة على الأقل.');
      error.status = 400;
      throw error;
    }
    const report = scrub(cleanText(fields.report, 6000));
    let image = null;
    if (fields.image && typeof fields.image === 'object') {
      const type = String(fields.image.type || '');
      const data = typeof fields.image.data === 'string' ? fields.image.data : '';
      if (!IMAGE_TYPES.has(type) || !/^[A-Za-z0-9+/=]+$/.test(data) || data.length > Math.ceil(MAX_IMAGE * 4 / 3)) {
        const error = new Error('الصورة يجب أن تكون PNG أو JPEG أو WEBP وأصغر من 1.5 ميجابايت.');
        error.status = 400;
        throw error;
      }
      image = { type, data };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(config.key ? { apikey: config.key, Authorization: `Bearer ${config.key}` } : {}) },
        body: JSON.stringify({ app: 'familynito', version, install, question, report, image,
          latestVersion: typeof latestVersion === 'function' ? (latestVersion() || '') : '',
          page: cleanText(fields.page, 60), actions: [...SAFE_ACTIONS.keys()] }),
      });
    } catch {
      const error = new Error('تعذر الوصول إلى المساعد. تأكد من اتصال الكمبيوتر بالإنترنت.');
      error.status = 502;
      throw error;
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (!response.ok || !data || typeof data.answer !== 'string') {
      const error = new Error(cleanText(data?.error, 200) || 'المساعد لم يرد الآن. حاول بعد قليل.');
      error.status = response.status === 429 ? 429 : 502;
      throw error;
    }
    const actions = (Array.isArray(data.actions) ? data.actions : [])
      .filter((id) => SAFE_ACTIONS.has(id)).slice(0, 3).map((id) => ({ id, label: SAFE_ACTIONS.get(id) }));
    return { answer: cleanText(data.answer, 4000), actions, remaining: Number.isInteger(data.remaining) ? data.remaining : null };
  }

  return { ask, status, checkReady };
}

module.exports = { createAssistant, readConfig, SAFE_ACTIONS };
