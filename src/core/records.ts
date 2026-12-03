// Records: scope, validation, versioned writes, events, idempotency, undo, search.
//
// Every write is one D1 batch (a transaction). A version-checked UPDATE that
// matches nothing does not fail on its own, so each one is followed by GUARD,
// which raises an SQL error unless the UPDATE changed exactly one row. That
// error rolls the whole batch back; the caller then re-reads to explain why.
//
// Three kinds of caller are narrowed here, whatever the layer above let through: an installed app by its phone
// scope, a preview to its own app, and an app's script to its own app and the kinds the owner granted it.
import { waitUntil } from 'cloudflare:workers';
import { CoreError, type Actor, type EventAction, type KindDef, type RecordAccess, type RecordGrants, type PutRecord, type RecordView, type RecordsCore, type ScriptGrants } from '../contract';
import { mustBeRunning, scripts, storedGrants } from './scripts';
import { validateRecord } from './validate';

const GUARD = "SELECT CASE changes() WHEN 1 THEN 1 ELSE json('write guard ' || changes()) END";
const MAX_PUT = 100;
const MAX_RECORD = 256_000; // bytes of a record's JSON
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AppCtx {
  id: string;
  /** What the installed app may do with each kind. */
  records: RecordGrants;
  kinds: Map<string, KindDef>;
  /** For a script actor: what the owner granted, as stored, or the proposed set of a trial dry run (reads only). Never what the sandbox passed. */
  grants: ScriptGrants;
}

/** Load an app the actor may address: 403 outside an app, preview or script actor's own app, 404 if missing or another owner's. */
export async function loadApp(env: Env, actor: Actor, appId: string): Promise<AppCtx> {
  if ('appId' in actor && actor.appId !== appId) throw new CoreError(403, 'forbidden', actor.type === 'script' ? 'a script reaches only its own app' : 'this token covers another app');
  const app = await env.DB.prepare("SELECT owner, grants -> '$.records' AS records FROM apps WHERE id = ? AND deleted IS NULL").bind(appId).first<{ owner: string; records: string }>();
  if (!app || app.owner !== actor.owner) throw new CoreError(404, 'not_found', `no app ${appId}`);
  const { results } = await env.DB.prepare('SELECT name, schema, search_fields FROM kinds WHERE app_id = ?').bind(appId).all<{ name: string; schema: string; search_fields: string }>();
  const kinds = new Map(results.map((k) => [k.name, { name: k.name, schema: JSON.parse(k.schema), search_fields: JSON.parse(k.search_fields) } as KindDef]));
  return { id: appId, records: JSON.parse(app.records), kinds, grants: actor.type === 'script' ? (actor.trial ?? (await storedGrants(env, appId))) : {} };
}

export function access(actor: Actor, ctx: AppCtx, kind: string): RecordAccess | 'none' {
  if (actor.type === 'app') return ctx.records[kind] ?? 'none';
  if (actor.type === 'script') return ctx.grants.records?.[kind] ?? 'none';
  return 'write';
}

/** Kinds the actor may read, or null for all of them. */
export function readableKinds(actor: Actor, ctx: AppCtx): string[] | null {
  return actor.type === 'app' || actor.type === 'script' ? [...ctx.kinds.keys()].filter((k) => access(actor, ctx, k) !== 'none') : null;
}

function need(actor: Actor, ctx: AppCtx, kind: string, level: 'read' | 'write') {
  const a = access(actor, ctx, kind);
  if (a === 'none' || (level === 'write' && a === 'read')) throw new CoreError(403, 'forbidden', `this ${actor.type === 'script' ? 'script' : 'app'} may not ${level} ${kind}`);
}

/**
 * The outbox kick: after a commit, hand the new events to the app's script without making the caller wait.
 * `deliver` itself finds out whether there is a script that listens, so a write costs no extra query.
 * A script's own writes never kick: delivery skips them.
 */
function kick(env: Env, actor: Actor, appId: string) {
  if (actor.type !== 'script') waitUntil(scripts.deliver(env, appId));
}

function kindOf(actor: Actor, ctx: AppCtx, name: string): KindDef {
  const k = ctx.kinds.get(name);
  if (k) return k;
  // An app or script actor is never told about kinds outside its scope.
  const known = readableKinds(actor, ctx) ?? [...ctx.kinds.keys()];
  throw new CoreError(422, 'invalid', `unknown kind "${name}"; this app has: ${known.join(', ') || 'none'}`, { field: 'kind', kinds: known });
}

interface Row { id: string; kind: string; data: string; version: number; created: number; updated: number; deleted: number | null }
const view = (r: Row): RecordView => ({ id: r.id, kind: r.kind, data: JSON.parse(r.data), version: r.version, created: r.created, updated: r.updated, deleted: r.deleted });

async function readRows(env: Env, ctx: AppCtx, owner: string, ids: string[]): Promise<Map<string, RecordView>> {
  if (!ids.length) return new Map();
  const { results } = await env.DB.prepare(`SELECT * FROM records WHERE app_id = ? AND owner = ? AND id IN (${ids.map(() => '?').join(',')})`).bind(ctx.id, owner, ...ids).all<Row>();
  return new Map(results.map((r) => [r.id, view(r)]));
}

function searchText(kind: KindDef, data: Record<string, unknown>): string {
  const fields = kind.search_fields ?? Object.keys(data); // a stored [] means "search nothing"
  return fields
    .flatMap((f) => { const v = data[f]; return typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; })
    .join(' ');
}

/** Statements that move a record to `next` (fts rows included), plus its event. The event comes last: idempotency reads last_insert_rowid(). */
function writeStmts(env: Env, actor: Actor, ctx: AppCtx, action: EventAction, prev: RecordView | null, next: RecordView | null, undoes: number | null = null): D1PreparedStatement[] {
  const db = env.DB;
  const r = (next ?? prev)!;
  const s: D1PreparedStatement[] = [];
  if (!prev) s.push(db.prepare('INSERT INTO records (id, owner, app_id, kind, data, version, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(r.id, actor.owner, ctx.id, r.kind, JSON.stringify(r.data), r.version, r.created, r.updated));
  else if (!next) s.push(db.prepare('DELETE FROM records WHERE id = ? AND version = ?').bind(prev.id, prev.version), db.prepare(GUARD));
  else s.push(db.prepare('UPDATE records SET data = ?, version = ?, updated = ?, deleted = ? WHERE id = ? AND version = ?').bind(JSON.stringify(next.data), next.version, next.updated, next.deleted, prev.id, prev.version), db.prepare(GUARD));
  if (prev && !prev.deleted) s.push(db.prepare('DELETE FROM records_fts WHERE record_id = ?').bind(r.id)); // A known limit: this scans the fts table; key it by rowid if apps grow past ~100k records
  if (next && !next.deleted) s.push(db.prepare('INSERT INTO records_fts (record_id, app_id, kind, text) VALUES (?, ?, ?, ?)').bind(r.id, ctx.id, r.kind, searchText(ctx.kinds.get(r.kind) ?? { name: r.kind, schema: {} }, next.data)));
  s.push(
    db.prepare('INSERT INTO events (owner, app_id, actor_type, actor_id, actor_name, action, record_id, kind, before, after, undoes, run_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(actor.owner, ctx.id, actor.type, actor.id, actor.name, action, r.id, r.kind, prev && JSON.stringify(prev), next && JSON.stringify(next), undoes, actor.type === 'script' ? actor.run : null, Date.now()),
  );
  return s;
}

/** An idempotency key belongs to one caller and one operation: a replay never crosses actors, and a put key never answers a remove. */
const idemKey = (actor: Actor, op: 'put' | 'remove', key: string) => `${op}:${actor.type}:${actor.id}:${key}`;

async function stored<T>(env: Env, owner: string, appId: string, key: string): Promise<T | null> {
  const row = await env.DB.prepare('SELECT response FROM idempotency WHERE owner = ? AND app_id = ? AND key = ?').bind(owner, appId, key).first<{ response: string }>();
  return row && JSON.parse(row.response);
}

/** A client id that any record anywhere already uses: 409, without saying whose. */
async function takenIds(env: Env, ids: string[]) {
  if (!ids.length) return;
  const row = await env.DB.prepare(`SELECT id FROM records WHERE id IN (${ids.map(() => '?').join(',')}) LIMIT 1`).bind(...ids).first<{ id: string }>();
  if (row) throw new CoreError(409, 'conflict', `the id ${row.id} is already taken; leave id out to get a fresh one`);
}

/** Runs the batch; returns the ids from every `RETURNING id` statement, in order. */
async function commit(env: Env, stmts: D1PreparedStatement[]): Promise<number[]> {
  const results = await env.DB.batch<{ id: number }>(stmts);
  return results.flatMap((r) => (r.results[0]?.id === undefined ? [] : [r.results[0].id]));
}

/** The write that takes back each record event. */
const REVERSE: Partial<Record<EventAction, EventAction>> = { 'record.create': 'record.delete', 'record.restore': 'record.delete', 'record.update': 'record.update', 'record.delete': 'record.restore' };

const toLimit = (n: number | undefined) => Math.min(Math.max(Math.trunc(n ?? 50) || 50, 1), 200);

function kindFilter(actor: Actor, ctx: AppCtx, kind: string | undefined): string[] | null {
  if (kind) { kindOf(actor, ctx, kind); need(actor, ctx, kind, 'read'); return [kind]; }
  return readableKinds(actor, ctx);
}
const inList = (col: string, kinds: string[] | null) => (kinds ? ` AND ${col} IN (${kinds.map(() => '?').join(',') || 'NULL'})` : '');

export const records: RecordsCore = {
  async list(env, actor, appId, q) {
    const ctx = await loadApp(env, actor, appId);
    const kinds = kindFilter(actor, ctx, q.kind);
    const limit = toLimit(q.limit);
    let sql = `SELECT * FROM records WHERE app_id = ? AND owner = ? AND deleted IS ${q.deleted ? 'NOT NULL' : 'NULL'}${inList('kind', kinds)}`;
    const args: unknown[] = [appId, actor.owner, ...(kinds ?? [])];
    if (q.cursor) {
      let c: unknown;
      try { c = JSON.parse(atob(q.cursor)); } catch {}
      if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'string') throw new CoreError(400, 'bad_request', 'bad cursor');
      sql += ' AND (updated < ? OR (updated = ? AND id < ?))';
      args.push(c[0], c[0], c[1]);
    }
    const { results } = await env.DB.prepare(`${sql} ORDER BY updated DESC, id DESC LIMIT ?`).bind(...args, limit + 1).all<Row>();
    const page = results.slice(0, limit).map(view);
    const last = page[page.length - 1];
    return { records: page, cursor: results.length > limit ? btoa(JSON.stringify([last.updated, last.id])) : null };
  },

  async search(env, actor, appId, q) {
    const ctx = await loadApp(env, actor, appId);
    const kinds = kindFilter(actor, ctx, q.kind);
    // Quote every term so FTS syntax in user input is literal; prefix-match the last.
    if (typeof q.query !== 'string') throw new CoreError(400, 'bad_request', 'query must be text');
    // Control characters (NUL among them) mean nothing to a search, and FTS5 raises on them.
    const terms = q.query.replace(/[\u0000-\u001f\u007f]/g, ' ').split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '""')}"`);
    if (!terms.length) return { records: [] };
    const match = `${terms.join(' ')}*`;
    const { results } = await env.DB.prepare(
      `SELECT r.* FROM records_fts f JOIN records r ON r.id = f.record_id WHERE f.records_fts MATCH ? AND f.app_id = ? AND r.owner = ? AND r.deleted IS NULL${inList('f.kind', kinds)} ORDER BY f.rank LIMIT ?`,
    ).bind(match, appId, actor.owner, ...(kinds ?? []), toLimit(q.limit)).all<Row>();
    return { records: results.map(view) };
  },

  async get(env, actor, appId, id) {
    const ctx = await loadApp(env, actor, appId);
    const r = (await readRows(env, ctx, actor.owner, [id])).get(id);
    if (!r) throw new CoreError(404, 'not_found', `no record ${id}`);
    need(actor, ctx, r.kind, 'read');
    return r;
  },

  async put(env, actor, appId, input, idempotencyKey) {
    const ctx = await loadApp(env, actor, appId);
    if (!input.length || input.length > MAX_PUT) throw new CoreError(400, 'bad_request', `put takes 1 to ${MAX_PUT} records`);
    const ids = input.flatMap((p) => (p.id === undefined ? [] : [p.id]));
    if (ids.some((id) => typeof id !== 'string' || !UUID.test(id))) throw new CoreError(400, 'bad_request', 'id must be a uuid; leave it out to get a fresh one');
    if (new Set(ids).size !== ids.length) throw new CoreError(400, 'bad_request', 'the same id appears twice');
    input.forEach((p) => {
      const kind = kindOf(actor, ctx, p.kind);
      need(actor, ctx, kind.name, 'write');
      const size = new TextEncoder().encode(JSON.stringify(p.data) ?? '').length;
      if (size > MAX_RECORD) throw new CoreError(422, 'invalid', `${kind.name}: a record is at most 256 kB of JSON; this one is ${size} bytes`, { field: '', schema: kind.schema });
      validateRecord(kind, p.data);
    });
    if (actor.type === 'script') await mustBeRunning(env, actor);
    // After the scope check, so a replay is authorised exactly like the first call.
    const key = idempotencyKey && idemKey(actor, 'put', idempotencyKey);
    if (key) { const prior = await stored<{ records: RecordView[]; event_ids: number[] }>(env, actor.owner, appId, key); if (prior) return prior; }

    // Throws stale/conflict/not_found for anything the current rows rule out.
    const check = (current: Map<string, RecordView>) => {
      for (const p of input) {
        if (p.id === undefined) continue;
        const cur = current.get(p.id);
        if (p.version === undefined) { if (cur) throw new CoreError(409, 'conflict', `record ${p.id} already exists`, { current: cur }); continue; }
        if (!cur) throw new CoreError(404, 'not_found', `no record ${p.id}`);
        if (cur.kind !== p.kind) throw new CoreError(400, 'bad_request', `record ${p.id} is a ${cur.kind}, not a ${p.kind}`);
        if (cur.version !== p.version) throw new CoreError(409, 'stale', `record ${p.id} is at version ${cur.version}, not ${p.version}`, { current: cur });
        if (cur.deleted) throw new CoreError(409, 'conflict', `record ${p.id} is in the trash`, { current: cur });
      }
    };
    const current = await readRows(env, ctx, actor.owner, ids);
    check(current);
    await takenIds(env, input.flatMap((p) => (p.id !== undefined && p.version === undefined ? [p.id] : [])));

    const now = Date.now();
    const stmts: D1PreparedStatement[] = [];
    const out = input.map((p: PutRecord) => {
      const prev = p.version === undefined ? null : current.get(p.id!)!;
      const next: RecordView = prev
        ? { ...prev, data: p.data, version: prev.version + 1, updated: now }
        : { id: p.id ?? crypto.randomUUID(), kind: p.kind, data: p.data, version: 1, created: now, updated: now, deleted: null };
      stmts.push(...writeStmts(env, actor, ctx, prev ? 'record.update' : 'record.create', prev, next));
      return next;
    });
    if (key) {
      stmts.push(
        env.DB.prepare(
          "INSERT INTO idempotency (owner, app_id, key, status, response, created) VALUES (?, ?, ?, 200, json_set(?, '$.event_ids', json((SELECT json_group_array(id) FROM (SELECT id FROM events WHERE id > last_insert_rowid() - ? ORDER BY id)))), ?)",
        ).bind(actor.owner, appId, key, JSON.stringify({ records: out }), input.length, now),
      );
    }
    try {
      const event_ids = await commit(env, stmts);
      kick(env, actor, appId);
      return { records: out, event_ids };
    } catch (err) {
      if (key) { const prior = await stored<{ records: RecordView[]; event_ids: number[] }>(env, actor.owner, appId, key); if (prior) return prior; }
      check(await readRows(env, ctx, actor.owner, ids));
      // Another write took a client id between the check and the batch.
      if (String(err).includes('records.id')) throw new CoreError(409, 'conflict', 'a record id is already taken; leave id out to get a fresh one');
      throw err;
    }
  },

  async remove(env, actor, appId, id, version, idempotencyKey) {
    const ctx = await loadApp(env, actor, appId);
    const check = (cur: RecordView | undefined) => {
      if (!cur) throw new CoreError(404, 'not_found', `no record ${id}`);
      need(actor, ctx, cur.kind, 'write');
      if (cur.version !== version) throw new CoreError(409, 'stale', `record ${id} is at version ${cur.version}, not ${version}`, { current: cur });
      if (cur.deleted) throw new CoreError(409, 'conflict', `record ${id} is already in the trash`, { current: cur });
      return cur;
    };
    const cur = (await readRows(env, ctx, actor.owner, [id])).get(id);
    if (cur) need(actor, ctx, cur.kind, 'write'); // before any replay, so a replay is authorised like the first call
    if (actor.type === 'script') await mustBeRunning(env, actor);
    const key = idempotencyKey && idemKey(actor, 'remove', idempotencyKey);
    if (key) { const prior = await stored<{ record: RecordView; event_id: number }>(env, actor.owner, appId, key); if (prior) return prior; }
    const prev = check(cur);
    const now = Date.now();
    const next = { ...prev, version: prev.version + 1, updated: now, deleted: now };
    const stmts = writeStmts(env, actor, ctx, 'record.delete', prev, next);
    if (key) {
      stmts.push(
        env.DB.prepare("INSERT INTO idempotency (owner, app_id, key, status, response, created) VALUES (?, ?, ?, 200, json_set(?, '$.event_id', last_insert_rowid()), ?)")
          .bind(actor.owner, appId, key, JSON.stringify({ record: next }), now),
      );
    }
    try {
      const [event_id] = await commit(env, stmts);
      kick(env, actor, appId);
      return { record: next, event_id };
    } catch (err) {
      if (key) { const prior = await stored<{ record: RecordView; event_id: number }>(env, actor.owner, appId, key); if (prior) return prior; }
      check((await readRows(env, ctx, actor.owner, [id])).get(id));
      throw err;
    }
  },

  async undo(env, actor, appId, eventId) {
    if (actor.type === 'script') throw new CoreError(403, 'forbidden', 'a script cannot undo');
    const ctx = await loadApp(env, actor, appId);
    const ev = await env.DB.prepare('SELECT action, record_id, kind, before, after, undone_by FROM events WHERE id = ? AND owner = ? AND app_id = ?')
      .bind(eventId, actor.owner, appId).first<{ action: EventAction; record_id: string | null; kind: string | null; before: string | null; after: string | null; undone_by: number | null }>();
    if (!ev) throw new CoreError(404, 'not_found', `no event ${eventId} in this app`);
    const action = REVERSE[ev.action];
    if (!action || !ev.record_id || !ev.kind) throw new CoreError(400, 'bad_request', `${ev.action} cannot be undone`);
    need(actor, ctx, ev.kind, 'write');
    if (ev.undone_by) throw new CoreError(409, 'conflict', `event ${eventId} was already undone by event ${ev.undone_by}`);
    if (!ev.after) throw new CoreError(409, 'conflict', `record ${ev.record_id} was purged, so event ${eventId} cannot be undone`);
    const after = JSON.parse(ev.after!) as RecordView;
    const prev = (await readRows(env, ctx, actor.owner, [ev.record_id])).get(ev.record_id);
    if (!prev || prev.version !== after.version) throw new CoreError(409, 'conflict', `record ${ev.record_id} changed since event ${eventId}`, { current: prev ?? null });

    const now = Date.now();
    const next: RecordView = { ...prev, version: prev.version + 1, updated: now };
    if (action === 'record.delete') next.deleted = now;
    if (action === 'record.restore') next.deleted = null;
    if (action === 'record.update') next.data = (JSON.parse(ev.before!) as RecordView).data;
    const stmts = [
      ...writeStmts(env, actor, ctx, action, prev, next, eventId),
      env.DB.prepare('UPDATE events SET undone_by = last_insert_rowid() WHERE id = ? AND undone_by IS NULL').bind(eventId),
      env.DB.prepare(GUARD),
    ];
    try {
      const [event_id] = await commit(env, stmts);
      kick(env, actor, appId);
      return { record: next, event_id };
    } catch {
      throw new CoreError(409, 'conflict', `record ${ev.record_id} or event ${eventId} changed during the undo`);
    }
  },

  async undoRun(env, actor, appId, runId) {
    if (actor.type !== 'session' && actor.type !== 'agent') throw new CoreError(403, 'forbidden', 'only the owner or a connected agent can undo a script run');
    const ctx = await loadApp(env, actor, appId);
    const { results } = await env.DB.prepare(`SELECT id, action, record_id, before, after, undone_by FROM events WHERE run_id = ? AND owner = ? AND app_id = ? AND action IN (${Object.keys(REVERSE).map(() => '?').join(',')}) ORDER BY id DESC`)
      .bind(runId, actor.owner, appId, ...Object.keys(REVERSE)).all<{ id: number; action: EventAction; record_id: string; before: string | null; after: string | null; undone_by: number | null }>();
    if (!results.length) throw new CoreError(404, 'not_found', `run ${runId} changed no records in this app`);
    const todo = results.filter((ev) => !ev.undone_by);
    if (!todo.length) throw new CoreError(409, 'conflict', `run ${runId} was already undone`);

    // Newest first, each record walked back through every write the run made to it. `at` is the record as the
    // steps so far leave it: the stored row to begin with, which must still be as the run's last write left it.
    const at = await readRows(env, ctx, actor.owner, [...new Set(todo.map((ev) => ev.record_id))]);
    const walked = new Map<string, RecordView>(); // what the run's later write found: its earlier write must have left exactly that
    const now = Date.now();
    const stmts: D1PreparedStatement[] = [];
    for (const ev of todo) {
      if (!ev.after) throw new CoreError(409, 'conflict', `record ${ev.record_id} was purged, so run ${runId} cannot be undone`);
      const after = JSON.parse(ev.after) as RecordView;
      const prev = at.get(ev.record_id);
      const expected = walked.get(ev.record_id)?.version ?? prev?.version;
      if (!prev || expected !== after.version) throw new CoreError(409, 'conflict', `record ${ev.record_id} changed since run ${runId}`, { current: prev ?? null, record_id: ev.record_id });
      const action = REVERSE[ev.action]!;
      const next: RecordView = { ...prev, version: prev.version + 1, updated: now };
      if (action === 'record.delete') next.deleted = now;
      if (action === 'record.restore') next.deleted = null;
      if (action === 'record.update') next.data = (JSON.parse(ev.before!) as RecordView).data;
      stmts.push(
        ...writeStmts(env, actor, ctx, action, prev, next, ev.id),
        env.DB.prepare('UPDATE events SET undone_by = last_insert_rowid() WHERE id = ? AND undone_by IS NULL').bind(ev.id),
        env.DB.prepare(GUARD),
      );
      at.set(ev.record_id, next);
      if (ev.before) walked.set(ev.record_id, JSON.parse(ev.before) as RecordView);
    }
    try {
      const event_ids = await commit(env, stmts);
      kick(env, actor, appId);
      return { event_ids };
    } catch {
      throw new CoreError(409, 'conflict', `a record changed while run ${runId} was being undone; nothing was undone`);
    }
  },

  async purge(env, actor, appId, id) {
    if (actor.type !== 'session') throw new CoreError(403, 'forbidden', 'only you can purge, from the super app');
    const ctx = await loadApp(env, actor, appId);
    const prev = (await readRows(env, ctx, actor.owner, [id])).get(id);
    if (!prev) throw new CoreError(404, 'not_found', `no record ${id}`);
    if (!prev.deleted) throw new CoreError(409, 'conflict', `record ${id} is not in the trash`);
    // Permanent includes the event log: earlier events keep who did what and when, but lose the data.
    const db = env.DB;
    try {
      await commit(env, [
        db.prepare('DELETE FROM records WHERE id = ? AND version = ?').bind(prev.id, prev.version),
        db.prepare(GUARD),
        db.prepare('UPDATE events SET before = NULL, after = NULL WHERE owner = ? AND app_id = ? AND record_id = ?').bind(actor.owner, ctx.id, id),
        db.prepare('INSERT INTO events (owner, app_id, actor_type, actor_id, actor_name, action, record_id, kind, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(actor.owner, ctx.id, actor.type, actor.id, actor.name, 'record.purge', id, prev.kind, Date.now()),
      ]);
    } catch {
      throw new CoreError(409, 'conflict', `record ${id} changed during the purge`);
    }
  },
};
