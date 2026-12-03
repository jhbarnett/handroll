// The one binding a script gets. Each method checks the grants fixed in props, then calls core as the script.
// Core is the authority on scope; the checks here are the sandbox's own, so a refusal costs no query.
//
// Every public method of this class is callable by the script, so helpers live outside it. Nothing here throws
// across RPC: a throw would be logged by the runtime as an uncaught exception in the parent even when the script
// catches it. A refusal or a CoreError goes back as `{ error }`, in the shape of `CoreError.toJSON()`.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { z } from 'zod';
import { CoreError, kindsGranted, type NotificationInput, type PushResult, type PutRecord, type RecordView, type ScriptActor, type ScriptGrants, type ScriptWrite } from '../contract';
import { checkNotification, push } from '../core/push';
import { loadApp, records } from '../core/records';
import { validateRecord } from '../core/validate';
import { askAi } from './ai';

/**
 * Fixed by the parent when it loads a script; the script never sees or changes them. Nothing per run goes here:
 * `get(id)` caches them with the code. The actor carries `trial` for a dry run with proposed grants, so such a
 * worker has an id of its own and is never the one a real run gets.
 */
export type CapabilityProps = { actor: Omit<ScriptActor, 'run'>; grants: ScriptGrants; dryRun: boolean };

/** What a call did, for the wrapper's `usage`, and in a dry run what it would have done. */
type Done<T> = { value: T; wrote?: number; notified?: number; write?: ScriptWrite; notification?: { title: string; body: string } };
export type Reply<T> = Done<T> | { error: { code: string; message: string; [detail: string]: unknown } };

// The shapes of the MCP record tools, without `app`.
const kind = z.string().optional();
const limit = z.number().int().min(1).max(200).optional();
const Input = {
  list: z.object({ kind, cursor: z.string().optional(), limit }),
  search: z.object({ query: z.string(), kind, limit }),
  get: z.object({ id: z.string() }),
  put: z.object({
    records: z.array(z.object({ kind: z.string(), data: z.record(z.string(), z.unknown()), id: z.string().optional(), version: z.number().int().optional() })).min(1).max(100),
    idempotency_key: z.string().optional(),
  }),
  remove: z.object({ id: z.string(), version: z.number().int(), idempotency_key: z.string().optional() }),
  notify: z.looseObject({ title: z.string(), body: z.string() }), // url, ttl and urgency are checked by push.notify
};

const refuse = (what: string) => new CoreError(403, 'forbidden', `this script may not ${what}`);
const readable = (grants: ScriptGrants) => new Set(Object.keys(grants.records ?? {}));
const writable = (grants: ScriptGrants) => new Set(kindsGranted(grants.records, 'write'));

/** Parse the input, run `fn` as the script, and turn every failure into a value. */
async function reply<S extends z.ZodType, T>(props: CapabilityProps, run: unknown, schema: S, input: unknown, fn: (actor: ScriptActor, input: z.output<S>, props: CapabilityProps) => Promise<Done<T>>): Promise<Reply<T>> {
  try {
    // The sandbox passes the run id, so it is only a claim: core takes a write or a notification under it only
    // while that run is in flight for this app (`mustBeRunning`).
    if (typeof run !== 'string' || !run || run.length > 100) throw new CoreError(400, 'bad_request', 'the run id is missing');
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new CoreError(400, 'bad_request', z.prettifyError(parsed.error));
    return await fn({ ...props.actor, run }, parsed.data, props);
  } catch (e) {
    if (e instanceof CoreError) return e.toJSON();
    console.error('script capability failed', e);
    return { error: { code: 'internal', message: 'Something went wrong on our side. Try again.' } };
  }
}

/** A dry run's put: everything core would refuse that can be seen without writing. Returns the records as they would be. */
async function checkPut(env: Env, actor: ScriptActor, input: PutRecord[]): Promise<RecordView[]> {
  const app = await loadApp(env, actor, actor.appId);
  const now = Date.now();
  const out: RecordView[] = [];
  for (const p of input) {
    const def = app.kinds.get(p.kind);
    if (!def) throw new CoreError(422, 'invalid', `unknown kind "${p.kind}"`, { field: 'kind' });
    validateRecord(def, p.data);
    if (p.id === undefined || p.version === undefined) {
      out.push({ id: p.id ?? crypto.randomUUID(), kind: p.kind, data: p.data, version: 1, created: now, updated: now, deleted: null });
      continue;
    }
    const cur = await records.get(env, actor, actor.appId, p.id);
    if (cur.kind !== p.kind) throw new CoreError(400, 'bad_request', `record ${p.id} is a ${cur.kind}, not a ${p.kind}`);
    checkCurrent(cur, p.version);
    out.push({ ...cur, data: p.data, version: cur.version + 1, updated: now });
  }
  return out;
}

function checkCurrent(cur: RecordView, version: number) {
  if (cur.version !== version) throw new CoreError(409, 'stale', `record ${cur.id} is at version ${cur.version}, not ${version}`, { current: cur });
  if (cur.deleted) throw new CoreError(409, 'conflict', `record ${cur.id} is in the trash`, { current: cur });
}

export class Capabilities extends WorkerEntrypoint<Env, CapabilityProps> {
  list(run: unknown, input: unknown) {
    return reply(this.ctx.props, run, Input.list, input, async (actor, q, { grants }) => {
      const can = readable(grants);
      if (q.kind !== undefined && !can.has(q.kind)) throw refuse(`read ${q.kind}`);
      const page = await records.list(this.env, actor, actor.appId, q);
      // Without a kind, core answers for every kind the actor may read; the filter is a no-op once core knows the script actor.
      return { value: { records: page.records.filter((r) => can.has(r.kind)), cursor: page.cursor } };
    });
  }

  search(run: unknown, input: unknown) {
    return reply(this.ctx.props, run, Input.search, input, async (actor, q, { grants }) => {
      const can = readable(grants);
      if (q.kind !== undefined && !can.has(q.kind)) throw refuse(`read ${q.kind}`);
      const found = await records.search(this.env, actor, actor.appId, q);
      return { value: { records: found.records.filter((r) => can.has(r.kind)) } };
    });
  }

  get(run: unknown, input: unknown) {
    return reply(this.ctx.props, run, Input.get, input, async (actor, q, { grants }) => {
      const record = await records.get(this.env, actor, actor.appId, q.id);
      if (!readable(grants).has(record.kind)) throw refuse(`read ${record.kind}`);
      return { value: record };
    });
  }

  put(run: unknown, input: unknown) {
    return reply(this.ctx.props, run, Input.put, input, async (actor, q, { grants, dryRun }) => {
      const can = writable(grants);
      for (const r of q.records) if (!can.has(r.kind)) throw refuse(`write ${r.kind}`);
      if (dryRun) return { value: { records: await checkPut(this.env, actor, q.records), event_ids: [] as number[] }, wrote: q.records.length, write: { op: 'put', records: q.records } };
      const value = await records.put(this.env, actor, actor.appId, q.records, q.idempotency_key);
      return { value, wrote: value.records.length };
    });
  }

  remove(run: unknown, input: unknown) {
    return reply(this.ctx.props, run, Input.remove, input, async (actor, q, { grants, dryRun }) => {
      // The grant is by kind, and only the record says which kind it is.
      const cur = await records.get(this.env, actor, actor.appId, q.id);
      if (!writable(grants).has(cur.kind)) throw refuse(`write ${cur.kind}`);
      if (dryRun) {
        checkCurrent(cur, q.version);
        const now = Date.now();
        const record: RecordView = { ...cur, version: cur.version + 1, updated: now, deleted: now };
        return { value: { record, event_id: null as number | null }, wrote: 1, write: { op: 'remove', id: q.id, version: q.version } };
      }
      return { value: await records.remove(this.env, actor, actor.appId, q.id, q.version, q.idempotency_key), wrote: 1 };
    });
  }

  notify(run: unknown, input: unknown) {
    return reply(this.ctx.props, run, Input.notify, input, async (actor, q, { grants, dryRun }) => {
      if (!grants.notify) throw refuse('send notifications');
      if (dryRun) return { value: { devices: 0, sent: 0, failed: 0, removed: 0 } satisfies PushResult, notified: 1, notification: checkNotification(q) };
      const value = await push.notify(this.env, actor, actor.appId, q as NotificationInput);
      // No devices subscribed: nothing was sent and nothing counts.
      return { value, notified: value.devices ? 1 : 0 };
    });
  }

  /** `ctx.ai.run(model, input)` arrives as `{ model, input }`. Everything about it, the grant included, is `askAi`'s (./ai.ts). */
  ai(run: unknown, input: unknown) {
    return reply(this.ctx.props, run, z.unknown(), input, async (actor, request, { grants }) => ({ value: await askAi(this.env, actor, grants, request) }));
  }
}
