import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type WebAuthnCredential,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { parse } from 'hono/utils/cookie';
import { CoreError, type AuthCore, type FreshAssertion, type Gates, type Owner } from '../contract';
import { rpId } from '../host';
import { guard } from './apps';
import { push } from './push';
import { checkUsername } from './users';

export const SESSION_COOKIE = '__Host-session';
export const APP_COOKIE = '__Host-app';
export const SESSION_TTL_MS = 30 * 86_400_000;
const CHALLENGE_TTL_MS = 5 * 60_000;
const NAME_MAX = 60; // a passkey's name

// Publishing is gated too: what an agent makes live runs on the owner's phone with the owner's records.
export const DEFAULT_GATES: Gates = { create_app: true, change_kinds: true, change_grants: true, publish: true };

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
export const sha256Hex = async (text: string) => hex(await sha256(text));
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/** `http` for localhost and its subdomains, `https` everywhere else. */
export const originOf = (host: string) => `${/^([a-z0-9-]+\.)*localhost(:\d+)?$/.test(host) ? 'http' : 'https'}://${host}`;
/** The origin a request arrived on: what a passkey assertion and the `Origin` header are checked against. */
export const requestOrigin = (req: Request) => originOf(new URL(req.url).host);

const cookie = (req: Request, name: string) => parse(req.headers.get('cookie') ?? '', name)[name];

async function saveChallenge(env: Env, challenge: string, purpose: string) {
  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE expires < ?').bind(now),
    env.DB.prepare('INSERT INTO challenges (id, challenge, purpose, expires) VALUES (?, ?, ?, ?)').bind(id, challenge, purpose, now + CHALLENGE_TTL_MS),
  ]);
  return id;
}

/** Single use: the row is gone whether or not what follows succeeds. */
export async function takeChallenge(env: Env, id: unknown) {
  const row = await env.DB.prepare('DELETE FROM challenges WHERE id = ? RETURNING challenge, purpose, expires')
    .bind(String(id))
    .first<{ challenge: string; purpose: string; expires: number }>();
  if (!row || row.expires < Date.now()) throw new CoreError(400, 'bad_request', 'The passkey challenge expired or was already used. Start again.');
  return row;
}

/** The token a signed-in owner carries in `__Host-session`. `passkeyId` is the passkey that signed in: removing it ends the session. */
export async function createSession(env: Env, owner: Owner, passkeyId?: string) {
  const token = randomToken();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, owner, passkey_id, created, expires) VALUES (?, ?, ?, ?, ?)').bind(await sha256Hex(token), owner, passkeyId ?? null, now, now + SESSION_TTL_MS),
  ]);
  return token;
}

/** The passkey this request's session signed in with, or null. */
export async function sessionPasskey(env: Env, req: Request) {
  const token = cookie(req, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare('SELECT passkey_id FROM sessions WHERE token_hash = ? AND expires > ?').bind(await sha256Hex(token), Date.now()).first<{ passkey_id: string | null }>();
  return row?.passkey_id ?? null;
}

export async function endSession(env: Env, req: Request) {
  const token = cookie(req, SESSION_COOKIE);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
}

/** The `purpose` of the assertion a signed-in owner makes before adding a passkey. */
export const ENROLL_PURPOSE = 'enroll-step-up';

const closed = () => new CoreError(403, 'forbidden', 'Enrollment is closed');

/** Registration options for one more passkey of `owner`, which the passkey picker shows as `username`. `purpose` binds the challenge to its ceremony. */
export async function registrationOptions(env: Env, owner: Owner, username: string, purpose: string) {
  const existing = await env.DB.prepare('SELECT id FROM passkeys WHERE owner = ?').bind(owner).all<{ id: string }>();
  const options = await generateRegistrationOptions({
    rpName: 'Handroll',
    rpID: rpId(env),
    userName: username,
    userID: new TextEncoder().encode(owner),
    excludeCredentials: existing.results.map((p) => ({ id: p.id })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { challenge_id: await saveChallenge(env, options.challenge, purpose), options };
}

/** Verifies a registration against a challenge already taken, and gives the statement that stores the passkey for `owner`. */
export async function verifiedPasskey(env: Env, req: Request, challenge: string, response: unknown, owner: Owner, name: unknown) {
  const result = await verifyRegistrationResponse({
    response: response as RegistrationResponseJSON,
    expectedChallenge: challenge,
    expectedOrigin: requestOrigin(req),
    expectedRPID: rpId(env),
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified || !result.registrationInfo) throw new CoreError(400, 'bad_request', 'The passkey could not be verified');
  const { id, publicKey, counter, transports } = result.registrationInfo.credential;
  const now = Date.now();
  // Unnamed, it is named by the day it was added (UTC), which says more than a bare "Passkey". It can be renamed later.
  const day = new Date(now).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, NAME_MAX) : `Passkey added ${day}`;
  const insert = env.DB.prepare('INSERT INTO passkeys (id, owner, public_key, counter, transports, name, created) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, owner, publicKey, counter, JSON.stringify(transports ?? []), label, now);
  return { id, insert };
}

/** Tells the owner's super-app devices that their account has one more passkey. Never rejects. */
export async function passkeyAdded(env: Env, owner: Owner) {
  try {
    await push.send(env, owner, null, { title: 'A passkey was added to your Handroll', body: 'If this was not you, remove it in Settings.', url: '/settings' });
  } catch (error) {
    console.error('passkey push failed', error);
  }
}

/**
 * The setup secret, compared in constant time, and whether it opens anything: the admin while they have no passkey
 * (the admin's row is returned), or a database with no user (null). Anything else is closed.
 */
async function setupOpen(env: Env, setupSecret: unknown) {
  if (typeof setupSecret !== 'string' || !env.SETUP_SECRET) throw closed();
  // Hashing first gives timingSafeEqual the equal lengths it needs.
  // The cast: tsconfig has no "lib", so `crypto` resolves to the DOM type, which lacks the Workers-only timingSafeEqual.
  const subtle = crypto.subtle as unknown as { timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean };
  if (!subtle.timingSafeEqual(await sha256(setupSecret), await sha256(env.SETUP_SECRET))) throw closed();
  const admin = await env.DB.prepare('SELECT id, username FROM users WHERE admin = 1 ORDER BY created LIMIT 1').first<{ id: string; username: string | null }>();
  if (admin ? await env.DB.prepare('SELECT 1 FROM passkeys WHERE owner = ?').bind(admin.id).first() : await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first()) throw closed();
  return admin;
}

type EnrollBody = { setup_secret?: unknown; username?: unknown; assert_challenge_id?: unknown; assertion?: unknown; challenge_id?: unknown; response?: unknown; name?: unknown };

/**
 * Who may enrol a passkey. Signed in: the owner, after a fresh touch of a passkey they already have. Otherwise the
 * setup secret: for the admin while they have no passkey, or, on a database with no user, for the first user, who
 * becomes the admin with the username they chose. Each way leaves its own challenge purpose, which verify checks.
 */
export async function enrollOptions(env: Env, req: Request, body: EnrollBody) {
  const session = await auth.session(env, req);
  if (session) {
    if (body.assert_challenge_id === undefined || body.assertion === undefined) throw new CoreError(403, 'forbidden', 'Confirm with a passkey you already have first.');
    const proof = await auth.verifyAssertion(env, String(body.assert_challenge_id), ENROLL_PURPOSE, body.assertion, requestOrigin(req));
    if (proof.owner !== session.owner) throw new CoreError(403, 'forbidden', 'That passkey belongs to someone else');
    return registrationOptions(env, session.owner, session.username || 'Handroll', `enroll:${session.owner}`);
  }
  // With no passkey left, the admin gets the new one and keeps their apps and records: the way back in after a
  // passkey is lost or the RP ID changes. An account from before accounts has no username until it picks one.
  const admin = await setupOpen(env, body.setup_secret);
  if (admin) return registrationOptions(env, admin.id, admin.username || 'Handroll', `setup:${admin.id}:`);
  const username = await checkUsername(env, body.username);
  const owner = crypto.randomUUID();
  return registrationOptions(env, owner, username, `setup:${owner}:${username}`);
}

/** Stores the passkey; on an empty database it also creates the admin and their settings. `signedIn` is false when the caller still needs a session. */
export async function enrollVerify(env: Env, req: Request, body: EnrollBody) {
  const session = await auth.session(env, req);
  if (!session) await setupOpen(env, body.setup_secret);
  const challenge = await takeChallenge(env, body.challenge_id);
  const setup = /^setup:([^:]+):(.*)$/.exec(challenge.purpose);
  if (session ? challenge.purpose !== `enroll:${session.owner}` : !setup) throw new CoreError(403, 'forbidden', session ? 'Confirm with a passkey you already have first.' : 'Enrollment is closed');
  const owner = session?.owner ?? setup![1]!;
  const username = setup?.[2] ?? '';
  const passkey = await verifiedPasskey(env, req, challenge.challenge, body.response, owner, body.name);
  // The conditions are checked again inside the batch, so two enrollments racing with the secret make one passkey or one admin.
  const statements = session
    ? [passkey.insert]
    : username
      ? [
          guard(env, 'NOT EXISTS (SELECT 1 FROM users)'),
          env.DB.prepare('INSERT INTO users (id, username, admin, created) VALUES (?, ?, 1, ?)').bind(owner, username, Date.now()),
          env.DB.prepare('INSERT INTO settings (owner, gates) VALUES (?, ?)').bind(owner, JSON.stringify(DEFAULT_GATES)),
          passkey.insert,
        ]
      : [guard(env, 'NOT EXISTS (SELECT 1 FROM passkeys WHERE owner = ?)', owner), passkey.insert];
  await env.DB.batch(statements).catch((error) => {
    if (!session && String(error).includes('malformed JSON')) throw closed();
    throw error;
  });
  if (session) await passkeyAdded(env, owner);
  return { owner, signedIn: !!session, passkeyId: passkey.id };
}

/** The `purpose` of the assertion that removing a passkey needs. */
export const PASSKEY_PURPOSE = 'remove-passkey';

/** Give one of the owner's passkeys a new name: trimmed, 1 to 60 characters. */
export async function renamePasskey(env: Env, owner: Owner, id: string, name: unknown) {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || clean.length > NAME_MAX) throw new CoreError(422, 'invalid', `Give the passkey a name of 1 to ${NAME_MAX} characters.`, { field: 'name' });
  const done = await env.DB.prepare('UPDATE passkeys SET name = ? WHERE id = ? AND owner = ?').bind(clean, id, owner).run();
  if (!done.meta.changes) throw new CoreError(404, 'not_found', 'No such passkey');
}

/**
 * Remove one of the owner's passkeys, for a lost or replaced device. It takes a fresh touch of any of the owner's
 * passkeys (`PASSKEY_PURPOSE`), not only the session. The sessions that passkey signed in and the installed-app tokens it
 * issued end with it. The last passkey stays (409): with none, only the setup secret gets back in.
 */
export async function removePasskey(env: Env, owner: Owner, id: string, assertion: FreshAssertion) {
  const proof = await auth.verifyAssertion(env, assertion?.challengeId, PASSKEY_PURPOSE, assertion?.response, assertion?.origin);
  if (proof.owner !== owner) throw new CoreError(403, 'forbidden', 'That passkey belongs to someone else');
  await dropPasskey(env, owner, id);
}

/** Removes one of the owner's passkeys and what it signed in. The last one stays (409). */
export async function dropPasskey(env: Env, owner: Owner, id: string) {
  // One transaction: the count is read as the row goes, and what it signed in ends only if it really went.
  const gone = 'NOT EXISTS (SELECT 1 FROM passkeys WHERE id = ?)';
  const [removed] = await env.DB.batch([
    env.DB.prepare('DELETE FROM passkeys WHERE id = ? AND owner = ? AND (SELECT COUNT(*) FROM passkeys WHERE owner = ?) > 1').bind(id, owner, owner),
    env.DB.prepare(`UPDATE app_tokens SET revoked = ? WHERE owner = ? AND type = 'installed' AND actor_id = ? AND revoked IS NULL AND ${gone}`).bind(Date.now(), owner, id, id),
    env.DB.prepare(`DELETE FROM sessions WHERE owner = ? AND passkey_id = ? AND ${gone}`).bind(owner, id, id),
  ]);
  if (removed!.meta.changes) return;
  if (await env.DB.prepare('SELECT 1 FROM passkeys WHERE id = ? AND owner = ?').bind(id, owner).first()) {
    throw new CoreError(409, 'conflict', 'This is your only passkey, so removing it would lock you out. Add another passkey first, then remove this one.');
  }
  throw new CoreError(404, 'not_found', 'No such passkey');
}

/** The stored hash of this request's session cookie, or null without one. */
export const sessionHash = async (req: Request) => {
  const token = cookie(req, SESSION_COOKIE);
  return token ? sha256Hex(token) : null;
};

/** A raw app token (cookie value, or `?t=` on a preview host) → its actor, if it is live and for this app. */
export async function appTokenActor(env: Env, token: string, appId: string) {
  const row = await env.DB.prepare(
    `SELECT t.owner, t.type, t.actor_id, t.actor_name FROM app_tokens t JOIN apps a ON a.id = t.app_id AND a.owner = t.owner AND a.deleted IS NULL
     WHERE t.token_hash = ? AND t.app_id = ? AND t.revoked IS NULL AND (t.expires IS NULL OR t.expires > ?)`,
  )
    .bind(await sha256Hex(token), appId, Date.now())
    .first<{ owner: string; type: 'installed' | 'preview'; actor_id: string; actor_name: string }>();
  if (!row) return null;
  return { type: row.type === 'installed' ? ('app' as const) : ('preview' as const), owner: row.owner, id: row.actor_id, name: row.actor_name, appId };
}

/**
 * A preview link's `?t=` opens the draft once. The first open spends it and mints the cookie's own token, which ends
 * when the link would have; the link, which sits in logs, browser history and tool transcripts, is then worth nothing.
 * One statement spends it, so two opens racing get one cookie between them. Null if it was spent, expired or is not
 * a live preview token for this app.
 */
export async function exchangePreviewToken(env: Env, token: string, appId: string) {
  const now = Date.now();
  const spent = await env.DB.prepare(
    `UPDATE app_tokens SET revoked = ? WHERE token_hash = ? AND app_id = ? AND type = 'preview' AND revoked IS NULL AND expires > ?
       AND EXISTS (SELECT 1 FROM apps a WHERE a.id = app_tokens.app_id AND a.deleted IS NULL)
     RETURNING owner, actor_id, actor_name, expires`,
  )
    .bind(now, await sha256Hex(token), appId, now)
    .first<{ owner: string; actor_id: string; actor_name: string; expires: number }>();
  if (!spent) return null;
  const ttlMs = spent.expires - now;
  const cookie = await auth.issueAppToken(env, { owner: spent.owner, appId, type: 'preview', actorId: spent.actor_id, actorName: spent.actor_name, ttlMs });
  return { token: cookie, ttlMs };
}

export const auth: AuthCore = {
  async session(env, req) {
    const token = cookie(req, SESSION_COOKIE);
    if (!token) return null;
    const row = await env.DB.prepare('SELECT s.owner, u.username FROM sessions s JOIN users u ON u.id = s.owner WHERE s.token_hash = ? AND s.expires > ? AND u.suspended IS NULL').bind(await sha256Hex(token), Date.now()).first<{ owner: string; username: string | null }>();
    // One owner, one person: events read "You", and the id is the owner so it survives signing in again. A suspended
    // owner has no session until the admin lifts it.
    return row ? { type: 'session', owner: row.owner, id: row.owner, name: 'You', username: row.username ?? '' } : null;
  },

  async appToken(env, req, appId) {
    const token = cookie(req, APP_COOKIE);
    return token ? appTokenActor(env, token, appId) : null;
  },

  async issueAppToken(env, t) {
    const token = randomToken();
    const now = Date.now();
    await env.DB.prepare('INSERT INTO app_tokens (token_hash, owner, app_id, type, actor_id, actor_name, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(await sha256Hex(token), t.owner, t.appId, t.type, t.actorId, t.actorName, now, t.ttlMs === undefined ? null : now + Math.max(0, t.ttlMs || 0)) // only an absent ttl never expires
      .run();
    return token;
  },

  async assertionOptions(env, purpose, owner) {
    // Sign-in knows no owner yet, so it names no passkey and the browser offers every one it holds for the RP.
    // That can include passkeys this Handroll cannot verify: one removed in Settings, or another environment's.
    // Where the owner is known, the browser is told their passkeys and offers only those.
    const known = owner ? (await env.DB.prepare('SELECT id, transports FROM passkeys WHERE owner = ?').bind(owner).all<{ id: string; transports: string | null }>()).results : [];
    const options = await generateAuthenticationOptions({
      rpID: rpId(env),
      userVerification: 'required',
      allowCredentials: known.map((p) => ({ id: p.id, transports: JSON.parse(p.transports ?? '[]') as WebAuthnCredential['transports'] })),
    });
    return { challengeId: await saveChallenge(env, options.challenge, purpose), options };
  },

  async verifyAssertion(env, challengeId, purpose, response, expectedOrigin) {
    const challenge = await takeChallenge(env, challengeId);
    const refused = new CoreError(401, 'unauthenticated', 'The passkey could not be verified');
    const assertion = response as AuthenticationResponseJSON;
    if (challenge.purpose !== purpose || typeof assertion?.id !== 'string') throw refused;
    const passkey = await env.DB.prepare('SELECT id, owner, public_key, counter, transports, name FROM passkeys WHERE id = ?')
      .bind(assertion.id)
      .first<{ id: string; owner: string; public_key: ArrayBuffer | number[]; counter: number; transports: string | null; name: string }>();
    // The browser offered a passkey that is not in this Handroll: say so, since trying the same one again cannot work.
    if (!passkey) throw new CoreError(401, 'unauthenticated', 'This Handroll does not know that passkey. Try again and choose a different one.');
    const result = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: challenge.challenge,
      expectedOrigin,
      expectedRPID: rpId(env),
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(passkey.public_key),
        counter: passkey.counter,
        transports: JSON.parse(passkey.transports ?? '[]') as WebAuthnCredential['transports'],
      },
      requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified) throw refused;
    await env.DB.prepare('UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ?').bind(result.authenticationInfo.newCounter, Date.now(), passkey.id).run();
    return { owner: passkey.owner, passkeyId: passkey.id, passkeyName: passkey.name };
  },

  async registerAgent(env, a) {
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO agents (id, owner, name, client_id, grant_id, redirect_uri, opens, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(id, a.owner, a.name, a.clientId, a.grantId, a.redirectUri ?? null, a.opens ?? null, Date.now()).run();
    return { id };
  },
};
