import { CoreError, GRANT_CODE_TTL_MS, type GrantCore, type Owner } from '../contract';
import { appHost, superHost } from '../host';
import { auth, originOf, sha256Hex } from './auth';

// The grant as a redirect: `GrantCore` in src/contract.ts says what each step does.

const EXPIRED = 'That link expired. Open the app again.';
const HASH = /^[0-9a-f]{64}$/;

/** A path on the app's own host: one leading `/`, then no second slash or backslash, and no control character anywhere. */
export const isGrantPath = (path: unknown): path is string => typeof path === 'string' && path.length <= 2048 && /^\/(?![/\\])/.test(path) && !/[\\\x00-\x1f\x7f]/.test(path);

/** 400 unless `stateHash` is a sha-256 hash in hex and `path` is a path on the app's own host. */
export function checkGrant(stateHash: unknown, path: unknown): asserts stateHash is string {
  if (typeof stateHash !== 'string' || !HASH.test(stateHash)) throw new CoreError(400, 'bad_request', 'The state is not a sha-256 hash');
  if (!isGrantPath(path)) throw new CoreError(400, 'bad_request', 'The path must start with one /');
}

const randomCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/**
 * The app /grant asks about: its name and owner, and its live host, built from its slug and the owner's username.
 * Null when there is no such app, it is deleted, its owner has no username yet, or its owner is suspended.
 */
export async function grantApp(env: Env, appId: unknown) {
  if (typeof appId !== 'string') return null;
  const row = await env.DB.prepare('SELECT a.id, a.name, a.owner, a.slug, u.username FROM apps a JOIN users u ON u.id = a.owner WHERE a.id = ? AND a.deleted IS NULL AND u.suspended IS NULL')
    .bind(appId)
    .first<{ id: string; name: string; owner: Owner; slug: string; username: string | null }>();
  if (!row?.username) return null;
  return { id: row.id, name: row.name, owner: row.owner, origin: originOf(appHost(env, row.slug, row.username)) };
}


export const grantCodes: GrantCore = {
  async start(env, appId, stateHash, path) {
    checkGrant(stateHash, path);
    return `${originOf(superHost(env))}/grant?${new URLSearchParams({ app: appId, state: stateHash, path })}`;
  },

  async issue(env, who, appId, stateHash, path) {
    checkGrant(stateHash, path);
    const app = await grantApp(env, appId);
    if (!app) throw new CoreError(404, 'not_found', 'No app here');
    if (app.owner !== who.owner) throw new CoreError(403, 'forbidden', 'This app belongs to another Handroll account');
    const code = randomCode();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM grant_codes WHERE expires <= ?').bind(now),
      env.DB.prepare('INSERT INTO grant_codes (code_hash, app_id, owner, actor_id, actor_name, state_hash, path, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(
        await sha256Hex(code),
        app.id,
        app.owner,
        who.id,
        who.name,
        stateHash,
        path,
        now + GRANT_CODE_TTL_MS,
      ),
    ]);
    return `${app.origin}/auth/grant/callback?${new URLSearchParams({ code })}`;
  },

  async redeem(env, code, appId, state) {
    const expired = new CoreError(400, 'bad_request', EXPIRED);
    if (typeof code !== 'string' || !code || !state) throw expired;
    // Presenting a code spends it, whatever else is wrong: one statement, so two racing get it once between them.
    const row = await env.DB.prepare('DELETE FROM grant_codes WHERE code_hash = ? RETURNING app_id, owner, actor_id, actor_name, state_hash, path, expires')
      .bind(await sha256Hex(code))
      .first<{ app_id: string; owner: Owner; actor_id: string; actor_name: string; state_hash: string; path: string; expires: number }>();
    if (!row || row.app_id !== appId || row.expires <= Date.now() || row.state_hash !== (await sha256Hex(state))) throw expired;
    const token = await auth.issueAppToken(env, { owner: row.owner, appId, type: 'installed', actorId: row.actor_id, actorName: row.actor_name });
    return { token, path: row.path };
  },
};
