'use strict';

// التحديث التلقائي لمعرفة الراوترات: يقرأ أحدث نسخة من خادم البرنامج (جدول router_knowledge للقراءة فقط)،
// يتحقق من كل حقل بصرامة، يحفظها في مجلد البيانات، ويدمجها مع القاعدة المدمجة. الفشل لا يوقف البرنامج أبدًا.

const fs = require('node:fs');
const path = require('node:path');
const { isIPv4 } = require('node:net');
const { setExtraKnowledge, knowledgeInfo } = require('./router-knowledge.cjs');

const WEEK = 7 * 24 * 60 * 60 * 1000;
const SUPPORT = new Set(['connector', 'guide']);
const KINDS = new Set(['switch', 'extender', 'other']);

function words(list, max) {
  if (!Array.isArray(list)) return [];
  return list.filter((word) => typeof word === 'string' && word.trim().length >= 3 && word.length <= 40)
    .map((word) => word.trim().toLowerCase()).slice(0, max);
}
function textField(value, max) {
  return typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : '';
}
function privateAddress(address) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

// يرجع معرفة صالحة أو null. أي حقل مخالف يُسقط العنصر وحده، وأي خلل عام يُسقط الملف كله.
function validateKnowledge(data) {
  if (!data || typeof data !== 'object' || !Number.isInteger(data.version) || data.version < 1 || data.version > 1e9) return null;
  if (!Array.isArray(data.brands) || data.brands.length > 300) return null;
  const brands = [];
  const seen = new Set();
  for (const entry of data.brands) {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || !/^[a-z0-9-]{2,30}$/.test(entry.id) || seen.has(entry.id)) continue;
    const brand = { id: entry.id, pageWords: words(entry.pageWords, 20), vendorWords: words(entry.vendorWords, 10) };
    const name = textField(entry.name, 80);
    if (name) brand.name = name;
    if (SUPPORT.has(entry.support)) brand.support = entry.support;
    const dnsPath = textField(entry.dnsPath, 300);
    if (dnsPath) brand.dnsPath = dnsPath;
    const families = textField(entry.families, 200);
    if (families) brand.families = families;
    if (Array.isArray(entry.addresses)) brand.addresses = entry.addresses.filter(privateAddress).slice(0, 6);
    if (Object.keys(brand).length === 3 && !brand.pageWords.length && !brand.vendorWords.length) continue;
    seen.add(entry.id);
    brands.push(brand);
  }
  const notRouters = (Array.isArray(data.notRouters) ? data.notRouters : []).slice(0, 50)
    .map((entry) => ({ kind: KINDS.has(entry?.kind) ? entry.kind : 'other', words: words(entry?.words, 20), message: textField(entry?.message, 300) }))
    .filter((entry) => entry.words.length && entry.message);
  const updatedAt = typeof data.updatedAt === 'string' && !Number.isNaN(Date.parse(data.updatedAt)) ? new Date(data.updatedAt).toISOString() : null;
  return { version: data.version, updatedAt, brands, notRouters };
}

function knowledgeUrl(config = {}) {
  const match = /^(https:\/\/[a-z0-9-]+\.supabase\.co)\/functions\/v1\//i.exec(config.url || '');
  return match ? `${match[1]}/rest/v1/router_knowledge?select=version,data,updated_at&order=version.desc&limit=1` : '';
}

function createKnowledgeUpdater({ file, config = {}, fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = 20000 } = {}) {
  const url = knowledgeUrl(config);
  let lastCheck = 0;
  let lastError = '';
  let busy = null;

  function load() {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      const knowledge = validateKnowledge(saved.knowledge);
      if (knowledge) setExtraKnowledge(knowledge);
      lastCheck = Number.isFinite(saved.checkedAt) ? saved.checkedAt : 0;
    } catch { /* لا يوجد ملف بعد */ }
  }

  async function fetchLatest() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { signal: controller.signal,
        headers: config.key ? { apikey: config.key, Authorization: `Bearer ${config.key}` } : {} });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const rows = await response.json();
      const row = Array.isArray(rows) ? rows[0] : null;
      const knowledge = row ? validateKnowledge({ ...row.data, version: row.version, updatedAt: row.updated_at }) : null;
      if (!knowledge) throw new Error('بيانات غير صالحة');
      return knowledge;
    } finally {
      clearTimeout(timer);
    }
  }

  async function update({ force = false } = {}) {
    if (!url) return status();
    if (!force && lastCheck && now() - lastCheck < WEEK) return status();
    if (busy) return busy;
    busy = (async () => {
      try {
        const knowledge = await fetchLatest();
        if (knowledge.version >= knowledgeInfo().version) setExtraKnowledge(knowledge);
        lastCheck = now();
        lastError = '';
        const temp = `${file}.tmp`;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(temp, JSON.stringify({ checkedAt: lastCheck, knowledge }));
        fs.renameSync(temp, file);
      } catch (error) {
        lastError = 'تعذر تحديث قاعدة الراوترات الآن، وستُعاد المحاولة لاحقًا.';
        lastCheck = now() - WEEK + 6 * 60 * 60 * 1000; // إعادة المحاولة بعد 6 ساعات
      } finally {
        busy = null;
      }
      return status();
    })();
    return busy;
  }

  function status() {
    return { ...knowledgeInfo(), available: Boolean(url), checkedAt: lastCheck || null, error: lastError };
  }

  load();
  return { update, status };
}

module.exports = { createKnowledgeUpdater, validateKnowledge, knowledgeUrl };
