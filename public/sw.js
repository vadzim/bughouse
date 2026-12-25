self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Шведскія шахматы', { body: d.body || '', tag: d.gid || 'bh', renotify: true, icon: '/icon-192.png', badge: '/icon-192.png', data: { gid: d.gid } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = '/#g=' + (e.notification.data?.gid || '');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs[0];
    if (c) { c.navigate ? c.navigate(url).catch(() => {}) : 0; return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
