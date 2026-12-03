// The activity feed: newest first, by owner. App and preview actors see only their app,
// and an app actor only the kinds its phone scope lets it read. A script never reads the feed.
import { CoreError, type EventView, type EventsCore } from '../contract';
import { loadApp, readableKinds } from './records';

type Row = Omit<EventView, 'before' | 'after'> & { before: string | null; after: string | null };

export const events: EventsCore = {
  async list(env, actor, q) {
    if (actor.type === 'script') throw new CoreError(403, 'forbidden', 'a script cannot read events');
    let appId = q.appId;
    if (actor.type === 'app' || actor.type === 'preview') {
      if (appId && appId !== actor.appId) throw new CoreError(403, 'forbidden', 'this token covers another app');
      appId = actor.appId;
    }
    const kinds = appId ? readableKinds(actor, await loadApp(env, actor, appId)) : null;
    const limit = Math.min(Math.max(Math.trunc(q.limit ?? 50) || 50, 1), 200);
    let sql = 'SELECT * FROM events WHERE owner = ?';
    const args: unknown[] = [actor.owner];
    if (appId) { sql += ' AND app_id = ?'; args.push(appId); }
    if (kinds) { sql += ` AND kind IN (${kinds.map(() => '?').join(',') || 'NULL'})`; args.push(...kinds); }
    if (q.cursor !== undefined) { sql += ' AND id < ?'; args.push(q.cursor); }
    const { results } = await env.DB.prepare(`${sql} ORDER BY id DESC LIMIT ?`).bind(...args, limit + 1).all<Row>();
    const page = results.slice(0, limit).map((r) => ({ ...r, before: r.before && JSON.parse(r.before), after: r.after && JSON.parse(r.after) }));
    return { events: page, cursor: results.length > limit ? page[page.length - 1].id : null };
  },
};
