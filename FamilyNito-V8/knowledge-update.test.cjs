'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createKnowledgeUpdater, validateKnowledge, knowledgeUrl } = require('./knowledge-update.cjs');
const { recognizeBrand, notRouter, setExtraKnowledge } = require('./router-knowledge.cjs');

const config = { url: 'https://abc123.supabase.co/functions/v1/nito-assistant', key: 'anon' };
const row = { version: 3, updated_at: '2026-12-18T10:00:00Z', data: {
  brands: [
    { id: 'ruijie', name: 'رويجي (Ruijie / Reyee)', vendorWords: ['ruijie'], pageWords: ['reyee', 'ruijie'], support: 'guide', addresses: ['192.168.110.1', '8.8.8.8'] },
    { id: 'tplink', dnsPath: 'مسار محدّث من الخادم' },
    { id: 'Bad Id!', name: 'x' },
  ],
  notRouters: [{ kind: 'other', words: ['powerline'], message: 'هذا محوّل باور لاين وليس راوترًا.' }],
} };

test('remote knowledge is validated strictly and keyword-only', () => {
  const knowledge = validateKnowledge({ ...row.data, version: row.version, updatedAt: row.updated_at });
  assert.deepEqual(knowledge.brands.map((brand) => brand.id), ['ruijie', 'tplink']);
  assert.deepEqual(knowledge.brands[0].addresses, ['192.168.110.1']);
  assert.equal(validateKnowledge({ version: 0, brands: [] }), null);
  assert.equal(validateKnowledge({ version: 2, brands: 'x' }), null);
  assert.equal(knowledgeUrl(config), 'https://abc123.supabase.co/rest/v1/router_knowledge?select=version,data,updated_at&order=version.desc&limit=1');
  assert.equal(knowledgeUrl({ url: 'https://evil.example/functions/v1/x' }), '');
});

test('the updater downloads weekly, caches to disk and extends recognition', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fn-knowledge-'));
  t.after(() => { fs.rmSync(directory, { recursive: true, force: true }); setExtraKnowledge(null); });
  const file = path.join(directory, 'router-knowledge.json');
  let clock = 1_000_000;
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push([url, init.headers.apikey]); return { ok: true, status: 200, json: async () => [row] }; };
  const updater = createKnowledgeUpdater({ file, config, fetchImpl, now: () => clock });
  assert.equal(updater.status().version, 0);
  assert.equal(recognizeBrand({ mac: '' , pageText: '<title>Reyee EG105G</title>' }).brand, null);
  const status = await updater.update();
  assert.equal(status.version, 3);
  assert.equal(status.extraBrands, 2);
  assert.equal(calls[0][1], 'anon');
  assert.equal(recognizeBrand({ pageText: '<title>Reyee EG105G</title>' }).brand.name, 'رويجي (Ruijie / Reyee)');
  assert.equal(recognizeBrand({ pageText: '<title>Archer C6</title>' }).brand.dnsPath, 'مسار محدّث من الخادم');
  assert.equal(notRouter('TP-Link Powerline AV600').kind, 'other');
  await updater.update();
  assert.equal(calls.length, 1, 'no second download within a week');
  clock += 8 * 24 * 60 * 60 * 1000;
  await updater.update();
  assert.equal(calls.length, 2);

  setExtraKnowledge(null);
  const reloaded = createKnowledgeUpdater({ file, config, fetchImpl: async () => { throw new Error('offline'); }, now: () => clock });
  assert.equal(reloaded.status().version, 3, 'cached knowledge survives a restart without internet');
  const failed = await reloaded.update({ force: true });
  assert.match(failed.error, /تعذر تحديث/);
  assert.equal(failed.version, 3);
});
