// The super app's service worker. It shows a push (an agent is waiting on you) and opens the right page when you tap
// it, and it keeps just enough to be useful without a connection: the hashed build files and brand images, a page that
// says you are offline, and the Apps screen as last seen. Pages themselves are never kept: `/` is the landing page or
// the app depending on the session, and `/signin` must be the deployed one, so every page comes from the server.

// A new name here drops everything the old worker kept.
const STATIC = 'static-v1';
// The Apps screen as last seen. Its name never changes, so the page can drop it on sign-out (see settings.tsx).
const APPS = 'apps';
const OFFLINE = ['/offline', '/offline.css', '/brand/mark.svg'];
// What the Apps screen reads: the apps, and whether an agent is connected to ask for more.
const APPS_SCREEN = ['/s/apps', '/s/agents'];

// Sign-in, agent consent and the agent endpoints, and the files a browser or Android reads about the site. A worker
// in the way could hand back a stale or redirected answer, so these always go straight to the server.
const UNTOUCHED = /^\/(auth\/|oauth\/|grant|mcp|\.well-known\/|manifest\.webmanifest$)/;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(STATIC).then((cache) => cache.addAll(OFFLINE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n !== STATIC && n !== APPS).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

/** From the cache when it is there, else from the server, kept for next time. For files whose name says what is in them. */
async function cacheFirst(request) {
  const cache = await caches.open(STATIC);
  // The server answers `Vary: Origin`, but a hashed file is the same whoever asks, script tag or fetch alike.
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

/** From the server, keeping a copy to show when there is no connection. A refused session drops the copy. */
async function apps(request) {
  const cache = await caches.open(APPS);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(request, res.clone());
    else if (res.status === 401) await caches.delete(APPS);
    return res;
  } catch (err) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // `cache: 'no-store'` is a page asking the server itself, as update.tsx does to see whether a newer build is out.
  if (request.method !== 'GET' || request.cache === 'no-store' || url.origin !== self.location.origin || UNTOUCHED.test(url.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/offline')));
  } else if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/brand/')) {
    event.respondWith(cacheFirst(request));
  } else if (APPS_SCREEN.includes(url.pathname) && !url.search) {
    event.respondWith(apps(request));
  }
});

self.addEventListener('push', (event) => {
  let note = {};
  try {
    note = event.data.json();
  } catch {}
  // A push must show something, so a payload we cannot read still says that something happened.
  const shown = self.registration.showNotification(String(note.title || 'Handroll'), {
    body: String(note.body || ''),
    icon: '/brand/app-icon-192.png',
    badge: '/brand/badge-96.png',
    // A second push for the same page replaces the first rather than stacking up.
    tag: note.url || 'handroll-approval',
    data: { url: note.url },
  });
  event.waitUntil(Promise.all([shown, self.navigator.setAppBadge?.().catch(() => {})]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  self.navigator.clearAppBadge?.().catch(() => {});
  // Only a page on this origin: whatever the payload says, a tap never leaves Handroll.
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  const url = target.origin === self.location.origin ? target.href : `${self.location.origin}/`;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      return open.navigate(url).catch(() => self.clients.openWindow(url));
    }),
  );
});

// The push service replaced or dropped this device's subscription. Subscribe again with the server's key and tell
// the server, as the Notifications switch in Settings does, so approvals keep reaching this device.
self.addEventListener('pushsubscriptionchange', (event) => {
  const send = (method, body) => fetch('/s/push', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  event.waitUntil(
    (async () => {
      if (event.oldSubscription) await send('DELETE', { endpoint: event.oldSubscription.endpoint }).catch(() => {});
      const { public_key } = await (await fetch('/s/push')).json();
      const key = Uint8Array.from(atob(public_key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const { endpoint, keys } = sub.toJSON();
      await send('POST', { endpoint, keys });
    })(),
  );
});
