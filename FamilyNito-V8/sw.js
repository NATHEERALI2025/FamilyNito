'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// صفحات التطبيق من الشبكة دائمًا، مع صفحة بديلة عند انقطاع الاتصال بكمبيوتر البيت.
const OFFLINE = '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>فاميلي نيتو</title>'
  + '<body style="font-family:system-ui;background:#f2f6f9;color:#10354f;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center">'
  + '<div><h2>تعذّر الوصول إلى كمبيوتر البيت</h2><p>تأكد أن الجوال على واي فاي البيت وأن الكمبيوتر شغّال، ثم أعد المحاولة.</p>'
  + '<button onclick="location.reload()" style="padding:10px 22px;border-radius:12px;border:0;background:#10354f;color:#fff;font-size:16px">إعادة المحاولة</button></div></body></html>';
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data?.json() || {}; } catch {}
  const body = typeof data.message === 'string' ? data.message : 'لديك إشعار جديد في FamilyNito.';
  event.waitUntil(self.registration.showNotification('FamilyNito', {
    body, icon: '/logo.png', tag: typeof data.topic === 'string' ? data.topic : 'family-nito',
    data: { url: self.location.origin + '/' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = pages.find((item) => new URL(item.url).origin === self.location.origin);
    if (page) await page.focus();
    else await self.clients.openWindow('/');
  })());
});
