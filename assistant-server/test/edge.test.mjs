import assert from 'node:assert/strict';
import { test } from 'node:test';
const env = { ANTHROPIC_API_KEY: 'k-test', SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'svc' };
globalThis.Deno = { env: { get: (name) => env[name] } };
const calls = [];
let quota = 19;
globalThis.fetch = async (url, init) => {
  calls.push([String(url), JSON.parse(init.body)]);
  if (String(url).includes('/rpc/assistant_take')) return new Response(JSON.stringify(quota));
  return new Response(JSON.stringify({ content: [{ type: 'text', text: 'هذا الجواب:\n{"answer":"1. أعد تشغيل الراوتر.","actions":["network-refresh","rm-rf"]}' }] }));
};
const { handle, parseAnswer } = await import('../supabase/functions/nito-assistant/index.ts');
const ask = (body) => handle(new Request('https://x/fn', { method: 'POST', body: JSON.stringify(body) }));
const base = { app: 'familynito', install: '123e4567-e89b-12d3-a456-426614174000', question: 'الراوتر غير متصل', report: 'تقرير', actions: ['network-refresh', 'rw-open'],
  image: { type: 'image/png', data: 'iVBORw0KGgo=' } };

test('answers with only allowed actions and sends image plus guide', async () => {
  const response = await ask(base);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data, { answer: '1. أعد تشغيل الراوتر.', actions: ['network-refresh'], remaining: 19 });
  const sent = calls.find(([url]) => url.includes('anthropic'))[1];
  assert.equal(sent.messages[0].content[0].type, 'image');
  assert.match(sent.system, /فاميلي نيتو/);
  assert.match(sent.system, /network-refresh, rw-open/);
});

test('rejects unknown apps, bad installs and exhausted quota', async () => {
  assert.equal((await ask({ ...base, app: 'other' })).status, 400);
  assert.equal((await ask({ ...base, install: 'x' })).status, 400);
  quota = -1;
  assert.equal((await ask(base)).status, 429);
  quota = 5;
  delete env.ANTHROPIC_API_KEY;
  assert.equal((await ask(base)).status, 503);
  env.ANTHROPIC_API_KEY = 'k-test';
});

test('plain text answers are kept', () => {
  assert.deepEqual(parseAnswer('جرّب فحص الربط', ['x']), { answer: 'جرّب فحص الربط', actions: [] });
});
