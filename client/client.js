// The handroll data client: import { handroll } from '/_handroll/client.js'
// The platform also adds this script to every page it serves, so the service worker (offline open,
// the write queue, updates) runs even on a page that never imports it.

export class HandrollError extends Error {
  constructor(status, body, request) {
    const { code = status ? 'http' : 'offline', message = status ? `HTTP ${status}` : 'Offline', ...detail } = body?.error ?? {};
    super(message);
    this.name = 'HandrollError';
    Object.assign(this, detail); // `current` on a 409, `field` and `schema` on a 422
    this.status = status;
    this.code = code;
    if (request) this.request = request;
  }
}

const handlers = { change: new Set(), 'update-ready': new Set(), 'write-failed': new Set(), 'auth-required': new Set(), shared: new Set() };
const emit = (type, detail) => handlers[type].forEach((fn) => queueMicrotask(() => fn(detail)));
let updateReady = false;
let shared = null; // a share that arrived before the app listened

const PREVIEW = location.hostname.split('.')[0].includes('--preview');
const sw = !PREVIEW && 'serviceWorker' in navigator ? navigator.serviceWorker : null;
let registration = null;

async function call(method, path, body, write) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (write) headers['idempotency-key'] = crypto.randomUUID();
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new HandrollError(0, null);
  }
  const json = await res.json().catch(() => null);
  if (res.status === 202 && json?.queued) return { queued: true };
  if (res.status === 401) emit('auth-required'); // a read answered online; a write met by it was queued and the worker says so
  if (!res.ok) throw new HandrollError(res.status, json);
  return json;
}

/** Ask the service worker for something over a MessageChannel; `fallback` when there is no worker. */
function ask(type, fallback) {
  const worker = sw?.controller;
  if (!worker) return Promise.resolve(fallback);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (e) => resolve(e.data);
    worker.postMessage({ type }, [channel.port2]);
    setTimeout(() => resolve(fallback), 2000);
  });
}

const idOf = (path) => decodeURIComponent(path.split('?')[0].split('/')[3] ?? '');

/** Writes still in the queue are not on the server yet: show them in what the app reads. */
async function overlay(records, { kind, cursor } = {}) {
  for (const w of await ask('PENDING', [])) {
    if (w.method === 'POST') {
      const { id, kind: k, data } = w.body;
      if (!cursor && (!kind || kind === k) && !records.some((r) => r.id === id)) records.unshift({ id, kind: k, data, version: 1, created: 0, updated: 0, deleted: null, pending: true });
    } else if (w.method === 'PUT') {
      const r = records.find((r) => r.id === idOf(w.path));
      if (r) Object.assign(r, { data: w.body.data, version: w.body.version + 1, pending: true });
    } else if (w.method === 'DELETE') {
      const i = records.findIndex((r) => r.id === idOf(w.path));
      if (i >= 0) records.splice(i, 1);
    }
  }
  return records;
}

const query = (q) => {
  const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  return p.size ? `?${p}` : '';
};

// ---- notifications ----

const pushSupported = () => !!sw && 'PushManager' in window && 'Notification' in window;
const bytes = (b64url) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sha256Hex = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** On only when this browser holds a subscription and the server still has it (a push service can end one). */
async function pushState() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await (await sw.ready).pushManager.getSubscription();
  if (!sub) return 'off';
  const [{ devices }, mine] = await Promise.all([call('GET', '/api/push'), sha256Hex(sub.endpoint)]);
  return devices.some((d) => d.endpoint_hash === mine) ? 'on' : 'off';
}

export const handroll = {
  /** The app, its kinds and what this device may do with each: `{name, slug, accent, kinds: [{name, schema, access}]}`. */
  me: () => call('GET', '/api/me'),

  records: {
    /** Newest first. `{records, cursor}`; pass `cursor` back for the next page. */
    async list({ kind, cursor, limit } = {}) {
      const res = await call('GET', `/api/records${query({ kind, cursor, limit })}`);
      return { ...res, records: await overlay(res.records, { kind, cursor }) };
    },
    /** Full-text search. `{records}`. */
    async search(text, { kind, limit } = {}) {
      const res = await call('GET', `/api/records${query({ q: text, kind, limit })}`);
      return { records: await overlay(res.records, { kind, cursor: 'search' }) };
    },
    get: (id) => call('GET', `/api/records/${encodeURIComponent(id)}`),
    /** `{record, event_id}`, or `{record, queued: true}` offline (the record carries `pending: true`). */
    async create(kind, data) {
      const id = crypto.randomUUID();
      const res = await call('POST', '/api/records', { kind, data, id }, true);
      return res.queued ? { record: { id, kind, data, version: 1, created: 0, updated: 0, deleted: null, pending: true }, queued: true } : res;
    },
    /** `version` is the one you read. A stale one throws a HandrollError with status 409 and `current`. */
    async update(id, data, version) {
      const res = await call('PUT', `/api/records/${encodeURIComponent(id)}`, { data, version }, true);
      return res.queued ? { record: { id, data, version: version + 1, pending: true }, queued: true } : res;
    },
    /** Soft delete; `undo(event_id)` brings it back. */
    async remove(id, version) {
      const res = await call('DELETE', `/api/records/${encodeURIComponent(id)}?version=${version}`, undefined, true);
      return res.queued ? { record: { id, version: version + 1, pending: true }, queued: true } : res;
    },
  },

  /** Reverse a write by the `event_id` it returned. Needs a connection. */
  undo: (eventId) => call('POST', '/api/undo', { event_id: eventId }),

  /**
   * 'change': data may have changed (queued writes delivered, app shown again): read again.
   * 'update-ready': a new version is installed; call applyUpdate() when the user agrees.
   * 'write-failed': a queued write was refused (a HandrollError with `request`).
   * 'auth-required': this device's sign-in ended; queued writes wait until the user signs in again.
   * 'shared': `{title, text, url}` shared to the app from Android's share sheet.
   * Returns a function that removes the handler.
   */
  on(type, fn) {
    if (!handlers[type]) throw new Error(`handroll.on: no event "${type}"`);
    handlers[type].add(fn);
    if (type === 'update-ready' && updateReady) queueMicrotask(() => fn());
    if (type === 'shared' && shared) {
      const s = shared;
      shared = null;
      queueMicrotask(() => fn(s));
    }
    return () => handlers[type].delete(fn);
  },

  /**
   * Notifications from your agent, on this device. Offer them behind a button: `enable()` asks the browser
   * for permission, and a browser only asks in answer to a tap. Each call resolves to the state afterwards:
   * 'on', 'off', 'blocked' (the user said no in the browser; only its settings can undo that) or
   * 'unsupported' (no push here: on iPhone only the app added to the home screen has it).
   */
  push: {
    status: () => pushState(),
    async enable() {
      if (!pushSupported()) return 'unsupported';
      if ((await Notification.requestPermission()) !== 'granted') return pushState();
      const { public_key } = await call('GET', '/api/push');
      const sub = await (await sw.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(public_key) });
      const { endpoint, keys } = sub.toJSON();
      await call('POST', '/api/push', { endpoint, keys });
      return 'on';
    },
    async disable() {
      if (!pushSupported()) return 'unsupported';
      const sub = await (await sw.ready).pushManager.getSubscription();
      if (sub) {
        await call('DELETE', '/api/push', { endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      return pushState();
    },
  },

  /** Switch to the waiting version and reload. */
  applyUpdate() {
    const waiting = registration?.waiting;
    if (!waiting) return location.reload();
    sw.addEventListener('controllerchange', () => location.reload(), { once: true });
    waiting.postMessage({ type: 'SKIP_WAITING' });
  },
};

// ---- share target ----

if (location.pathname === '/share') {
  const p = new URLSearchParams(location.search);
  const text = p.get('text') ?? '';
  // Android apps often put the link in `text`.
  shared = { title: p.get('title') ?? '', text, url: p.get('url') || (text.match(/https?:\/\/\S+/)?.[0] ?? '') };
  history.replaceState(null, '', '/');
}

// ---- service worker: queue flushes, updates, refused writes ----

const flush = (why) => registration?.active?.postMessage({ type: 'FLUSH', why });

async function collectRejected() {
  for (const r of await ask('REJECTED', [])) emit('write-failed', new HandrollError(r.status, r.body, r.request));
}

if (sw) {
  sw.addEventListener('message', (e) => {
    if (e.data?.handroll === 'flushed' && e.data.sent) emit('change', { why: 'synced' });
    if (e.data?.handroll === 'rejected') collectRejected();
    if (e.data?.handroll === 'auth-required') emit('auth-required');
  });
  sw.register('/sw.js').then((reg) => {
    registration = reg;
    const ready = () => {
      // Gate on an active worker, not on this page having had a controller: a first session starts uncontrolled.
      if (reg.waiting && reg.active && !updateReady) {
        updateReady = true;
        emit('update-ready');
      }
    };
    // A new worker may already be installing by the time this runs (the browser checks on every load), and then
    // `updatefound` has come and gone: watch that worker too, or its update is never announced.
    const watch = () => reg.installing?.addEventListener('statechange', ready);
    reg.addEventListener('updatefound', watch);
    watch();
    ready();
    flush('open');
  });
  sw.ready.then(collectRejected);
  // Installed, the queue and the cached records are the app's data: ask the browser not to evict them under storage pressure.
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) navigator.storage?.persist?.().catch(() => {});
  addEventListener('online', () => flush('online'));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    flush('visible');
    registration?.update().catch(() => {}); // an open app is not told of a publish otherwise
    emit('change', { why: 'visible' });
  });
}
