import { z } from 'zod';
import { LIMITS, type ScriptEvent, type ScriptGrants } from '../../contract';
import { apps } from '../../core/apps';
import { scripts } from '../../core/scripts';
import { gated } from '../gated';
import { gated as gatedOutput, reason, scriptGrants, slug } from '../schemas';
import { ADDS, CHANGES, appOf, ok, tool, type Call } from '../tool';

// An app's server-side script: what it may do (grants, gated), and running it by hand, dry or for real.

tool({
  name: 'change_script_grants',
  title: 'Change what a script may do',
  description:
    'Set what an app\'s script.js may do: its schedule, the kinds it reads and writes (records) and listens to, notifications, AI, and the outside hosts its fetch may reach. The set is whole: what you leave out is removed, and {} removes every grant. Adding anything (access to a kind, notify, ai, a new or different schedule, a host, a method or a key on a host, a token_path set or changed) always needs the user\'s approval, shown to them in plain words: until they approve, the result is "pending" and nothing has changed. A change that only removes applies at once. Kinds must already exist. Try a set first with dry_run_script.',
  input: z.strictObject({ app: slug, script_grants: scriptGrants.describe('Everything the script may do, as the full set.'), reason }),
  output: gatedOutput,
  annotations: CHANGES,
  run: async ({ app, script_grants, reason }, call) => gated(call, async () => apps.changeScriptGrants(call.env, call.actor, (await appOf(call.env, call.actor, app)).id, script_grants as ScriptGrants, reason)),
});

const data = z.record(z.string(), z.unknown());
const scriptEvent = z.strictObject({
  action: z.enum(['record.create', 'record.update', 'record.delete', 'record.restore']).describe('What happened to the record.'),
  kind: z.string().describe('The record\'s kind.'),
  after: data.describe('The record after the change, whole: {id, kind, data, version, created, updated, deleted}, as list_app_records returns it. After a delete, "deleted" is a time, not null.'),
  before: data.nullable().optional().describe('The record before the change, in the same shape; null for a create. Default null.'),
  record_id: z.string().optional().describe('The record\'s id. Default: after.id.'),
  id: z.number().int().optional().describe('The event\'s id. Default: its place in this list, from 1.'),
  created: z.number().optional().describe('When it happened, in unix milliseconds. Default: now.'),
});

const run = {
  app: slug,
  handler: z.enum(['scheduled', 'onRecord']).describe('Which exported function to call: "scheduled" as scheduled(ctx), or "onRecord" as onRecord(events, ctx).'),
  events: z.array(scriptEvent).max(100).optional().describe('For "onRecord": the record events to hand it, as if those changes had just happened. Nothing is changed by listing them. Default: an empty list. The simplest realistic event is {"action": "record.create", "kind": "<kind>", "after": <a record copied from list_app_records>}.'),
  draft: z.boolean().optional().describe('true (the default): run the draft\'s script.js, or the live one when there is no draft. false: run the live version\'s script.js, the one the triggers run.'),
};

const outcome = z.looseObject({
  ok: z.boolean().describe('false: the script failed. That is this result, not a tool error: see "error" and "logs".'),
  result: z.unknown().describe('What the handler returned.'),
  error: z.string().nullable(),
  logs: z.array(z.string()).describe('Console output and ctx.log, in full.'),
  writes: z.array(z.unknown()).describe('After a dry run: the writes a real run would have made. Empty after a real run, whose changes are in the records.'),
  notifications: z.array(z.looseObject({ title: z.string(), body: z.string() })).describe('After a dry run: the notifications a real run would have sent.'),
  usage: z.looseObject({ calls: z.number().int(), writes: z.number().int(), notifications: z.number().int() }).describe(`Capability calls (at most ${LIMITS.script_subrequests} a run), records written and notifications sent.`),
  ms: z.number().describe(`Wall time. A run is cut off after about ${LIMITS.script_wall_ms / 1000} seconds.`),
  run_id: z.string().describe('What undo takes to reverse a real run\'s writes.'),
  message: z.string().describe('What happened and what to do next.'),
});

type RunArgs = { app: string; handler: 'scheduled' | 'onRecord'; events?: z.infer<typeof scriptEvent>[]; draft?: boolean };

/** Runs the handler once and says in a sentence what came of it. */
async function runOnce({ env, actor }: Call, { app, handler, events, draft }: RunArgs, dryRun: boolean, trial?: ScriptGrants) {
  const now = Date.now();
  const filled = events?.map((e, i): ScriptEvent => ({ id: e.id ?? i + 1, action: e.action, record_id: e.record_id ?? String(e.after.id ?? ''), kind: e.kind, before: e.before ?? null, after: e.after, created: e.created ?? now }));
  const { ok: passed, result, error, logs, writes, notifications, usage, ms, run_id } = await scripts.run(env, actor, (await appOf(env, actor, app)).id, { handler, events: filled, draft, dryRun, ...(trial && { grants: trial }) });
  const outside = /forbidden|may not/.test(error ?? '')
    ? trial
      ? ' A "may not" error means the call is outside the script_grants you passed.'
      : ' A "may not" error means the call is outside the script\'s approved grants: get_app shows them, change_script_grants asks for more, and dry_run_script with script_grants tries a set before you ask.'
    : '';
  const message = !passed
    ? `The script failed: see "error" and "logs". ${dryRun ? 'Nothing was written or sent (a dry run).' : 'Writes it made before failing stay; undo with this run_id reverses them.'}${outside}`
    : trial
      ? 'Dry run with the grants you proposed: nothing was written or sent, and the grants were not stored. "writes" and "notifications" are what a real run would do. For a real run the user must approve this set: send it with change_script_grants.'
      : dryRun
        ? 'Dry run: nothing was written or sent. "writes" and "notifications" are what a real run would do. To apply it, call run_script.'
        : `Done for real: ${usage.writes} ${usage.writes === 1 ? 'record' : 'records'} written, ${usage.notifications} ${usage.notifications === 1 ? 'notification' : 'notifications'} sent. undo with run_id "${run_id}" reverses the record writes.`;
  return ok({ ok: passed, result, error, logs, writes, notifications, usage, ms, run_id, message });
}

tool({
  name: 'dry_run_script',
  title: 'Dry-run a script',
  description:
    'Run one handler of an app\'s script.js once, as a dry run: reads are real, nothing is written or sent, and "writes" and "notifications" list what a real run would do. With "script_grants" it runs with a proposed set of grants, before the user has approved any: nothing is stored and nothing is asked of them. Without it the script may do only what the user approved, and a call outside the grants throws inside the script. Outbound requests are GET only; the one POST Handroll may send itself is a trade of a key for a token at a host\'s token_path, with the approved grants only. The run is recorded in get_app\'s last runs, and an AI request counts toward the app\'s daily limit.',
  input: z.strictObject({
    ...run,
    script_grants: scriptGrants
      .optional()
      .describe('A proposed grant set to run with in place of the approved one, in the shape change_script_grants takes (the full set; kinds must exist). A proposed set never gets a connector key, nor trades one for a token: a request to a host that names a "secret" is refused, so test the real request in a dry run after the user has approved.'),
  }),
  output: outcome,
  // Nothing of the user's is changed; the script may still read from the services it is granted.
  annotations: { ...ADDS, openWorldHint: true },
  run: async ({ script_grants, ...args }, call) => runOnce(call, args, true, script_grants as ScriptGrants | undefined),
});

tool({
  name: 'run_script',
  title: 'Run a script',
  description: `Run one handler of an app's script.js once, for real: its writes and notifications happen, within what the user has approved. The writes are attributed to the script, show in the user's Activity, and undo with the returned run_id reverses them; a notification it sends cannot be taken back, and counts toward the app's ${LIMITS.notifications_per_day} in 24 hours. Do a dry run first with dry_run_script. The triggers themselves run only the published script.js.`,
  input: z.strictObject(run),
  output: outcome,
  annotations: { ...CHANGES, openWorldHint: true },
  run: async (args, call) => runOnce(call, args, false),
});
