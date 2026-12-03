// Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291), on WebCrypto alone.
// One mechanism, two uses: the super app's subscriptions (app_id NULL) hear that an approval waits; an app's
// subscriptions hear what an agent sends from it. All SQL for it is here.
import { CoreError, type Actor, type NotificationInput, type PushCore, type PushDevice, type PushResult, type PushSubscriptionInput } from '../contract';
import { approvalHeadline } from '../headline';
import { sha256Hex } from './auth';
import { mustBeRunning, storedGrants } from './scripts';
import { vapidSubject } from '../host';

const MAX_DEVICES = 10; // per app: a runaway page cannot grow the fan-out
const MAX_TTL = 86_400; // seconds: the longest a push service holds a message for a device that is off, and the default
const URGENCIES = ['very-low', 'low', 'normal', 'high'];
const DEFAULT_URGENCY = 'high';
const SEND_TIMEOUT_MS = 10_000;
const LIMIT = 20; // notifications per app in any WINDOW_MS
const WINDOW_MS = 86_400_000;
const MAX_TITLE = 80;
const MAX_BODY = 240;
const MAX_URL = 200;
const REASON_CHARS = 140;
/**
 * The push services browsers actually use, by host. A subscription naming any other host is refused, so an app's
 * code cannot turn the Worker into a signed POST to an address of its choosing. `.test` names (RFC 6761) never
 * resolve on the internet; they are the tests' stand-in push service.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, Samsung Internet, Opera, Brave
  /^jmt17\.google\.com$/, // Chromium: its subscriptions name this host, with the same /fcm/send path
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari and installed web apps on iPhone and Mac
  /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge on Windows
  /^([a-z0-9-]+\.)+test$/,
];
export const isPushHost = (hostname: string) => PUSH_HOSTS.some((re) => re.test(hostname));

type Row = { id: string; endpoint: string; p256dh: string; auth: string };
type DeviceRow = { endpoint: string; created: number; last_ok: number | null; failed: number | null };

type Bytes = Uint8Array<ArrayBuffer>;

const invalid = (field: string, message: string) => new CoreError(422, 'invalid', message, { field });
const text = (s: string) => new TextEncoder().encode(s);
const b64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const join = (...parts: Bytes[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};

// ---- scope -------------------------------------------------------------------

/** The session manages the super app (`appId` null); an installed app manages itself. Another owner's app does not exist. */
async function scoped(env: Env, actor: Actor, appId: string | null) {
  if (appId !== null && !(await env.DB.prepare('SELECT 1 FROM apps WHERE id = ? AND owner = ? AND deleted IS NULL').bind(appId, actor.owner).first())) throw new CoreError(404, 'not_found', 'No such app');
  const ok = actor.type === 'session' ? appId === null : actor.type === 'app' && actor.appId === appId;
  if (!ok) throw new CoreError(403, 'forbidden', actor.type === 'session' ? 'The owner manages notifications for the super app only' : 'Only the owner, or the installed app itself, can manage its notifications');
}

// ---- encryption: RFC 8291 -----------------------------------------------------

const hkdf = async (salt: Bytes, ikm: ArrayBuffer | Bytes, info: Bytes, bits: number) =>
  crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), bits);

/** One aes128gcm record: salt, record size, our one-time public key, then the sealed payload. */
async function encrypt(payload: Bytes, p256dh: Bytes, auth: Bytes) {
  const ours = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])) as CryptoKeyPair;
  const ourPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ours.publicKey));
  const theirs = await crypto.subtle.importKey('raw', p256dh, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, ours.privateKey, 256);
  const ikm = await hkdf(auth, shared, join(text('WebPush: info\0'), p256dh, ourPublic), 256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, text('Content-Encoding: aes128gcm\0'), 128), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, text('Content-Encoding: nonce\0'), 96);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(payload, new Uint8Array([2]))); // 0x02: the last record, no padding
  return join(salt, new Uint8Array([0, 0, 16, 0, ourPublic.length]), ourPublic, new Uint8Array(sealed)); // record size 4096
}

// ---- VAPID: RFC 8292 -----------------------------------------------------------

/** Signs `Authorization` headers, one token per push service. */
async function vapid(env: Env) {
  const pub = unb64url(env.VAPID_PUBLIC_KEY);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE_KEY, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const tokens = new Map<string, string>();
  return async (endpoint: string) => {
    const aud = new URL(endpoint).origin;
    if (!tokens.has(aud)) {
      const claims = `${b64url(text(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))}.${b64url(text(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapidSubject(env) })))}`;
      tokens.set(aud, `${claims}.${b64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(claims)))}`);
    }
    return `vapid t=${tokens.get(aud)}, k=${env.VAPID_PUBLIC_KEY}`;
  };
}

// ---- the core ------------------------------------------------------------------

const device = async (r: DeviceRow): Promise<PushDevice> => ({ endpoint_hash: await sha256Hex(r.endpoint), created: r.created, last_ok: r.last_ok, failed: r.failed });

/** A path on the service worker's own origin, returned in its plain form. */
function sameOriginPath(url: unknown) {
  const bad = invalid('url', 'url is a path within the app, like "/" or "/recipes/3"');
  if (typeof url !== 'string' || url.length > MAX_URL || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) throw bad;
  const base = new URL('https://app.invalid');
  const parsed = new URL(url, base);
  if (parsed.origin !== base.origin) throw bad; // the parser drops control characters, so "/\t/host" is another site
  const path = parsed.pathname + parsed.search + parsed.hash;
  if (path.startsWith('//')) throw bad; // dot segments resolve: "/.//host" and "/%2e//host" become "//host", another site
  return path;
}

const decode = (field: string, value: unknown, length: number) => {
  try {
    const bytes = unb64url(String(value));
    if (bytes.length === length) return bytes;
  } catch {}
  throw invalid(field, `${field} is ${length} bytes, base64url`);
};

/** What a notification asks for, checked: the same rules for an agent, a script and a script's dry run. */
export function checkNotification(input: unknown): Required<NotificationInput> {
  const { title, body, url, ttl, urgency } = (input ?? {}) as Partial<NotificationInput>;
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE) throw invalid('title', `title is required, at most ${MAX_TITLE} characters`);
  if (typeof body !== 'string' || body.length > MAX_BODY) throw invalid('body', `body is text, at most ${MAX_BODY} characters`);
  if (ttl !== undefined && (!Number.isInteger(ttl) || ttl < 0 || ttl > MAX_TTL)) throw invalid('ttl', `ttl is whole seconds, 0 to ${MAX_TTL}`);
  if (urgency !== undefined && !URGENCIES.includes(urgency)) throw invalid('urgency', `urgency is one of ${URGENCIES.map((u) => `"${u}"`).join(', ')}`);
  return { title: title.trim(), body, url: sameOriginPath(url ?? '/'), ttl: ttl ?? MAX_TTL, urgency: urgency ?? DEFAULT_URGENCY };
}

export const push: PushCore = {
  async subscribe(env, actor, appId, sub) {
    await scoped(env, actor, appId);
    const { endpoint, keys } = (sub ?? {}) as Partial<PushSubscriptionInput>;
    let url: URL | null = null;
    try {
      url = new URL(String(endpoint));
    } catch {}
    if (typeof endpoint !== 'string' || endpoint.length > 2048 || url?.protocol !== 'https:') throw invalid('endpoint', 'endpoint is the https URL of the browser\'s push service');
    if (url.port || url.username || url.password || !isPushHost(url.hostname)) throw invalid('endpoint', 'endpoint is not the address of a browser push service (Google, Mozilla, Apple or Microsoft)');
    if (decode('keys.p256dh', keys?.p256dh, 65)[0] !== 4) throw invalid('keys.p256dh', 'keys.p256dh is an uncompressed P-256 key');
    decode('keys.auth', keys?.auth, 16);
    const holder = await env.DB.prepare('SELECT owner, app_id FROM push_subscriptions WHERE endpoint = ?').bind(endpoint).first<{ owner: string; app_id: string | null }>();
    // A browser makes a new endpoint for each origin, so one held by another app or owner was not this device's to give.
    if (holder && (holder.owner !== actor.owner || holder.app_id !== appId)) throw new CoreError(409, 'conflict', 'That push subscription belongs to another app. Subscribe again from this app.');
    const known = !!holder;
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE owner = ? AND app_id IS ?').bind(actor.owner, appId).first<number>('n');
    if (!known && count! >= MAX_DEVICES) throw new CoreError(409, 'conflict', `At most ${MAX_DEVICES} devices can get notifications. Turn them off on one you no longer use first.`);
    const row = await env.DB.prepare(
      `INSERT INTO push_subscriptions (id, owner, app_id, endpoint, p256dh, auth, created) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, failed = NULL, failure = NULL
       WHERE push_subscriptions.owner = excluded.owner AND push_subscriptions.app_id IS excluded.app_id
       RETURNING endpoint, created, last_ok, failed`,
    ).bind(crypto.randomUUID(), actor.owner, appId, endpoint, keys!.p256dh, keys!.auth, Date.now()).first<DeviceRow>();
    // Taken by another app between the check and the write: the WHERE kept the row as it was.
    if (!row) throw new CoreError(409, 'conflict', 'That push subscription belongs to another app. Subscribe again from this app.');
    return device(row);
  },

  async unsubscribe(env, actor, appId, endpoint) {
    await scoped(env, actor, appId);
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND owner = ? AND app_id IS ?').bind(String(endpoint), actor.owner, appId).run();
  },

  async list(env, actor, appId) {
    await scoped(env, actor, appId);
    const { results } = await env.DB.prepare('SELECT endpoint, created, last_ok, failed FROM push_subscriptions WHERE owner = ? AND app_id IS ? ORDER BY created').bind(actor.owner, appId).all<DeviceRow>();
    return Promise.all(results.map(device));
  },

  async send(env, owner, appId, payload, { ttl = MAX_TTL, urgency = DEFAULT_URGENCY } = {}) {
    const { results } = await env.DB.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE owner = ? AND app_id IS ?').bind(owner, appId).all<Row>();
    const result: PushResult = { devices: results.length, sent: 0, failed: 0, removed: 0 };
    if (!results.length) return result;
    const body = text(JSON.stringify(payload));
    const authorize = await vapid(env);
    const now = Date.now();
    const statements = await Promise.all(
      results.map(async (sub) => {
        let failure: string;
        try {
          const res = await fetch(sub.endpoint, {
            method: 'POST',
            headers: { authorization: await authorize(sub.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttl), urgency },
            body: await encrypt(body, unb64url(sub.p256dh), unb64url(sub.auth)),
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          });
          await res.body?.cancel();
          if (res.ok) {
            result.sent++;
            return env.DB.prepare('UPDATE push_subscriptions SET last_ok = ?, failed = NULL, failure = NULL WHERE id = ?').bind(now, sub.id);
          }
          if (res.status === 404 || res.status === 410) {
            result.removed++;
            return env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id);
          }
          failure = `The push service answered ${res.status}`;
        } catch (error) {
          failure = error instanceof Error ? error.message.slice(0, 200) : 'The push service could not be reached';
        }
        result.failed++;
        return env.DB.prepare('UPDATE push_subscriptions SET failed = ?, failure = ? WHERE id = ?').bind(now, failure, sub.id);
      }),
    );
    await env.DB.batch(statements);
    return result;
  },

  async notify(env, actor, appId, input) {
    if (actor.type !== 'agent' && actor.type !== 'script') throw new CoreError(403, 'forbidden', 'Only a connected agent or the app\'s script sends notifications from an app');
    // A script speaks for its own app only, and only if the owner granted it: the stored grants decide, not the caller.
    if (actor.type === 'script' && (actor.appId !== appId || !(await storedGrants(env, appId)).notify)) throw new CoreError(403, 'forbidden', 'this script may not send notifications');
    const { title, body, url, ttl, urgency } = checkNotification(input);
    if (!(await env.DB.prepare('SELECT 1 FROM apps WHERE id = ? AND owner = ? AND deleted IS NULL').bind(appId, actor.owner).first())) throw new CoreError(404, 'not_found', 'No such app');
    if (actor.type === 'script') await mustBeRunning(env, actor);

    // Nobody subscribed: nothing to send, so nothing is counted either.
    if (!(await env.DB.prepare('SELECT 1 FROM push_subscriptions WHERE owner = ? AND app_id = ?').bind(actor.owner, appId).first())) return { devices: 0, sent: 0, failed: 0, removed: 0 };

    // The limit is checked and the event written in one statement, so two calls at once cannot both take the last place.
    const since = Date.now() - WINDOW_MS;
    const counted = await env.DB.prepare(
      `INSERT INTO events (owner, app_id, actor_type, actor_id, actor_name, action, after, created, run_id)
       SELECT ?1, ?2, ?3, ?4, ?5, 'app.notify', ?6, ?7, ?10
       WHERE (SELECT COUNT(*) FROM events WHERE app_id = ?2 AND action = 'app.notify' AND created > ?8) < ?9`,
    ).bind(actor.owner, appId, actor.type, actor.id, actor.name, JSON.stringify({ title }), Date.now(), since, LIMIT, actor.type === 'script' ? actor.run : null).run();
    if (!counted.meta.changes) {
      const oldest = (await env.DB.prepare("SELECT MIN(created) AS at FROM events WHERE app_id = ? AND action = 'app.notify' AND created > ?").bind(appId, since).first<number>('at'))!;
      const again = oldest + WINDOW_MS;
      throw new CoreError(409, 'conflict', `This app has used its ${LIMIT} notifications for the last 24 hours. It can send again from ${new Date(again).toISOString()} (in about ${Math.max(1, Math.ceil((again - Date.now()) / 60_000))} minutes). Do not retry sooner.`);
    }
    return push.send(env, actor.owner, appId, { title, body, url }, { ttl, urgency });
  },

  async notifyApproval(env, owner, approval) {
    try {
      const name = approval.app_id ? await env.DB.prepare('SELECT name FROM apps WHERE id = ?').bind(approval.app_id).first<string>('name') : null;
      const reason = approval.reason.replace(/\s+/g, ' ').trim();
      await push.send(env, owner, null, {
        title: approvalHeadline(approval.agent_name, approval.payload, name ?? undefined),
        body: reason.length > REASON_CHARS ? `${reason.slice(0, REASON_CHARS - 1)}…` : reason || 'Tap to see what it wants to do.',
        url: `/approvals/${approval.id}`,
      });
    } catch (error) {
      console.error('approval push failed', error);
    }
  },
};
