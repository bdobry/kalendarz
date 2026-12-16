// Fantasy Dart service worker: makes the page installable and shows push notifications. No offline caching.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// No fetch handler on purpose: Chrome no longer needs one for installability, and a no-op one only adds overhead.

self.addEventListener('push', e => {
  let msg = {};
  try { msg = (e.data ? e.data.json() : null) || {}; } catch { msg = { body: e.data && e.data.text() }; }
  if (typeof msg !== 'object') msg = { body: String(msg) };
  e.waitUntil(self.registration.showNotification(msg.title || 'Fantasy Dart', {
    body: msg.body || '',
    icon: '/fantasy-dart/icons/icon-192.png?v=2',
    badge: '/fantasy-dart/icons/badge-96.png?v=2',
    tag: msg.tag || undefined,
    renotify: !!msg.tag,
    data: { url: msg.url || '/fantasy-dart/' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/fantasy-dart/', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find(w => w.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus();
      if (win.url !== url && 'navigate' in win) return win.navigate(url).catch(() => {});
      return;
    }
    return self.clients.openWindow(url);
  })());
});
