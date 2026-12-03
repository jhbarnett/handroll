import { Hono, type Context } from 'hono';
import { CoreError, type PushSubscriptionInput } from '../contract';
import { apps } from '../core/apps';
import { auth } from '../core/auth';
import { push } from '../core/push';
import { records } from '../core/records';
import type { HostingEnv } from './routes';

// /api on an app host: a thin layer over the records core. The core enforces scope.

/** The cookie's actor, if it is the right kind for this host: an installed-app token live, a preview token on preview. */
export async function actorOf(c: Context<HostingEnv>) {
  const actor = await auth.appToken(c.env, c.req.raw, c.get('app').id);
  return actor && actor.type === (c.get('preview') ? 'preview' : 'app') ? actor : null;
}

export const apiRoutes = new Hono<HostingEnv>();

apiRoutes.use('*', async (c, next) => {
  const actor = await actorOf(c);
  if (!actor) throw new CoreError(401, 'unauthenticated', 'Open the app and confirm with your passkey first');
  c.set('actor', actor);
  await next();
  c.header('cache-control', 'no-store');
});

const body = (c: { req: { json<T>(): Promise<T> } }) => c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
const key = (c: { req: { header(name: string): string | undefined } }) => c.req.header('idempotency-key') || undefined;
const num = (v: string | undefined) => (v === undefined || v === '' ? undefined : Number(v));

apiRoutes.get('/me', async (c) => {
  const actor = c.get('actor');
  const app = await apps.get(c.env, actor, c.get('app').id);
  return c.json({
    name: app.name,
    slug: app.slug,
    accent: app.accent,
    actor: { type: actor.type, name: actor.name },
    // `apps.get` already keeps from an installed app the kinds its grants do not name.
    kinds: app.kinds.map((k) => ({ name: k.name, schema: k.schema, search_fields: k.search_fields, access: actor.type === 'app' ? app.grants.records[k.name] : 'write' })),
  });
});

apiRoutes.get('/records', async (c) => {
  const { kind, q, cursor, limit } = c.req.query();
  const appId = c.get('app').id;
  if (q !== undefined) return c.json(await records.search(c.env, c.get('actor'), appId, { query: q, kind: kind || undefined, limit: num(limit) }));
  return c.json(await records.list(c.env, c.get('actor'), appId, { kind: kind || undefined, cursor: cursor || undefined, limit: num(limit) }));
});

apiRoutes.get('/records/:id', async (c) => c.json(await records.get(c.env, c.get('actor'), c.get('app').id, c.req.param('id'))));

apiRoutes.post('/records', async (c) => {
  const { kind, data, id } = await body(c);
  const res = await records.put(c.env, c.get('actor'), c.get('app').id, [{ kind: kind as string, data: data as Record<string, unknown>, id: id as string | undefined }], key(c));
  return c.json({ record: res.records[0], event_id: res.event_ids[0] }, 201);
});

apiRoutes.put('/records/:id', async (c) => {
  const { data, version } = await body(c);
  const actor = c.get('actor');
  const appId = c.get('app').id;
  const id = c.req.param('id');
  if (typeof version !== 'number') throw new CoreError(422, 'invalid', 'version is the version you read', { field: 'version' });
  const { kind } = await records.get(c.env, actor, appId, id);
  const res = await records.put(c.env, actor, appId, [{ id, kind, data: data as Record<string, unknown>, version }], key(c));
  return c.json({ record: res.records[0], event_id: res.event_ids[0] });
});

apiRoutes.delete('/records/:id', async (c) => {
  const version = num(c.req.query('version'));
  if (version === undefined || !Number.isInteger(version)) throw new CoreError(422, 'invalid', 'version is the version you read', { field: 'version' });
  return c.json(await records.remove(c.env, c.get('actor'), c.get('app').id, c.req.param('id'), version, key(c)));
});

apiRoutes.post('/undo', async (c) => {
  const { event_id } = await body(c);
  if (typeof event_id !== 'number') throw new CoreError(422, 'invalid', 'event_id is the number a write returned', { field: 'event_id' });
  return c.json(await records.undo(c.env, c.get('actor'), c.get('app').id, event_id));
});

// Notifications for this app on this device. The installed-app token only: a preview has no service worker, so core refuses it.
apiRoutes.get('/push', async (c) => c.json({ public_key: c.env.VAPID_PUBLIC_KEY, devices: await push.list(c.env, c.get('actor'), c.get('app').id) }));
apiRoutes.post('/push', async (c) => c.json(await push.subscribe(c.env, c.get('actor'), c.get('app').id, (await body(c)) as unknown as PushSubscriptionInput), 201));
apiRoutes.delete('/push', async (c) => {
  await push.unsubscribe(c.env, c.get('actor'), c.get('app').id, (await body(c)).endpoint as string);
  return c.json({ ok: true });
});

apiRoutes.all('*', (c) => c.json(new CoreError(404, 'not_found', 'No such API path').toJSON(), 404));
