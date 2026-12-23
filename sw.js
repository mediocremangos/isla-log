// Snacktime service worker: precache the app shell, then stale-while-revalidate so it opens instantly and offline.
// Bump VERSION whenever you deploy changes so installed copies refresh.
const VERSION = 'snacktime-v1.3.0';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'config.js', 'css/app.css',
  'js/app.js', 'js/ui.js', 'js/forms.js', 'js/pages.js', 'js/store.js', 'js/sync.js', 'js/remote-supabase.js',
  'js/push.js', 'js/logic.js', 'js/model.js', 'js/util.js', 'js/csv.js', 'js/importer.js', 'js/vendor/supabase.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/apple-touch-icon-180.png', 'icons/apple-touch-icon-167.png', 'icons/apple-touch-icon-152.png', 'icons/apple-touch-icon-120.png', 'icons/favicon-32.png', 'icons/favicon-16.png',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;   // Supabase calls always go to the network
  e.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { net.catch(() => {}); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  }));
});

/* ---------- feed reminder notifications (Web Push) ---------- */
// The server sends { title, body, kind, snooze, snooze_min, url }. iOS ignores notification action buttons, so tapping the
// notification just opens the app, where a visible "Snooze" button is waiting. Where actions work (Android / desktop)
// the Snooze button is also on the notification itself.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const test = d.kind === 'test';
  const opts = {
    body: d.body || 'Time for a feed', tag: test ? 'snacktime-test' : 'snacktime-feed-due', renotify: true,
    icon: 'icons/icon-192.png', badge: 'icons/favicon-32.png', data: { url: d.url || './', kind: d.kind || 'feed' },
  };
  if (d.snooze && !test) opts.actions = [{ action: 'snooze', title: `Snooze ${d.snooze_min || 15} min` }];
  e.waitUntil(self.registration.showNotification(d.title || 'Snacktime', opts));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const snooze = e.action === 'snooze', url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope);
  if (snooze) url.searchParams.set('snooze', '1');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) { try { await open.focus(); } catch (err) {} open.postMessage({ type: 'notification-click', snooze }); return; }
    return self.clients.openWindow(url.href);
  }));
});
