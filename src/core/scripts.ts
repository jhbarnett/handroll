// App scripts: when they run and what is kept of each run. All script SQL is here; the sandbox is src/scripts.
//
// Three ways in. `run` is the agent's `dry_run_script` and `run_script`. `tick` is the cron: it claims each due schedule by
// compare-and-set on `next_run`, then sweeps every app whose record events were left undelivered. `deliver` is the
// outbox: the events table is the queue, `scripts.cursor` the last event handed to `onRecord`, and
// `delivering_until` a lease so a kick and a tick never run one batch together.
//
// What delivery promises, and what it does not:
// - A batch is handed over once its run settles, whatever the outcome: a failed run still moves the cursor, so one
//   bad event cannot be retried into a pause. Only a delivery that died (its lease ran out) is handed over again.
// - A script with no live script.js, or over `LIMITS.record_runs_per_day`, skips everything pending: the cursor
//   moves to the present so a backlog cannot build.
// - Paused triggers leave the cursor alone. Resuming delivers what happened meanwhile.
// - A trigger whose handler the script does not export is no run at all: no row, no event, no failure.
import { waitUntil } from 'cloudflare:workers';
import { CoreError, LIMITS, type Actor, type EventAction, type ScriptActor, type ScriptEvent, type ScriptGrants, type ScriptOutcome, type ScriptRunView, type ScriptState, type ScriptTrigger, type ScriptsCore } from '../contract';
import { runtime } from '../scripts';
import { apps, checkScriptGrants } from './apps';
import { blobs } from './blobs';
import { push } from './push';

const HOUR = 3_600_000;
const LEASE_MS = 60_000; // well past LIMITS.script_wall_ms: a live delivery never loses its lease
const BATCH_EVENTS = 100; // events handed to one onRecord call
const BATCH_CHARS = 1_000_000; // and of their stored JSON, so one call's arguments stay small
const ROUNDS = 5; // batches one deliver call works through before leaving the rest to the next kick or tick
const SWEEP = 50; // scripts one tick takes on, of each sort
const RECORD_ACTIONS = "'record.create', 'record.update', 'record.delete', 'record.restore'";
const NO_HANDLER = 'script.js does not export a function named'; // how the sandbox reports a handler that is not there

type AppRow = { id: string; owner: string; slug: string; name: string; live_version: number | null; draft_version: number | null };
type RunRow = { id: string; version: number; trigger: ScriptTrigger['type']; dry_run: number; ok: number; error: string | null; logs: string; usage: string; started: number; ms: number };
type Who = Pick<Actor, 'type' | 'id' | 'name'>;

const APP = 'SELECT id, owner, slug, name, live_version, draft_version FROM apps';
/** The tick skips the scripts of a suspended owner. */
const UNSUSPENDED = 'app_id NOT IN (SELECT a.id FROM apps a JOIN users u ON u.id = a.owner WHERE u.suspended IS NOT NULL)';
const scriptOf = (app: AppRow): Who => ({ type: 'script', id: app.id, name: `${app.name} script` });
const runView = (r: RunRow): ScriptRunView => ({ id: r.id, version: r.version, trigger: r.trigger, dry_run: !!r.dry_run, ok: !!r.ok, error: r.error, logs: JSON.parse(r.logs), usage: JSON.parse(r.usage), started: r.started, ms: r.ms });

// ---- the schedule ------------------------------------------------------------

/** What a clock on the wall in `tz` shows at `t`, read as if it were UTC. */
function wall(clock: Intl.DateTimeFormat, t: number) {
  const p = Object.fromEntries(clock.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/**
 * When a schedule is next due strictly after `after`, in unix milliseconds; null without a schedule.
 * `hourly` is the top of the hour. `daily` is that hour on the wall clock of `tz`, once per local day: on the day
 * the clocks skip it, the moment they jump; on the day it comes twice, one of the two. Throws a RangeError for a
 * time zone or an hour that does not exist.
 */
export function nextRun(schedule: ScriptGrants['schedule'], after: number): number | null {
  if (!schedule) return null;
  if (schedule === 'hourly') return (Math.floor(after / HOUR) + 1) * HOUR;
  const clock = new Intl.DateTimeFormat('en-US', { timeZone: schedule.tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const today = new Date(wall(clock, after));
  for (let day = 0; day < 4; day++) {
    const want = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + day, schedule.daily);
    // The zone's offset depends on the instant, which is what we are solving for: guess with the offset at `want`, then correct once.
    const first = want - (wall(clock, want) - want);
    const second = want - (wall(clock, first) - first);
    const at = wall(clock, second) === want ? second : Math.max(first, second); // no such hour today: the end of the gap
    if (at > after) return at;
  }
  throw new RangeError(`no hour ${schedule.daily} in ${schedule.tz}`);
}

// ---- reading -----------------------------------------------------------------

/** What the owner approved for this app's script; nothing when there is no row. Core checks a script actor against this, never against what it passes. */
export async function storedGrants(env: Env, appId: string): Promise<ScriptGrants> {
  const grants = await env.DB.prepare('SELECT grants FROM scripts WHERE app_id = ?').bind(appId).first<string>('grants');
  return grants ? JSON.parse(grants) : {};
}

/**
 * A script acts (writes, removes, notifies) only as a run that is in flight for its app, and never on trial grants.
 * So the run id on its events is always a run that `execute` is keeping, whatever the sandbox passed.
 */
export async function mustBeRunning(env: Env, actor: ScriptActor) {
  if (actor.trial) throw new CoreError(403, 'forbidden', 'a dry run with proposed grants changes nothing');
  const live = await env.DB.prepare('SELECT 1 FROM runs_in_flight WHERE run_id = ? AND app_id = ? AND until > ?').bind(actor.run, actor.appId, Date.now()).first();
  if (!live) throw new CoreError(403, 'forbidden', 'a script writes only as the run it is in');
}

/** Keep `actor.run` in flight while `fn` runs: core takes the script's writes and notifications for exactly that long. */
export async function inFlight<T>(env: Env, actor: ScriptActor, fn: () => Promise<T>): Promise<T> {
  const db = env.DB;
  // Past the wall-clock limit nothing is taken, even from a run whose worker died before it could clear its row.
  await db.prepare('INSERT INTO runs_in_flight (run_id, app_id, until) VALUES (?, ?, ?)').bind(actor.run, actor.appId, Date.now() + LIMITS.script_wall_ms + 5000).run();
  try {
    return await fn();
  } finally {
    await db.prepare('DELETE FROM runs_in_flight WHERE run_id = ? OR until < ?').bind(actor.run, Date.now()).run();
  }
}

/** `AppDetail.script`: null while the app has neither a script.js (live or draft) nor grants. */
export async function scriptState(env: Env, app: { id: string; live_version: number | null; draft_version: number | null }): Promise<ScriptState | null> {
  const db = env.DB;
  const [row, files, runs, pause] = await db.batch([
    db.prepare('SELECT grants, paused FROM scripts WHERE app_id = ?').bind(app.id),
    db.prepare("SELECT version FROM app_files WHERE app_id = ? AND path = 'script.js' AND version IN (?, ?)").bind(app.id, app.live_version, app.draft_version),
    db.prepare('SELECT * FROM script_runs WHERE app_id = ? ORDER BY started DESC, rowid DESC LIMIT ?').bind(app.id, LIMITS.last_runs),
    db.prepare("SELECT after FROM events WHERE app_id = ? AND action = 'script.pause' ORDER BY id DESC LIMIT 1").bind(app.id),
  ]);
  const stored = row.results[0] as { grants: string; paused: number | null } | undefined;
  const versions = (files.results as { version: number }[]).map((f) => f.version);
  if (!stored && !versions.length) return null;
  return {
    version: app.live_version !== null && versions.includes(app.live_version) ? app.live_version : null,
    grants: stored ? JSON.parse(stored.grants) : {},
    paused: stored?.paused ?? null,
    paused_reason: stored?.paused ? (JSON.parse((pause.results[0] as { after: string }).after) as { reason: 'owner' | 'failures' }).reason : null, // a pause and its event are written together
    last_runs: (runs.results as RunRow[]).map(runView),
  };
}

/** The app as the owner or their agent names it, by id or slug. */
async function authored(env: Env, actor: Actor, ref: string, what: string) {
  if (actor.type !== 'session' && actor.type !== 'agent') throw new CoreError(403, 'forbidden', `Only the owner or a connected agent can ${what}`);
  const app = await env.DB.prepare(`${APP} WHERE owner = ? AND (id = ? OR slug = ?) AND deleted IS NULL`).bind(actor.owner, ref, ref).first<AppRow>();
  if (!app) throw new CoreError(404, 'not_found', `No app "${ref}"`);
  return app;
}

async function source(env: Env, appId: string, draft: boolean) {
  const entry = await apps.entry(env, appId, 'script.js', draft);
  const body = entry && (await blobs.get(env, entry.blob));
  return body ? new Response(body).text() : null;
}

/** What the triggers run: the live version's script.js. */
async function live(env: Env, appId: string) {
  const app = await env.DB.prepare(`${APP} WHERE id = ? AND deleted IS NULL`).bind(appId).first<AppRow>();
  const text = app && app.live_version !== null ? await source(env, appId, false) : null;
  return text === null ? null : { app: app!, version: app!.live_version!, source: text };
}

// ---- one run -------------------------------------------------------------------

const event = (env: Env, app: AppRow, by: Who, action: EventAction, after: unknown, runId: string | null = null) =>
  env.DB.prepare('INSERT INTO events (owner, app_id, actor_type, actor_id, actor_name, action, after, run_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(app.owner, app.id, by.type, by.id, by.name, action, after === null ? null : JSON.stringify(after), runId, Date.now());

/** One more failure in a row. The one that reaches the limit pauses the triggers and tells the owner, once. */
async function failed(env: Env, app: AppRow, error: string | null) {
  const db = env.DB;
  const now = Date.now();
  const by = scriptOf(app);
  // The pause and its event are one transaction: a paused script always has the event that says why.
  const [, paused] = await db.batch([
    db.prepare('UPDATE scripts SET failures = failures + 1 WHERE app_id = ?').bind(app.id),
    db.prepare('UPDATE scripts SET paused = ? WHERE app_id = ? AND paused IS NULL AND failures >= ?').bind(now, app.id, LIMITS.failures_to_pause),
    db.prepare('INSERT INTO events (owner, app_id, actor_type, actor_id, actor_name, action, after, created) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1')
      .bind(app.owner, app.id, by.type, by.id, by.name, 'script.pause', JSON.stringify({ reason: 'failures' }), now),
  ]);
  if (!paused.meta.changes) return;
  try {
    await push.send(env, app.owner, null, {
      title: `${app.name}'s script is paused`,
      body: `It failed ${LIMITS.failures_to_pause} times in a row. The last error: ${(error ?? 'none given').split('\n')[0]}`.slice(0, 240), // the first line: the rest is a stack
      url: `/apps/${app.slug}`,
    });
  } catch (e) {
    console.error('script pause push failed', e);
  }
}

/**
 * Run the script once and keep the run: its row, its Activity line if it wrote, notified or failed, and for a
 * trigger the count of failures in a row. Null when a trigger found no handler to call.
 */
async function execute(env: Env, app: AppRow, version: number, text: string, grants: ScriptGrants, trigger: ScriptTrigger, dryRun: boolean, trial = false): Promise<(ScriptOutcome & { run_id: string }) | null> {
  const db = env.DB;
  const actor: ScriptActor = { type: 'script', owner: app.owner, id: app.id, name: scriptOf(app).name, appId: app.id, version, run: crypto.randomUUID(), ...(trial && { trial: grants }) };
  const started = Date.now();
  const job = { actor, source: text, grants, trigger, dryRun };
  // A dry run never reaches core's write path, so only a real run is put in flight.
  const ran = dryRun ? await runtime.run(env, job) : await inFlight(env, actor, () => runtime.run(env, job));
  const triggered = trigger.type !== 'manual';
  if (triggered && !ran.ok && ran.error?.startsWith(NO_HANDLER)) return null;

  // What a real run did is what the events table says it did: the sandbox's own count is a claim, and it counts a put
  // that only replayed an idempotency key as a write.
  const did = dryRun
    ? { changes: 0, notifications: 0 }
    : (await db.prepare("SELECT COALESCE(SUM(action LIKE 'record.%'), 0) AS changes, COALESCE(SUM(action = 'app.notify'), 0) AS notifications FROM events WHERE run_id = ?").bind(actor.run).first<{ changes: number; notifications: number }>())!;
  const outcome = dryRun ? ran : { ...ran, usage: { calls: ran.usage.calls, writes: did.changes, notifications: did.notifications } };
  const statements = [
    db.prepare('INSERT INTO script_runs (id, app_id, owner, version, trigger, dry_run, ok, error, logs, usage, started, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(actor.run, app.id, app.owner, version, trigger.type, dryRun ? 1 : 0, outcome.ok ? 1 : 0, outcome.error, JSON.stringify(outcome.logs), JSON.stringify(outcome.usage), started, outcome.ms),
  ];
  if (!dryRun && (did.changes || did.notifications || !outcome.ok)) {
    statements.push(event(env, app, actor, 'script.run', { trigger: trigger.type, ok: outcome.ok, error: outcome.error, ...did }, actor.run));
  }
  await db.batch(statements);

  // A manual run is the agent trying something, often a draft: it neither pauses the triggers nor clears their failures.
  if (triggered && outcome.ok) await db.prepare('UPDATE scripts SET failures = 0 WHERE app_id = ? AND failures != 0').bind(app.id).run();
  if (triggered && !outcome.ok) await failed(env, app, outcome.error);
  return { ...outcome, run_id: actor.run };
}

// ---- the outbox ------------------------------------------------------------------

/** One record-triggered run of today's allowance, or false when it is used up. */
async function spend(env: Env, appId: string) {
  const taken = await env.DB.prepare("INSERT INTO usage (app_id, day, counter, n) VALUES (?, ?, 'record_runs', 1) ON CONFLICT (app_id, day, counter) DO UPDATE SET n = n + 1 WHERE n < ?")
    .bind(appId, new Date().toISOString().slice(0, 10), LIMITS.record_runs_per_day).run();
  return taken.meta.changes > 0;
}

/** Hand over one batch. True when more is waiting. */
async function round(env: Env, appId: string): Promise<boolean> {
  const db = env.DB;
  const now = Date.now();
  const lease = now + LEASE_MS;
  const held = await db.prepare(
    `UPDATE scripts SET delivering_until = ?1 WHERE app_id = ?2 AND paused IS NULL AND (delivering_until IS NULL OR delivering_until < ?3)
       AND json_array_length(grants, '$.on_record') > 0 RETURNING grants, cursor`,
  ).bind(lease, appId, now).first<{ grants: string; cursor: number }>();
  if (!held) return false;

  const grants = JSON.parse(held.grants) as ScriptGrants;
  // A change is only handed to a script that may read the kind, whatever on_record says.
  const kinds = (grants.on_record ?? []).filter((k) => grants.records?.[k]);
  // Never the script's own events: a script that writes what it listens to would otherwise run forever.
  const waiting = `FROM events WHERE app_id = ? AND id > ? AND actor_type != 'script' AND action IN (${RECORD_ACTIONS}) AND kind IN (${kinds.map(() => '?').join(',') || 'NULL'})`;
  const [found, top] = await db.batch([
    db.prepare(`SELECT id, action, record_id, kind, before, after, created ${waiting} ORDER BY id LIMIT ?`).bind(appId, held.cursor, ...kinds, BATCH_EVENTS + 1),
    db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM events WHERE app_id = ?').bind(appId),
  ]);
  const rows = found.results as (Omit<ScriptEvent, 'before' | 'after'> & { before: string | null; after: string | null })[];
  const present = Math.max((top.results[0] as { id: number }).id, held.cursor);

  const batch: ScriptEvent[] = [];
  let chars = 0;
  for (const e of rows) {
    chars += (e.before?.length ?? 0) + (e.after?.length ?? 0);
    if (batch.length && (batch.length === BATCH_EVENTS || chars > BATCH_CHARS)) break;
    batch.push({ ...e, before: e.before && JSON.parse(e.before), after: e.after && JSON.parse(e.after) });
  }
  let cursor = batch.length < rows.length ? batch[batch.length - 1].id : present;
  if (batch.length) {
    const script = await live(env, appId);
    if (script && (await spend(env, appId))) await execute(env, script.app, script.version, script.source, grants, { type: 'records', events: batch }, false);
    else cursor = present; // nothing to run it, or today's runs are used up: skip what is pending
  }
  // Only the holder of this lease moves the cursor: a delivery that outlived its lease leaves it to whoever took over.
  await db.prepare('UPDATE scripts SET cursor = ?, delivering_until = NULL WHERE app_id = ? AND delivering_until = ?').bind(cursor, appId, lease).run();
  // A write that landed while the lease was held found it taken and gave up: look once more on its behalf.
  return !!(await db.prepare(`SELECT 1 ${waiting} LIMIT 1`).bind(appId, cursor, ...kinds).first());
}

// ---- the core ----------------------------------------------------------------------

/** Run `fn` over `items`, at most `LIMITS.script_concurrency` at a time. One that throws is logged and counts as null. */
async function pool<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<(R | null)[]> {
  const out: (R | null)[] = items.map(() => null);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(LIMITS.script_concurrency, items.length) }, async () => {
      while (next < items.length) {
        const at = next++;
        try {
          out[at] = await fn(items[at]);
        } catch (e) {
          console.error('script tick failed', e);
        }
      }
    }),
  );
  return out;
}

export const scripts: ScriptsCore = {
  async run(env, actor, appId, input) {
    const app = await authored(env, actor, appId, 'run a script');
    const { handler, events, draft = true, dryRun = true, grants } = input ?? ({} as typeof input);
    if (handler !== 'scheduled' && handler !== 'onRecord') throw new CoreError(400, 'bad_request', 'handler is "scheduled" or "onRecord"');
    if (events !== undefined && (!Array.isArray(events) || events.length > BATCH_EVENTS)) throw new CoreError(400, 'bad_request', `events is a list of at most ${BATCH_EVENTS} record events`);
    if (grants !== undefined && !dryRun) throw new CoreError(400, 'bad_request', 'Proposed grants are for a dry run only. A real run uses the grants the user approved: ask for them with change_script_grants, then run with run_script.');
    const trial = grants === undefined ? null : await checkScriptGrants(env, app.id, grants);
    const version = draft ? (app.draft_version ?? app.live_version) : app.live_version;
    const text = version === null ? null : await source(env, app.id, draft);
    if (text === null) {
      throw new CoreError(409, 'conflict', draft ? 'This app has no script.js. Upload one with write_app_files, then run it.' : 'The live version of this app has no script.js. Publish one, or run the draft.');
    }
    return (await execute(env, app, version!, text, trial ?? (await storedGrants(env, app.id)), { type: 'manual', handler, ...(events && { events }) }, dryRun, !!trial))!;
  },

  async tick(env, now) {
    const db = env.DB;
    const due = (await db.prepare(`SELECT app_id, grants, next_run FROM scripts WHERE next_run <= ? AND paused IS NULL AND ${UNSUSPENDED} ORDER BY next_run LIMIT ?`).bind(now, SWEEP).all<{ app_id: string; grants: string; next_run: number }>()).results;
    const ran = await pool(due, async (row) => {
      const grants = JSON.parse(row.grants) as ScriptGrants;
      let next: number | null = null;
      try {
        next = nextRun(grants.schedule, now); // after now, so runs missed while the cron was away fold into this one
      } catch {} // a schedule that cannot be read stops being due
      // The claim: of two ticks that both saw this row due, one changes it and the other changes nothing.
      const claimed = await db.prepare('UPDATE scripts SET next_run = ? WHERE app_id = ? AND next_run = ? AND paused IS NULL').bind(next, row.app_id, row.next_run).run();
      if (!claimed.meta.changes || next === null) return false;
      const script = await live(env, row.app_id);
      return !!script && !!(await execute(env, script.app, script.version, script.source, grants, { type: 'scheduled', at: row.next_run }, false));
    });

    const lagging = (await db.prepare(
      `SELECT s.app_id FROM scripts s WHERE s.paused IS NULL AND ${UNSUSPENDED} AND EXISTS (
         SELECT 1 FROM events e WHERE e.app_id = s.app_id AND e.id > s.cursor AND e.actor_type != 'script' AND e.action IN (${RECORD_ACTIONS})
           AND e.kind IN (SELECT value FROM json_each(s.grants, '$.on_record'))) LIMIT ?`,
    ).bind(SWEEP).all<{ app_id: string }>()).results;
    await pool(lagging, (row) => scripts.deliver(env, row.app_id));
    return { scheduled: ran.filter(Boolean).length, delivered: lagging.length };
  },

  async deliver(env, appId) {
    try {
      for (let i = 0; i < ROUNDS && (await round(env, appId)); i++);
    } catch (e) {
      console.error('script delivery failed', e); // the lease runs out and the next tick takes over
    }
  },

  async setPaused(env, actor, appId, paused) {
    if (actor.type !== 'session') throw new CoreError(403, 'forbidden', 'Only the owner can pause or resume a script');
    const app = await authored(env, actor, appId, 'pause a script');
    const db = env.DB;
    const grants = await db.prepare('SELECT grants FROM scripts WHERE app_id = ?').bind(app.id).first<string>('grants');
    if (grants === null) throw new CoreError(409, 'conflict', 'This app has no script to pause');
    const now = Date.now();
    // The event is written only when the state changed, in the same transaction.
    const then = (action: EventAction, after: unknown) =>
      db.prepare('INSERT INTO events (owner, app_id, actor_type, actor_id, actor_name, action, after, created) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1')
        .bind(app.owner, app.id, actor.type, actor.id, actor.name, action, after === null ? null : JSON.stringify(after), now);
    if (paused) {
      await db.batch([db.prepare('UPDATE scripts SET paused = ? WHERE app_id = ? AND paused IS NULL').bind(now, app.id), then('script.pause', { reason: 'owner' })]);
    } else {
      const next = nextRun((JSON.parse(grants) as ScriptGrants).schedule, now);
      await db.batch([db.prepare('UPDATE scripts SET paused = NULL, failures = 0, next_run = ? WHERE app_id = ? AND paused IS NOT NULL').bind(next, app.id), then('script.resume', null)]);
      waitUntil(scripts.deliver(env, app.id)); // what changed while it was paused
    }
    return apps.get(env, actor, app.id);
  },

  async getRun(env, actor, appId, runId) {
    const app = await authored(env, actor, appId, 'read a script run');
    const row = await env.DB.prepare('SELECT * FROM script_runs WHERE id = ? AND app_id = ?').bind(runId, app.id).first<RunRow>();
    if (!row) throw new CoreError(404, 'not_found', `No run ${runId} in this app`);
    return runView(row);
  },
};
