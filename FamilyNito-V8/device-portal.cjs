'use strict';

// بوابة التعريف: صفحة تظهر تلقائيًا على الجوال غير المعروف عند اتصاله بواي فاي البيت
// (مثل صفحات الفنادق والمقاهي). بعد موافقة صاحب الجوال على شروط المالك يقرأ المتصفح
// نوع الجهاز وموديله فقط (من بيانات المتصفح العامة)؛ لا يُقرأ أي محتوى شخصي.

const http = require('node:http');
const { modelName, makerOf, iphoneFamily } = require('./device-identification.cjs');

const MAX_BODY = 4096;

function clean(value, max = 80) {
  return typeof value === 'string' ? value.replace(/[^\x20-\x7e]/g, '').trim().slice(0, max) : '';
}

// يعيد: الفئة والشركة والموديل ودرجة الثقة (confirmed مؤكد، approx تقريبي، unknown غير معروف).
function identifyFromBrowser({ ua = '', model = '', platform = '', touch = 0, width = 0, height = 0, ratio = 0 } = {}) {
  const agent = clean(ua, 400);
  const hinted = clean(model, 60);
  if (/iPhone/i.test(agent)) {
    const family = iphoneFamily(width, height, ratio);
    return { type: 'جوال', make: 'Apple', model: family || null, os: 'iOS', confidence: family ? 'approx' : 'unknown' };
  }
  if (/iPad/i.test(agent) || (/Macintosh/i.test(agent) && Number(touch) > 1)) return { type: 'آيباد', make: 'Apple', model: null, os: 'iPadOS', confidence: 'unknown' };
  if (/Android/i.test(agent) || /android/i.test(platform)) {
    const fromAgent = agent.match(/Android [\d.]+; (?:[a-z]{2}-[a-z]{2}; )?([^;)]+?)(?: Build|\))/i)?.[1];
    const raw = hinted || (fromAgent && !/^K$/.test(fromAgent) ? fromAgent : '');
    const named = raw ? (modelName([raw]) || raw) : null;
    return { type: /Mobile/i.test(agent) ? 'جوال' : 'لوحي', make: makerOf(named), model: named, os: 'Android', confidence: named ? 'confirmed' : 'unknown' };
  }
  if (/Windows/i.test(agent)) return { type: 'كمبيوتر', make: null, model: null, os: 'Windows', confidence: 'unknown' };
  if (/Macintosh|Mac OS X/i.test(agent)) return { type: 'لابتوب', make: 'Apple', model: 'Mac', os: 'macOS', confidence: 'approx' };
  if (/CrOS/i.test(agent)) return { type: 'لابتوب', make: null, model: 'Chromebook', os: 'ChromeOS', confidence: 'approx' };
  return { type: 'أخرى', make: null, model: null, os: null, confidence: 'unknown' };
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function portalPage(terms = '') {
  const rules = (terms || '').split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 12);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>شبكة البيت — FamilyNito</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#eef3f8;color:#10354f}
main{max-width:520px;margin:0 auto;padding:22px 18px}
.card{background:#fff;border-radius:18px;padding:20px;box-shadow:0 6px 24px #10354f14}
h1{font-size:1.35rem;margin:0 0 6px}.logo{font-size:2.2rem}
p{line-height:1.7}ul{padding-inline-start:20px;line-height:1.8}
.note{background:#f2faf6;border:1px solid #cfe9dc;border-radius:12px;padding:10px 12px;font-size:.92rem}
button{width:100%;padding:14px;border:0;border-radius:14px;font-size:1.05rem;font-weight:700;margin-top:10px;cursor:pointer}
.yes{background:#0f8f7e;color:#fff}.no{background:#eef1f6;color:#33475b}
#result{margin-top:14px;font-weight:700}
</style></head><body><main><div class="card">
<div class="logo">🏠</div><h1>مرحبًا بك في شبكة البيت</h1>
<p>قبل استخدام الإنترنت، يطلب صاحب الشبكة <b>التعرّف على نوع جهازك وموديله</b> لإضافته إلى الشبكة.</p>
<div class="note">ما الذي نقرأه؟ نوع الجهاز (جوال، آيباد، كمبيوتر) وموديله ونظامه فقط، من بيانات المتصفح العامة.<br>
ما لا نقرأه: الرسائل، الصور، الحسابات، الموقع، أو أي محتوى شخصي. ولا يُثبَّت أي شيء على جهازك.</div>
${rules.length ? `<h2 style="font-size:1.05rem;margin:16px 0 4px">شروط وتعليمات المالك</h2><ul>${rules.map((rule) => `<li>${escapeHtml(rule)}</li>`).join('')}</ul>` : ''}
<button class="yes" id="yes">أوافق — عرّف جهازي</button>
<button class="no" id="no">لا أوافق</button>
<div id="result" role="status"></div>
</div></main>
<script>
const result = document.getElementById('result');
document.getElementById('no').onclick = () => { result.textContent = 'لن يتصل جهازك بالإنترنت على هذه الشبكة دون الموافقة.'; };
document.getElementById('yes').onclick = async () => {
  result.textContent = 'جارٍ التعريف…';
  let model = '', platform = '';
  try {
    const hints = await navigator.userAgentData?.getHighEntropyValues?.(['model', 'platform']);
    model = hints?.model || ''; platform = hints?.platform || '';
  } catch {}
  try {
    const response = await fetch('/familynito-portal/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ua: navigator.userAgent, model, platform, touch: navigator.maxTouchPoints || 0,
        width: screen.width, height: screen.height, ratio: window.devicePixelRatio || 1 }) });
    const data = await response.json();
    result.textContent = data.message || 'تم.';
  } catch { result.textContent = 'تعذر الاتصال. أعد المحاولة بعد لحظة.'; }
};
</script></body></html>`;
}

function createPortalServer({ onAccept, isPortal, terms = () => '' }) {
  const hits = new Map();
  const server = http.createServer((req, res) => {
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const send = (status, type, body) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(body);
    };
    if (req.method === 'POST' && req.url === '/familynito-portal/accept') {
      const now = Date.now();
      const recent = (hits.get(ip) || []).filter((at) => now - at < 60_000);
      if (recent.length >= 6) return send(429, 'application/json; charset=utf-8', JSON.stringify({ message: 'محاولات كثيرة. انتظر دقيقة.' }));
      hits.set(ip, [...recent, now]);
      if (hits.size > 512) hits.clear();
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on('end', async () => {
        let input = {};
        try { input = JSON.parse(body || '{}'); } catch { return send(400, 'application/json; charset=utf-8', '{"message":"طلب غير صالح."}'); }
        try {
          const outcome = await onAccept(ip, identifyFromBrowser(input));
          send(200, 'application/json; charset=utf-8', JSON.stringify({ message: outcome.message }));
        } catch {
          send(409, 'application/json; charset=utf-8', JSON.stringify({ message: 'تعذر التعرف على جهازك الآن. أطفئ الواي فاي وشغّله ثم أعد المحاولة.' }));
        }
      });
      return undefined;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain; charset=utf-8', '');
    if (!isPortal(ip)) {
      // جهاز لا يحتاج تعريفًا: جواب «النجاح» المعتاد لفحوص الاتصال.
      if (/generate_204/.test(req.url)) return send(204, 'text/plain', '');
      return send(200, 'text/html; charset=utf-8', '<html><head><title>Success</title></head><body>Success</body></html>');
    }
    return send(200, 'text/html; charset=utf-8', portalPage(terms()));
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  return server;
}

module.exports = { identifyFromBrowser, portalPage, createPortalServer };
