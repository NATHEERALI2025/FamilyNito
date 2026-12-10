'use strict';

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
