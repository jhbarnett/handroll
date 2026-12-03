// The app's service worker. The Worker serves it at /sw.js with `const MANIFEST = [{url, revision}]`
// prepended: the live version's files and the platform files, each with its hash, so a publish or a
// platform release changes these bytes and the browser installs the new worker.
//
// Three stores, kept apart so an update never touches data: Workbox's precache (code), the `api` cache
// (last answers to GET /api/*) and Workbox's `writes` queue (IndexedDB).
import { matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { Queue } from 'workbox-background-sync';
import { registerRoute } from 'workbox-routing';

/* global MANIFEST */
self.__WB_DISABLE_DEV_LOGS = true;

const tell = async (msg) => {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage({ handroll: msg.type, ...msg });
};

precacheAndRoute(MANIFEST, { ignoreURLParametersMatching: [/.*/] });

// A path with no extension that no file has (an Expo Router deep link) is the app's start page, as on the server. The
// precache answers first, `<path>.html` included; past it, a navigation goes to the network and, offline, gets index.html.
const ROUTE = /^\/(?!(api|auth|_handroll|install|share)(\/|$))(?:[^/]*\/)*[^/.]+$/;
registerRoute(
  ({ request, url }) => request.mode === 'navigate' && url.origin === location.origin && ROUTE.test(url.pathname),
  ({ request }) => fetch(request).catch(async () => (await matchPrecache('/index.html')) ?? Response.error()),
);

// ---- reads: network first, the last answer when offline or the server fails ----

async function read(request) {
  const cache = await caches.open('api');
  try {
    const res = await fetch(request, { signal: AbortSignal.timeout(5000) });
    if (res.status >= 500) throw new Error(`server ${res.status}`);
    if (res.ok) await cache.put(request, res.clone());
    return res;
  } catch {
    return (await cache.match(request)) ?? Response.json({ error: { code: 'offline', message: 'Offline, and this was never loaded before' } }, { status: 503 });
  }
}

// ---- writes: Workbox's Queue for storage and Background Sync, with our own replay ----
// Not Workbox's replayRequests(): it treats a 500 as delivered, removes an entry before sending it and
// can send one entry twice (seen in a trial on Android and desktop Chrome). Ours holds a Web Lock so there is one flusher, removes
// the head only after the server answered, keeps it on a 5xx or network error and drops it on a 4xx.
// Three 4xx answers are not about the write, so it stays at the head: 401 (this device's sign-in ended) and
// 408 or 429 (the server asks for a pause).

const queue = new Queue('writes', { maxRetentionTime: 7 * 24 * 60, onSync: () => flush('sync') });

// A write the server refused on replay. Kept in a cache, so it reaches the app even if no page was open.
const rejected = () => caches.open('rejected');

/** Answers that keep a write queued and stop the flush: the same write is sent again later. */
const later = (status) => status >= 500 || status === 401 || status === 408 || status === 429;

// A retry comes from Background Sync (minutes apart) or from the page (opened, online, shown again); nothing here
// outlives the event that started the flush. So Retry-After is honoured only when it is short enough to wait out
// inside this flush, once; a longer one, or none, leaves the write for the next of those.
const WAIT_MAX_S = 10;
function retryAfter(res) {
  const value = res.headers.get('retry-after')?.trim();
  if (!value) return null;
  const s = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000; // seconds, or an HTTP date
  return Number.isNaN(s) ? null : Math.max(0, s);
}

async function flush(why) {
  await navigator.locks.request('flush-writes', async () => {
    let sent = 0;
    let waited = false;
    try {
      for (;;) {
        const [head] = await queue.getAll(); // oldest first; also drops entries past maxRetentionTime
        if (!head) break;
        const res = await fetch(head.request.clone()); // a network error throws: the entry stays
        if (res.status === 401) {
          // Every write behind it would get the same answer. The app asks the user to sign in, and the next flush sends it.
          await tell({ type: 'auth-required' });
          break;
        }
        if (res.status === 408 || res.status === 429) {
          const s = retryAfter(res);
          if (!waited && s !== null && s <= WAIT_MAX_S) {
            waited = true;
            await new Promise((resolve) => setTimeout(resolve, s * 1000));
            continue;
          }
        }
        if (later(res.status)) throw new Error(`server ${res.status}`);
        if (res.status >= 400) {
          const url = new URL(head.request.url);
          const body = await head.request.clone().text();
          const entry = { status: res.status, body: await res.json().catch(() => null), request: { method: head.request.method, path: url.pathname + url.search, body: body ? JSON.parse(body) : null } };
          await (await rejected()).put(`/_rejected/${crypto.randomUUID()}`, Response.json(entry));
        }
        await queue.shiftRequest(); // safe under the lock: new writes are appended, so the head is still this entry
        sent++;
        if (res.status >= 400) await tell({ type: 'rejected' });
      }
    } finally {
      await tell({ type: 'flushed', why, sent, left: (await queue.getAll()).length });
    }
  });
}

async function write(event) {
  const copy = event.request.clone();
  try {
    // Keep order: a new write never overtakes ones still queued.
    if ((await queue.size()) > 0) throw new Error('behind the queue');
    const res = await fetch(event.request);
    // Not a refusal of the write itself: queue it, so it is sent once the sign-in or the pause is over.
    if (later(res.status)) throw new Error(`server ${res.status}`);
    return res;
  } catch {
    await queue.pushRequest({ request: copy }); // also registers the Background Sync tag
    event.waitUntil(flush('write').catch(() => {}));
    return Response.json({ queued: true }, { status: 202 });
  }
}

const pending = async () =>
  Promise.all(
    (await queue.getAll()).map(async ({ request }) => {
      const url = new URL(request.url);
      const body = await request.clone().text();
      return { method: request.method, path: url.pathname + url.search, body: body ? JSON.parse(body) : null };
    }),
  );

async function takeRejected() {
  const cache = await rejected();
  const out = [];
  for (const key of await cache.keys()) {
    out.push(await (await cache.match(key)).json());
    await cache.delete(key);
  }
  return out;
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname === '/share' && event.request.mode === 'navigate') {
    // An Android share opens /share?title=&text=&url=; the app's own page handles it, offline too.
    return event.respondWith(matchPrecache('/index.html').then((res) => res ?? fetch(event.request)));
  }
  if (url.pathname === '/api/push') return; // notification state is never answered from a cache
  if (url.pathname.startsWith('/api/records')) {
    if (event.request.method === 'GET') return event.respondWith(read(event.request));
    return event.respondWith(write(event));
  }
  if (url.pathname.startsWith('/api/') && event.request.method === 'GET') return event.respondWith(read(event.request));
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
  const { type, why } = event.data ?? {};
  // A new version waits until the page asks, so an open page keeps the files it started with.
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'FLUSH') event.waitUntil(flush(why).catch(() => {}));
  if (type === 'PENDING') event.waitUntil(pending().then((list) => event.ports[0].postMessage(list)));
  if (type === 'REJECTED') event.waitUntil(takeRejected().then((list) => event.ports[0].postMessage(list)));
});

// ---- notifications: the owner's agent sent something from this app (see handroll.push in client.js) ----

self.addEventListener('push', (event) => {
  let note = {};
  try {
    note = event.data.json();
  } catch {}
  // A push must show something, so a payload we cannot read still says that something happened.
  // One tag per app unless the sender names one, so a newer notification replaces the last instead of piling up.
  event.waitUntil(
    self.registration.showNotification(String(note.title || 'New notification'), {
      body: String(note.body || ''),
      icon: '/icon-192.png',
      badge: '/badge-96.png',
      tag: String(note.tag || 'handroll-app'),
      data: { url: note.url },
    }),
  );
});

// The push service ended or rotated this device's subscription. Subscribe again as handroll.push.enable() does
// (the server's key from GET /api/push, then POST the new subscription), so notifications keep arriving unasked.
const bytes = (b64url) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = { 'content-type': 'application/json' };

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const subscribe = async () => {
        const { public_key } = await (await fetch('/api/push')).json();
        return self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(public_key) });
      };
      const sub = event.newSubscription ?? (await subscribe()); // some browsers hand over the new one
      const { endpoint, keys } = sub.toJSON();
      await fetch('/api/push', { method: 'POST', headers: json, body: JSON.stringify({ endpoint, keys }) });
      const old = event.oldSubscription?.endpoint;
      if (old && old !== endpoint) await fetch('/api/push', { method: 'DELETE', headers: json, body: JSON.stringify({ endpoint: old }) });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only a page of this app: whatever the payload says, a tap never leaves its origin.
  const target = new URL(event.notification.data?.url || '/', location.origin);
  const url = target.origin === location.origin ? target.href : `${location.origin}/`;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((w) => new URL(w.url).origin === location.origin);
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      return open.navigate(url).catch(() => self.clients.openWindow(url));
    }),
  );
});
