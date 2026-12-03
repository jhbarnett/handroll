import { z } from 'zod';
import { HOST_METHODS, LIMITS, type AppDetail, type ApprovalView, type ScriptState } from '../contract';

// The shapes the tools share. Inputs are strict: an argument a tool does not know is refused by name, never dropped
// without a word. Outputs are what `structuredContent` holds; each object allows fields beyond the ones named here, so
// core can grow a result without breaking a client that checks it.

export const MB = (bytes: number) => `${bytes / 1e6} MB`;

// ---- inputs --------------------------------------------------------------------------------------------------

export const slug = z.string().describe('The app\'s slug: the short lowercase name in its URL, as list_apps returns it (for example "recipes").');

export const reason = z.string().min(1).max(1000).describe('One or two plain sentences saying why you want this. The user reads them on the approval page as your words.');

export const kindDef = z.strictObject({
  name: z.string().describe('The kind\'s name: lowercase letters, digits and underscores, singular (for example "recipe"). Records name their kind with it.'),
  schema: z
    .record(z.string(), z.unknown())
    .describe('A JSON Schema with type "object" describing one record\'s data. Validation is strict: a field that is not in "properties" is rejected. Later changes must be additive (new optional fields); anything that would invalidate existing records is refused.'),
  search_fields: z.array(z.string()).optional().describe('Top-level string (or string-array) fields that feed full-text search. Default: all of them.'),
});

export const recordGrants = z.record(z.string(), z.enum(['read', 'write'])).describe('Access to records by kind name: "read", or "write" (which includes reading). A kind left out gets no access.');

export const shareTarget = z.boolean().describe('Whether the installed app appears in the device\'s share sheet, receiving shared links and text at /share.');

/** What the installed app may do, as create_app and change_app_grants take it and get_app returns it. */
export const appGrants = z
  .strictObject({
    records: recordGrants.describe(`What the app's own pages may do with each kind. ${recordGrants.description} Give every kind the pages use. Agents are not limited by it, and the app's script has script_grants of its own.`),
    share_target: shareTarget.optional().describe(`${shareTarget.description} False when left out.`),
  })
  .describe('What the installed app (the app\'s own pages, on any device the user opens it on) may do. Always the whole set: what you leave out is removed.');

export const appName = z.string().describe('The name shown under the app\'s icon. Short.');
export const appIcon = z.string().describe('The app icon as SVG source, at most 20 kB. Square viewBox, no scripts or external references.');
export const appAccent = z.string().describe('The app\'s accent colour as #rrggbb.');

const kindNames = (what: string) => z.array(z.string()).optional().describe(what);

// Shape only: core checks the meaning (that the kinds exist, the hour, the time zone) and says what is wrong. Loose, so
// a key that is not a grant reaches core and is refused by name.
export const scriptGrants = z.looseObject({
  schedule: z
    .union([z.literal('hourly'), z.object({ daily: z.number().int().describe('The hour of the day, 0 to 23, on the clock of "tz": 7 is 7 AM.'), tz: z.string().describe('The user\'s IANA time zone, for example "Europe/London". Ask them; do not guess.') })])
    .optional()
    .describe('When scheduled(ctx) runs: "hourly" (at the top of each hour) or {"daily": 7, "tz": "Europe/London"} (once a day at that hour). Leave it out for no schedule.'),
  on_record: kindNames('Kinds whose record changes call onRecord(events, ctx). Each must also be in "records". Leave out a kind the script itself writes unless other writers change it too.'),
  records: recordGrants.optional().describe(`What the script may do with each kind: "read", or "write" to also create, change and delete its records. ${recordGrants.description}`),
  notify: z.boolean().optional().describe('Whether the script may send notifications with ctx.notify.'),
  // Untyped here, so that anything but true or false reaches core and is refused there by field name.
  ai: z.unknown().optional().describe(`true or false: whether the script may ask an AI model with ctx.ai.run, at most ${LIMITS.ai_per_day} requests a day for the app.`),
  hosts: z
    .array(
      z.looseObject({
        host: z.string().describe('The exact lowercase name of one service, like "api.example.com": no "https://", port, path, wildcard or IP address.'),
        methods: z.array(z.enum(HOST_METHODS)).optional().describe('What the script may do there. Leave it out for GET only; ask for no more than the script uses.'),
        secret: z.string().optional().describe('The name of a connector key or connection the user set up for this same host (list_connector_keys shows them). Handroll adds it to each request; the script never sees it.'),
        token_path: z
          .string()
          .optional()
          .describe('Only with a "secret" that is a key the user pasted, for a service whose key is traded for a short-lived token (its docs say the key "is exchanged for" or "buys" a token): the path on this same host where the key is sent, like "/personalapitoken-service/personal-api/personal-api-key/token". Handroll then sends the key only there and each request with "Authorization: Bearer <token>". Leave it out for a service that takes the key on every request.'),
      }),
    )
    .optional()
    .describe(`The other services the script may reach with fetch, at most ${LIMITS.script_hosts}, each named once. Everything else is refused.`),
});

// ---- outputs -------------------------------------------------------------------------------------------------

const count = z.number().int();
/** Unix milliseconds. */
const time = z.number();

export const fileEntry = z.looseObject({
  path: z.string().describe('No leading slash, for example "index.html".'),
  blob: z.string().describe('The sha-256 of the bytes, in hex.'),
  size: count.describe('Bytes.'),
  content_type: z.string().describe('From the file extension.'),
});

const versions = z.array(
  z.looseObject({
    version: count,
    note: z.string().nullable(),
    created: time,
    created_by: z.string(),
    published: time.nullable().describe('When this version last went live; null if it never did.'),
    commit: z.string().nullable().describe('The sha-1 of the git commit that holds exactly this version\'s files. Null when it has none: written before git was kept, or its commit failed.'),
  }),
);

const git = z
  .looseObject({
    head: z.string().nullable().describe('The commit of the newest version: where Handroll last left the branch "main".'),
    error: z.string().nullable().describe('Why the newest version has no commit yet, when the last try failed. Handroll tries again by itself; the version is saved and works all the same.'),
  })
  .nullable()
  .describe('Null when this Handroll does not keep versions in git: git_token, git_sync and duplicate_app are then refused, and everything else works as usual. "head" and "error" both null right after a write means the commit is still being made: ask again in a few seconds.');

const appGrantsOut = z.looseObject({ records: z.record(z.string(), z.enum(['read', 'write'])), share_target: z.boolean() }).describe('What the installed app may do, in the shape change_app_grants takes.');

const grantsOut = z.record(z.string(), z.unknown()).describe('What the user has approved for the app\'s script, in the shape change_script_grants takes.');

const approval = z.looseObject({
  id: z.string().describe('The approval_id that get_approval takes.'),
  type: z.string().describe('What was asked: create_app, change_kinds, change_grants, change_identity, change_script_grants or publish.'),
  status: z.enum(['pending', 'approved', 'denied']),
  url: z.string().describe('The page where the user decides. Only they can, signed in with their passkey.'),
  reason: z.string().describe('Your words, as the user reads them on that page.'),
  app_id: z.string().nullable(),
  agent_id: z.string(),
  agent_name: z.string().describe('What the user called you when they connected you.'),
  result: z.unknown().optional().describe('For a request that could no longer be applied when the user approved it: the error. Null otherwise.'),
  created: time,
  decided: time.nullable(),
});

/** An approval with what was asked for, as get_approval returns it. */
const approvalAsked = approval.extend({ payload: z.record(z.string(), z.unknown()).describe('Exactly what was asked for.') });

export const appSummary = z.looseObject({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  accent: z.string(),
  url: z.string().describe('Where the live app is served.'),
  live_version: count.nullable().describe('The version the installed app serves; null until the app is first published.'),
  draft_version: count.nullable().describe('The version being worked on; null when there is no draft.'),
});

/** The log lines of each run that an app shows: ten runs of a hundred lines each would crowd out the rest of it. */
export const RUN_LOG_LINES = 20;

const script = z
  .looseObject({
    version: count.nullable().describe('The live version whose script.js the triggers run; null until one is published.'),
    grants: grantsOut,
    paused: time.nullable().describe(`When the triggers were paused: by the user, or after ${LIMITS.failures_to_pause} failed runs in a row. Only the user resumes them.`),
    paused_reason: z.enum(['owner', 'failures']).nullable(),
  })
  .nullable()
  .describe('Null for an app with no script.js and no grants.');

const scriptWithRuns = z
  .looseObject({
    ...script.unwrap().shape,
    last_runs: z
      .array(
        z.looseObject({
          id: z.string().describe('The run_id that undo takes.'),
          version: count,
          trigger: z.string().describe('scheduled, records or manual.'),
          dry_run: z.boolean(),
          ok: z.boolean(),
          error: z.string().nullable(),
          logs: z.array(z.string()).describe(`The last ${RUN_LOG_LINES} lines; a manual run returns its logs in full.`),
          logs_cut: count.describe('How many earlier lines were left out.'),
          usage: z.looseObject({ calls: count, writes: count, notifications: count }),
          started: time,
          ms: z.number(),
        }),
      )
      .describe('The last 10 runs, newest first.'),
  })
  .nullable()
  .describe('Null for an app with no script.js and no grants.');

export const appDetail = z.looseObject({
  ...appSummary.shape,
  icon: z.string().describe('SVG source.'),
  kinds: z.array(z.looseObject({ name: z.string(), schema: z.record(z.string(), z.unknown()).describe('The JSON Schema of one record\'s data.'), search_fields: z.array(z.string()).optional(), record_count: count })),
  grants: appGrantsOut,
  versions: versions.describe('Oldest first.'),
  files: z.array(fileEntry).describe('The files of the draft, or of the live version when there is no draft.'),
  script: scriptWithRuns,
  git,
  pending_approvals: z.array(approval).describe('Your requests for this app that still wait for the user.'),
});

/** How many versions the brief app lists. */
export const BRIEF_VERSIONS = 10;

export const appBrief = z
  .looseObject({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    accent: z.string(),
    live_version: count.nullable(),
    draft_version: count.nullable(),
    versions: versions.describe(`The newest ${BRIEF_VERSIONS}, oldest first.`),
    kinds: z.array(z.string()).describe('Kind names. get_app has their schemas.'),
    grants: appGrantsOut,
    script,
    git,
    files: z.array(fileEntry),
  })
  .describe('The app in brief: enough to check a write. get_app has the schemas, the icon and the whole history.');

export const record = z.looseObject({
  id: z.string(),
  kind: z.string(),
  data: z.record(z.string(), z.unknown()),
  version: count.describe('Needed to edit or delete the record.'),
  created: time,
  updated: time,
  deleted: time.nullable().describe('When it went to the trash; null for a record that is not deleted.'),
});

/**
 * The app inside a gated answer. The value is the whole app, exactly as get_app returns it, and this names only what
 * identifies it: eight tools answer with one, and spelling the whole shape out in each made two thirds of the tool list.
 */
const appAfter = z.looseObject({ id: z.string(), slug: z.string(), name: z.string(), live_version: count.nullable(), draft_version: count.nullable() });

/** What a call that may need the user's approval answers, and what get_approval answers about one. */
export const gated = z.looseObject({
  status: z.enum(['applied', 'pending', 'denied']).describe('"applied": done, "value" is the app. "pending": nothing has changed yet; the user decides at approval.url. "denied": not applied.'),
  value: appAfter.optional().describe('Only when applied: the app after the change, whole, with every field get_app returns (its result schema names them).'),
  approval: approval.optional().describe('The request to the user. Only when pending or denied.'),
  message: z.string().optional().describe('What to do next.'),
});

export const gatedAsked = gated.extend({ approval: approvalAsked.optional() });

export const approvalList = z.looseObject({ approvals: z.array(approval).describe('Newest first.') });

// ---- views: core's values as the tools hand them out --------------------------------------------------------------

/** The app with each run's logs cut to their last lines, so that no result carries ten runs of a hundred lines each. */
export const appView = (app: AppDetail) => ({
  ...app,
  script: app.script && { ...app.script, last_runs: app.script.last_runs.map(({ logs, ...run }) => ({ ...run, logs: logs.slice(-RUN_LOG_LINES), logs_cut: Math.max(0, logs.length - RUN_LOG_LINES) })) },
  pending_approvals: app.pending_approvals.map(approvalBrief),
});

const scriptBrief = (s: ScriptState | null) => s && { version: s.version, grants: s.grants, paused: s.paused, paused_reason: s.paused_reason };

export const appBriefView = (app: AppDetail) => ({
  id: app.id,
  slug: app.slug,
  name: app.name,
  accent: app.accent,
  live_version: app.live_version,
  draft_version: app.draft_version,
  versions: app.versions.slice(-BRIEF_VERSIONS),
  kinds: app.kinds.map((k) => k.name),
  grants: app.grants,
  script: scriptBrief(app.script),
  git: app.git,
  files: app.files,
});

/**
 * An approval without what was asked for (the agent sent that itself, and a publish request names every file), and,
 * once approved, without the app it made: get_approval answers with that app as it is now.
 */
export function approvalBrief({ payload: _asked, result, ...brief }: ApprovalView) {
  return brief.status === 'approved' ? brief : { ...brief, result };
}
