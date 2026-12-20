/* Muhabbet service worker: çevrimdışı kabuk + push bildirimleri (mesaj ve arama) */
const CACHE = 'muhabbet-v6';
const SHELL = ['/', '/style.css', '/app.js', '/nolock.js', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).catch(() => caches.match('/'))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: 'Muhabbet', body: e.data ? e.data.text() : '' }; }

  const isCall = data.type === 'call' && data.callId;
  const title = data.title || 'Muhabbet';
  let options;

  if (isCall) {
    options = {
      body: data.body || 'Sesli arama — cevaplamak için dokun.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'call',
      renotify: true,
      requireInteraction: true,
      vibrate: [400, 250, 400, 250, 600],
      silent: false,
      actions: [
        { action: 'open', title: 'Aç' },
        { action: 'decline', title: 'Reddet' },
      ],
      data: { type: 'call', callId: data.callId, convId: data.convId || null, media: data.media || 'audio', url: '/' },
    };
  } else {
    options = {
      body: data.body || 'Yeni mesajın var.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.convId ? 'conv-' + data.convId : 'muhabbet',
      renotify: true,
      vibrate: [200, 100, 200],
      data: { type: data.type || 'message', convId: data.convId || null, url: data.url || '/' },
    };
  }
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('pushsubscriptionchange', (e) => {
  // Abonelik yenilenirse sayfadaki istemci tekrar kaydetsin.
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const c of clients) c.postMessage({ type: 'resubscribe-push' });
    })
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};

  // "Reddet" aksiyonu: uygulama açıksa aramayı reddet, yeni pencere açma.
  if (e.action === 'decline' && data.type === 'call') {
    e.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (const c of clients) c.postMessage({ type: 'call-decline', callId: data.callId });
      })
    );
    return;
  }

  const convId = data.convId || null;
  const callId = data.type === 'call' ? data.callId : null;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if ('focus' in c) {
          if (callId) c.postMessage({ type: 'open-call', callId, convId });
          else c.postMessage({ type: 'open-conv', convId });
          return c.focus();
        }
      }
      if (self.clients.openWindow) {
        const url = callId ? '/?call=' + encodeURIComponent(callId) + (convId ? '&conv=' + encodeURIComponent(convId) : '') : '/';
        return self.clients.openWindow(url);
      }
    })
  );
});
