import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { CoreError, SECRET_PURPOSE, type Actor, type ConnectionInput, type ConnectorKeyInput, type DuplicateInput, type Gates, type PushSubscriptionInput } from '../contract';
import { apps, iconVersion } from '../core/apps';
import { approvals } from '../core/approvals';
import { PASSKEY_PURPOSE, SESSION_COOKIE, auth, originOf, removePasskey, renamePasskey, requestOrigin, sessionPasskey, sha256Hex } from '../core/auth';
import { versionDiff } from '../core/diff';
import { events } from '../core/events';
import { redirectUrl } from '../core/oauth';
import { push } from '../core/push';
import { records } from '../core/records';
import { requests } from '../core/requests';
import { scripts } from '../core/scripts';
import { secrets } from '../core/secrets';
import { users } from '../core/users';
import { revokeAgent } from '../mcp/grants';
import { starterPrompt } from '../mcp/instructions';
import * as q from './queries';
import { copies } from './copies';
import { data } from './data';
import { devices } from './devices';
import { examples } from './examples';
import { superHost } from '../host';

type Session = Extract<Actor, { type: 'session' }>;

// /s/*: the JSON the super app reads and writes. Thin over core; only a passkey session gets in,
// so an agent or app credential can never reach it.
export const api = new Hono<{ Bindings: Env; Variables: { me: Session } }>();

api.onError((error, c) => {
  if (error instanceof CoreError) return c.json(error.toJSON(), error.status);
  throw error;
});

api.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', c.res.headers.get('Cache-Control') ?? 'no-store');
});

// The app's first question. Signed out is a plain answer, not a 401: a failed request would be logged as a browser
// error on the sign-in screen. `first_run` is true only while there is no user at all, so the app offers set-up.
// Signed in, it says who this is (`username` is '' until one is picked) and carries what the "Connect an agent" card
// shows: the MCP address and the starter message.
api.get('/me', async (c) => {
  const me = await auth.session(c.env, c.req.raw);
  const first_run = !(await q.hasUser(c.env));
  if (!me) return c.json({ signed_in: false, first_run });
  const admin = await q.isAdmin(c.env, me.owner);
  return c.json({ signed_in: true, name: me.name, username: me.username, admin, first_run, approval_view: c.env.APPROVAL_VIEW, mcp_url: `${originOf(superHost(c.env))}/mcp`, starter: starterPrompt() });
});

/** What ties a connection being set up to this browser session: the hash of its cookie, as `sessions` holds it. */
const sessionOf = async (c: Context<{ Bindings: Env; Variables: { me: Session } }>) => sha256Hex(getCookie(c, SESSION_COOKIE) ?? '');

// Where a service sends the owner back after they sign in to it. The only route here a browser navigates to, so it
// answers with a redirect, never JSON: always to Settings on this origin, with one fixed word for how it went.
// Nothing the service sent (the code, an error, a description) is in that address, a log or the page.
api.get('/connections/callback', async (c) => {
  const done = (query: string) => c.redirect(`${requestOrigin(c.req.raw)}/settings?${query}`, 303);
  try {
    const me = await auth.session(c.env, c.req.raw);
    if (!me) return done('connection=expired');
    const view = await secrets.finishConnection(c.env, me, await sessionOf(c), { state: c.req.query('state'), code: c.req.query('code') });
    return done(`connected=${encodeURIComponent(view.name)}`);
  } catch (error) {
    return done(`connection=${error instanceof CoreError && error.code === 'bad_request' ? 'expired' : 'refused'}`);
  }
});

api.use('*', async (c, next) => {
  const me = await auth.session(c.env, c.req.raw);
  if (!me) throw new CoreError(401, 'unauthenticated', 'Sign in first');
  if (c.req.method !== 'GET' && c.req.header('origin') !== requestOrigin(c.req.raw)) throw new CoreError(403, 'forbidden', 'Cross-site request refused');
  c.set('me', me);
  await next();
});

// The admin's routes are not there for anyone else. This stands before the routers below, so it covers theirs too.
api.use('/admin/*', async (c, next) => {
  if (!(await q.isAdmin(c.env, c.var.me.owner))) throw new CoreError(404, 'not_found', 'No such page');
  await next();
});

// Routers in files of their own. They sit behind the session check above.
api.route('/', examples);
api.route('/', copies);
api.route('/', data);
api.route('/', devices);

const body = (c: { req: { json<T>(): Promise<T> } }) => c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
const number = (v: string | undefined) => (v === undefined || v === '' ? undefined : Number(v));

api.get('/apps', async (c) => c.json({ apps: await apps.list(c.env, c.var.me) }));
api.get('/apps/:ref', async (c) => c.json(await apps.get(c.env, c.var.me, c.req.param('ref'))));
api.delete('/apps/:id', async (c) => {
  await apps.remove(c.env, c.var.me, c.req.param('id'));
  return c.json({ ok: true });
});

// The icon is app-written SVG: served as its own response that can load and run nothing, for use through <img>.
api.get('/apps/:id/icon.svg', async (c) => {
  const svg = await q.icon(c.env, c.var.me.owner, c.req.param('id'));
  if (!svg) throw new CoreError(404, 'not_found', 'No such app');
  // The address names the icon (`icon_url`), so it is kept for good. An address without its hash, or with an old one, is answered but always asked about again.
  const named = c.req.query('v') === (await iconVersion(svg));
  return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': named ? 'private, max-age=31536000, immutable' : 'private, no-cache', 'X-Content-Type-Options': 'nosniff' } });
});

// A rollback is a publish of an earlier version.
api.post('/apps/:id/publish', async (c) => {
  const { version } = await body(c);
  if (!Number.isInteger(version)) throw new CoreError(422, 'invalid', 'version must be a whole number', { field: 'version' });
  return c.json(await apps.publish(c.env, c.var.me, c.req.param('id'), version as number, 'Went back to an earlier version'));
});

// What making `to` live would change for someone on `from` (left out: the live version). The consent screen for a
// publish reads it. Made from the stored files, never from git, so it answers with Artifacts off too.
api.get('/apps/:id/diff', async (c) => {
  const [to, from] = [number(c.req.query('to')), number(c.req.query('from'))];
  if (to === undefined || !Number.isInteger(to)) throw new CoreError(422, 'invalid', 'to must be a version number', { field: 'to' });
  if (from !== undefined && !Number.isInteger(from)) throw new CoreError(422, 'invalid', 'from must be a version number', { field: 'from' });
  return c.json(await versionDiff(c.env, c.var.me, c.req.param('id'), { to, ...(from !== undefined && { from }) }));
});

// "Clone with git" on the app page: a token for an hour and the address to clone from. Shown once; nothing here stores it.
api.post('/apps/:id/git', async (c) => {
  const { scope = 'read' } = await body(c);
  if (scope !== 'read' && scope !== 'write') throw new CoreError(422, 'invalid', 'scope must be "read" or "write"', { field: 'scope' });
  return c.json(await apps.gitAccess(c.env, c.var.me, c.req.param('id'), scope));
});

// "Make a copy": a new app that starts from this one's live files. A session is never gated, so the answer is the new app.
api.post('/apps/:id/duplicate', async (c) => {
  const { slug, name } = await body(c);
  const made = await apps.duplicate(c.env, c.var.me, c.req.param('id'), { slug, name } as DuplicateInput, '');
  if (made.status !== 'applied') throw new CoreError(409, 'conflict', 'The copy was not made');
  return c.json(made.value, 201);
});

api.post('/apps/:id/undo', async (c) => {
  const { event_id } = await body(c);
  if (!Number.isInteger(event_id)) throw new CoreError(422, 'invalid', 'event_id must be a whole number', { field: 'event_id' });
  return c.json(await records.undo(c.env, c.var.me, c.req.param('id'), event_id as number));
});

api.post('/apps/:id/script/pause', async (c) => c.json(await scripts.setPaused(c.env, c.var.me, c.req.param('id'), true)));
api.post('/apps/:id/script/resume', async (c) => c.json(await scripts.setPaused(c.env, c.var.me, c.req.param('id'), false)));
api.get('/apps/:id/runs/:run', async (c) => c.json(await scripts.getRun(c.env, c.var.me, c.req.param('id'), c.req.param('run'))));
// Every write of one script run, reversed together or not at all.
api.post('/apps/:id/runs/:run/undo', async (c) => c.json(await records.undoRun(c.env, c.var.me, c.req.param('id'), c.req.param('run'))));

// What the app's script sent out, or tried to: newest first.
api.get('/apps/:id/egress', async (c) => c.json({ requests: await q.egress(c.env, c.var.me.owner, c.req.param('id')) }));

api.get('/apps/:id/trash', async (c) => {
  const id = c.req.param('id');
  const { records: list, cursor } = await records.list(c.env, c.var.me, id, { deleted: true, cursor: c.req.query('cursor'), limit: number(c.req.query('limit')) });
  const undo = await q.deleteEvents(c.env, c.var.me.owner, id, list.map((r) => r.id));
  return c.json({ records: list.map((r) => ({ ...r, delete_event: undo.get(r.id) ?? null })), cursor });
});

api.delete('/apps/:id/records/:rid', async (c) => {
  await records.purge(c.env, c.var.me, c.req.param('id'), c.req.param('rid'));
  return c.json({ ok: true });
});

api.get('/events', async (c) => c.json(await events.list(c.env, c.var.me, { appId: c.req.query('app'), cursor: number(c.req.query('cursor')), limit: number(c.req.query('limit')) })));

const STATUSES = ['pending', 'approved', 'denied'] as const;
api.get('/approvals', async (c) => {
  const status = STATUSES.find((s) => s === c.req.query('status'));
  return c.json({ approvals: await approvals.list(c.env, c.var.me, status) });
});
api.get('/approvals/:id', async (c) => c.json(await approvals.get(c.env, c.var.me, c.req.param('id'))));
// The icon a new app or identity change proposes, for the owner to see before deciding. Served like an app's own icon.
api.get('/approvals/:id/icon.svg', async (c) => {
  const { payload } = await approvals.get(c.env, c.var.me, c.req.param('id'));
  const icon = payload.type === 'change_identity' ? payload.icon : payload.type === 'create_app' ? payload.app.icon : undefined;
  if (!icon) throw new CoreError(404, 'not_found', 'This approval proposes no icon');
  return new Response(icon, { headers: { 'Content-Type': 'image/svg+xml', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
});
api.post('/approvals/:id/decide', async (c) => {
  const { approve } = await body(c);
  if (typeof approve !== 'boolean') throw new CoreError(422, 'invalid', 'approve must be true or false', { field: 'approve' });
  return c.json(await approvals.decide(c.env, c.var.me, c.req.param('id'), approve));
});

api.get('/settings/gates', async (c) => c.json(await approvals.gates(c.env, c.var.me.owner)));
api.put('/settings/gates', async (c) => c.json(await approvals.setGates(c.env, c.var.me, (await body(c)) as unknown as Gates)));

api.get('/agents', async (c) => c.json({ agents: await q.agents(c.env, c.var.me.owner) }));
api.delete('/agents/:id', async (c) => {
  await q.agentExists(c.env, c.var.me.owner, c.req.param('id'));
  await revokeAgent(c.env, c.var.me.owner, c.req.param('id'));
  return c.json({ ok: true });
});

// This device finds itself in `devices` by the sha-256 of its own push endpoint, so the endpoints stay on the devices.
api.get('/push', async (c) => c.json({ public_key: c.env.VAPID_PUBLIC_KEY, devices: await push.list(c.env, c.var.me, null) }));
api.post('/push', async (c) => c.json(await push.subscribe(c.env, c.var.me, null, (await body(c)) as unknown as PushSubscriptionInput), 201));
api.delete('/push', async (c) => {
  await push.unsubscribe(c.env, c.var.me, null, (await body(c)).endpoint as string);
  return c.json({ ok: true });
});

// The ask boxes save what was asked before the words go to an agent; the agent can read it back over MCP.
// The box makes the request's id itself, so the link it opens in the same tap can name the request.
api.post('/requests', async (c) => {
  const { id, text, app_id } = await body(c);
  if (typeof text !== 'string') throw new CoreError(422, 'invalid', 'text must be a string', { field: 'text' });
  if (app_id !== undefined && app_id !== null && typeof app_id !== 'string') throw new CoreError(422, 'invalid', 'app_id must be a string', { field: 'app_id' });
  if (id !== undefined && typeof id !== 'string') throw new CoreError(422, 'invalid', 'id must be a string', { field: 'id' });
  return c.json(await requests.add(c.env, c.var.me, text, app_id ?? null, id), 201);
});

// Keys for other services, and connections to them. A value goes in and never comes out: no route here returns one. `used_by` names the
// apps whose scripts are allowed to use each key, for the list and for the question before one is removed.
api.get('/secrets', async (c) => {
  const [keys, users] = await Promise.all([secrets.list(c.env, c.var.me), q.keyUsers(c.env, c.var.me.owner)]);
  return c.json({ keys: keys.map((k) => ({ ...k, used_by: users.get(k.name) ?? [] })), redirect_url: redirectUrl(c.env) });
});
// Saving takes the passkey again, not only the session: the challenge made here is signed by the browser and spent by the save.
api.post('/secrets/options', async (c) => c.json(await auth.assertionOptions(c.env, SECRET_PURPOSE, c.var.me.owner)));
api.post('/secrets', async (c) => {
  const { name, host, header, scheme, value, challengeId, response } = await body(c);
  return c.json(await secrets.save(c.env, c.var.me, { name, host, header, scheme, value } as ConnectorKeyInput, { challengeId: String(challengeId ?? ''), response, origin: requestOrigin(c.req.raw) }), 201);
});
// Connecting a service takes the passkey too (the same challenge as saving a key). The answer is the service's own
// sign-in address for the browser to go to; the service sends the owner back to /s/connections/callback.
const proof = (c: Context, b: Record<string, unknown>) => ({ challengeId: String(b.challengeId ?? ''), response: b.response, origin: requestOrigin(c.req.raw) });
api.post('/connections', async (c) => {
  const b = await body(c);
  const { name, host, authorization_url, token_url, client_id, client_secret, scopes, client_auth } = b;
  return c.json(await secrets.connect(c.env, c.var.me, { name, host, authorization_url, token_url, client_id, client_secret, scopes, client_auth } as ConnectionInput, proof(c, b), await sessionOf(c)));
});
api.post('/connections/:name/reconnect', async (c) => c.json(await secrets.reconnect(c.env, c.var.me, c.req.param('name'), proof(c, await body(c)), await sessionOf(c))));
api.delete('/secrets/:name', async (c) => {
  await secrets.remove(c.env, c.var.me, c.req.param('name'));
  return c.json({ ok: true });
});

// An account that has no username yet picks one, once.
api.post('/username', async (c) => {
  await users.claimUsername(c.env, c.var.me, (await body(c)).username);
  return c.json({ ok: true });
});

// Passkeys. `current` marks the one this session signed in with. Removing one takes a fresh touch of a passkey, made
// from the challenge here, not only the session. Adding one is /auth/enroll/*.
api.get('/passkeys', async (c) => {
  const [passkeys, current] = await Promise.all([q.passkeys(c.env, c.var.me.owner), sessionPasskey(c.env, c.req.raw)]);
  return c.json({ passkeys: passkeys.map((p) => ({ ...p, current: p.id === current })) });
});
api.post('/passkeys/options', async (c) => c.json(await auth.assertionOptions(c.env, PASSKEY_PURPOSE, c.var.me.owner)));
api.patch('/passkeys/:id', async (c) => {
  await renamePasskey(c.env, c.var.me.owner, c.req.param('id'), (await body(c)).name);
  return c.json({ ok: true });
});
api.delete('/passkeys/:id', async (c) => {
  await removePasskey(c.env, c.var.me.owner, c.req.param('id'), proof(c, await body(c)));
  return c.json({ ok: true });
});
api.post('/sessions/end-all', async (c) => {
  await users.sessions.endAll(c.env, c.var.me, c.req.raw);
  return c.json({ ok: true });
});

// The admin: invites and the people who have accounts.
api.get('/admin/invites', async (c) => c.json({ invites: await users.invites.list(c.env, c.var.me) }));
api.post('/admin/invites', async (c) => {
  const { kind, note, owner, expires } = await body(c);
  return c.json(await users.invites.create(c.env, c.var.me, { kind, note, owner, expires } as Parameters<typeof users.invites.create>[2]), 201);
});
api.delete('/admin/invites/:id', async (c) => {
  await users.invites.revoke(c.env, c.var.me, c.req.param('id'));
  return c.json({ ok: true });
});
api.get('/admin/users', async (c) => c.json({ users: await users.users.list(c.env, c.var.me) }));
api.post('/admin/users/:id/suspend', async (c) => {
  const { on } = await body(c);
  if (typeof on !== 'boolean') throw new CoreError(422, 'invalid', 'on must be true or false', { field: 'on' });
  await users.users.suspend(c.env, c.var.me, c.req.param('id'), on);
  return c.json({ ok: true });
});

api.get('/feedback', async (c) => c.json({ feedback: await q.feedback(c.env, c.var.me.owner) }));
api.post('/feedback/:id/triage', async (c) => {
  await q.triage(c.env, c.var.me.owner, c.req.param('id'));
  return c.json({ ok: true });
});
