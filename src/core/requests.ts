// What the owner asked for in the super app: a new app, or a change to one. Saved before the words are handed to
// an agent, so an agent can read the request back with list_user_requests. Every query is scoped by owner.
import { CoreError, type Actor } from '../contract';

export const REQUEST_MAX = 2000;

export type RequestView = { id: string; text: string; created: number; app: { id: string; slug: string; name: string } | null };

type Row = { id: string; text: string; created: number; app_id: string | null; app_slug: string | null; app_name: string | null };

const view = (r: Row): RequestView => ({ id: r.id, text: r.text, created: r.created, app: r.app_id ? { id: r.app_id, slug: r.app_slug!, name: r.app_name! } : null });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const requests = {
  /**
   * `id` is one the asking device made, so the link it opens can name the request without waiting for this answer.
   * The same id again from the same owner answers as the first time and saves nothing more.
   */
  async add(env: Env, actor: Actor, text: string, appId: string | null, id: string = crypto.randomUUID()) {
    if (actor.type !== 'session') throw new CoreError(403, 'forbidden', 'Only the owner can ask for an app');
    const words = text.trim();
    if (!words) throw new CoreError(422, 'invalid', 'Say what you would like', { field: 'text' });
    if (words.length > REQUEST_MAX) throw new CoreError(422, 'invalid', `Keep it under ${REQUEST_MAX} characters`, { field: 'text' });
    if (!UUID.test(id)) throw new CoreError(422, 'invalid', 'id must be a UUID in lower case', { field: 'id' });
    if (appId && !(await env.DB.prepare('SELECT 1 FROM apps WHERE id = ? AND owner = ? AND deleted IS NULL').bind(appId, actor.owner).first())) throw new CoreError(404, 'not_found', 'No such app');
    const saved = await env.DB.prepare('INSERT INTO requests (id, owner, app_id, text, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING').bind(id, actor.owner, appId, words, Date.now()).run();
    if (!saved.meta.changes && !(await env.DB.prepare('SELECT 1 FROM requests WHERE id = ? AND owner = ?').bind(id, actor.owner).first())) throw new CoreError(409, 'conflict', 'That request id is already in use');
    return { id };
  },

  /** Newest first. `appId` narrows to the requests about one app; `null` to requests for new apps. */
  async list(env: Env, actor: Actor, q: { appId?: string | null; limit?: number } = {}) {
    if (actor.type !== 'session' && actor.type !== 'agent') throw new CoreError(403, 'forbidden', 'App tokens cannot see requests');
    const limit = Math.min(Math.max(Math.trunc(q.limit ?? 10) || 10, 1), 50);
    const filter = q.appId === undefined ? '' : q.appId === null ? ' AND r.app_id IS NULL' : ' AND r.app_id = ?';
    const args: unknown[] = [actor.owner, ...(q.appId ? [q.appId] : []), limit];
    const { results } = await env.DB.prepare(
      `SELECT r.id, r.text, r.created, r.app_id, a.slug AS app_slug, a.name AS app_name
         FROM requests r LEFT JOIN apps a ON a.id = r.app_id WHERE r.owner = ?${filter} ORDER BY r.created DESC, r.rowid DESC LIMIT ?`,
    ).bind(...args).all<Row>();
    return results.map(view);
  },
};
