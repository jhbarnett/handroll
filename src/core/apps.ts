import { Validator } from '@cfworker/json-schema';
import {
  CoreError,
  type Actor,
  type AppDetail,
  type AppIdentity,
  type AppListItem,
  type AppSummary,
  type AppsCore,
  type ApprovalPayload,
  type ApprovalView,
  type CreateAppInput,
  type DuplicateInput,
  type EventAction,
  type Gated,
  type Gates,
  type FileEntry,
  type GitState,
  HOST_METHODS,
  type HostGrant,
  type HostMethod,
  type KindDef,
  LIMITS,
  type Owner,
  type AppGrants,
  type RecordGrants,
  type ScriptGrants,
} from '../contract';
import { appHost, isOutsideHost, isSlug, isTokenPath, superHost } from '../host';
import { DEFAULT_GATES, originOf, sha256Hex } from './auth';
import { riskyPattern } from './redos';
import { blobs } from './blobs';
import { artifactsOn, gitOff, repos } from './git';
import { nextRun, scriptState } from './scripts';
import { quota } from './quota';
import { users } from './users';

/** Only the owner's session and agents change apps; app and preview tokens never do. */
export type Author = Extract<Actor, { type: 'session' | 'agent' }>;
/** A validated change, ready to commit in one batch. */
/** `grants` is set by a change of grants: the request in its one form, and whether it adds anything. `after` is what the change does outside D1 once its batch has committed. It never rejects. */
export type Plan = { appId: string; statements: D1PreparedStatement[]; grants?: { payload: ApprovalPayload; adds: boolean }; after?: () => Promise<void> };

type AppRow = {
  id: string;
  owner: Owner;
  slug: string;
  name: string;
  icon: string;
  accent: string;
  grants: string; // JSON AppGrants
  live_version: number | null;
  draft_version: number | null;
};
type KindRow = { name: string; schema: string; search_fields: string };
export type ApprovalRow = Omit<ApprovalView, 'payload' | 'result' | 'url' | 'app_url'> & { owner: Owner; payload: string; result: string | null };

const MAX_ICON = 20_000;
const KIND = /^[a-z][a-z0-9_]{0,30}$/;
const FILE_PATH = /^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*(\/[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*)*$/; // relative; no segment starts with a dot, so no ".."
const PLATFORM_PATH = /^(api|auth|_handroll)(\/|$)|^(install|share|sw\.js|manifest\.webmanifest|icon\.svg|icon-(maskable-)?(192|512)\.png|apple-touch-icon\.png|badge-96\.png)$/i;
const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
};
const OCTET_STREAM = 'application/octet-stream';

const utf8 = (text: string) => new TextEncoder().encode(text);
const bytes = (text: string) => utf8(text).length;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const invalid = (field: string, message: string) => new CoreError(422, 'invalid', message, { field });
const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
/** JSON with sorted keys, so two schemas compare equal whatever order their keys came in. */
const stable = (v: unknown): string =>
  isObject(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
  : Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : JSON.stringify(v) ?? 'null';

function assertAuthor(actor: Actor): asserts actor is Author {
  if (actor.type !== 'session' && actor.type !== 'agent') throw new CoreError(403, 'forbidden', 'Only the owner or a connected agent can change an app');
}

function event(env: Env, actor: Actor, appId: string, action: EventAction, x: { kind?: string; before?: unknown; after?: unknown }) {
  return env.DB.prepare('INSERT INTO events (owner, app_id, actor_type, actor_id, actor_name, action, kind, before, after, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(
    actor.owner, appId, actor.type, actor.id, actor.name, action, x.kind ?? null, json(x.before), json(x.after), Date.now(),
  );
}

const taken = (slug: string) => new CoreError(409, 'conflict', `The name "${slug}" is already taken`, { field: 'slug' });

/**
 * A statement that rolls its batch back unless `condition` (SQL) holds when it runs. The error it raises
 * ("malformed JSON") is what `commit` reads as a lost race.
 */
export const guard = (env: Env, condition: string, ...args: unknown[]) => env.DB.prepare(`SELECT CASE WHEN ${condition} THEN 1 ELSE json('guard') END`).bind(...args);

/** Runs a plan's statements as one transaction. */
export async function commit(env: Env, statements: D1PreparedStatement[]) {
  try {
    await env.DB.batch(statements);
  } catch (error) {
    // Someone else took the slug between the check and the write.
    if (String(error).includes('apps.slug')) throw taken('');
    if (String(error).includes('malformed JSON')) throw new CoreError(409, 'conflict', 'The app changed while this change was being applied. Read it again and retry.');
    throw error;
  }
}

// ---- reading ---------------------------------------------------------------

/** Where an owner's app with this slug lives: its own host under `BASE_HOST`, named by the slug and the owner's username. */
export const appOrigin = (env: Pick<Env, 'BASE_HOST' | 'ENV_SUFFIX'>, slug: string, username: string) => originOf(appHost(env, slug, username));

/** Where the super app loads an app's icon from. The hash makes a changed icon a new address, so the answer can be kept long. */
export const iconVersion = async (icon: string) => (await sha256Hex(icon)).slice(0, 12);

const summary = async (env: Env, row: AppRow, username: string): Promise<AppSummary> => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  accent: row.accent,
  icon_url: `/s/apps/${row.id}/icon.svg?v=${await iconVersion(row.icon)}`,
  url: appOrigin(env, row.slug, username),
  live_version: row.live_version,
  draft_version: row.draft_version,
});

async function loadApp(env: Env, actor: Actor, ref: string) {
  const row = await env.DB.prepare('SELECT * FROM apps WHERE owner = ? AND (id = ? OR slug = ?) AND deleted IS NULL').bind(actor.owner, ref, ref).first<AppRow>();
  if (!row) throw new CoreError(404, 'not_found', `No app "${ref}"`);
  if ('appId' in actor && actor.appId !== row.id) throw new CoreError(403, 'forbidden', 'This token is for another app');
  return row;
}

const loadKinds = async (env: Env, appId: string) =>
  (await env.DB.prepare('SELECT name, schema, search_fields FROM kinds WHERE app_id = ? ORDER BY name').bind(appId).all<KindRow>()).results.map((k) => ({
    name: k.name,
    schema: JSON.parse(k.schema) as Record<string, unknown>,
    search_fields: JSON.parse(k.search_fields) as string[],
  }));

/** The active app with this slug in the owner's namespace. */
export const ownedAppBySlug = (env: Env, owner: Owner, slug: string) =>
  env.DB.prepare('SELECT id, slug, name, draft_version FROM apps WHERE owner = ? AND slug = ? AND deleted IS NULL').bind(owner, slug).first<Pick<AppRow, 'id' | 'slug' | 'name' | 'draft_version'>>();

/** What the hosting layer needs to know about an app before anyone has signed in to it. */
export async function appBySlug(env: Env, slug: string, username: string): Promise<(AppSummary & { owner: Owner; icon: string; grants: AppGrants }) | null> {
  const row = await env.DB.prepare('SELECT a.* FROM apps a JOIN users u ON u.id = a.owner WHERE a.slug = ? AND u.username = ? AND a.deleted IS NULL AND u.suspended IS NULL').bind(slug, username).first<AppRow>();
  return row && { ...(await summary(env, row, username)), owner: row.owner, icon: row.icon, grants: JSON.parse(row.grants) };
}

/** Paths and blobs of the live version: the hosting layer's service worker precache list, before auth. */
export const liveFiles = async (env: Env, appId: string) =>
  (await env.DB.prepare('SELECT f.path, f.blob FROM apps a JOIN app_files f ON f.app_id = a.id AND f.version = a.live_version WHERE a.id = ? AND a.deleted IS NULL ORDER BY f.path').bind(appId).all<{ path: string; blob: string }>()).results;

export const gatesOf = async (env: Env, owner: Owner): Promise<Gates> => ({
  ...DEFAULT_GATES,
  ...JSON.parse((await env.DB.prepare('SELECT gates FROM settings WHERE owner = ?').bind(owner).first<string>('gates')) ?? '{}'),
});

/** `username` is the approval's owner's: a new app's address carries it. */
export const approvalView = (env: Env, row: ApprovalRow, username: string): ApprovalView => {
  const payload = JSON.parse(row.payload) as ApprovalPayload;
  return {
    id: row.id,
    type: row.type,
    app_id: row.app_id,
    agent_id: row.agent_id,
    agent_name: row.agent_name,
    payload,
    reason: row.reason,
    status: row.status,
    result: row.result === null ? null : JSON.parse(row.result),
    url: `${originOf(superHost(env))}/approvals/${row.id}`,
    app_url: payload.type === 'create_app' ? appOrigin(env, payload.app.slug, username) : null,
    created: row.created,
    decided: row.decided,
  };
};

// ---- validation ------------------------------------------------------------

/** Every `pattern` and `patternProperties` key must be a regex the validator can build, and one that cannot backtrack for ever. */
function checkPatterns(node: unknown, field: string) {
  if (Array.isArray(node)) return node.forEach((n) => checkPatterns(n, field));
  if (!isObject(node)) return;
  const patterns = [...(typeof node.pattern === 'string' ? [node.pattern] : []), ...(isObject(node.patternProperties) ? Object.keys(node.patternProperties) : [])];
  for (const pattern of patterns) {
    try {
      new RegExp(pattern, 'u');
    } catch {
      throw invalid(field, `The schema has a pattern that is not a valid regular expression: ${pattern}`);
    }
    const risky = riskyPattern(pattern);
    if (risky) throw invalid(field, `The schema has a pattern Handroll will not run on every write, because ${risky}: ${pattern.slice(0, 80)}${pattern.length > 80 ? '…' : ''}`);
  }
  Object.values(node).forEach((n) => checkPatterns(n, field));
}

/** Does a local JSON pointer like "#/$defs/x" lead to a schema inside `root`? */
function resolves(root: unknown, ref: string) {
  if (ref === '#') return true;
  if (!ref.startsWith('#/')) return false; // anchors and remote documents are not supported
  let node = root;
  for (const raw of ref.slice(2).split('/')) {
    let seg: string;
    try {
      seg = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
    } catch {
      return false;
    }
    if (typeof node !== 'object' || node === null || !Object.prototype.hasOwnProperty.call(node, seg)) return false;
    node = (node as Record<string, unknown>)[seg];
  }
  return isObject(node) || typeof node === 'boolean';
}

/** Every reference must point inside the schema itself: nothing is fetched, and nothing dangles. */
function checkRefs(node: unknown, root: unknown, field: string) {
  if (Array.isArray(node)) return node.forEach((n) => checkRefs(n, root, field));
  if (!isObject(node)) return;
  for (const keyword of ['$ref', '$dynamicRef', '$recursiveRef']) {
    const ref = node[keyword];
    if (typeof ref === 'string' && !resolves(root, ref)) throw invalid(field, `The schema's ${keyword} "${ref}" does not resolve. Only local references like "#/$defs/name" to a part of this schema are allowed.`);
  }
  Object.values(node).forEach((n) => checkRefs(n, root, field));
}

const isText = (p: unknown) => isObject(p) && (p.type === 'string' || (p.type === 'array' && isObject(p.items) && p.items.type === 'string'));

function checkKinds(kinds: unknown): Required<KindDef>[] {
  if (!Array.isArray(kinds)) throw invalid('kinds', 'kinds must be a list');
  const seen = new Set<string>();
  return kinds.map((kind: KindDef, i) => {
    const field = `kinds[${i}]`;
    if (!isObject(kind) || typeof kind.name !== 'string' || !KIND.test(kind.name)) throw invalid(`${field}.name`, 'A kind name is lowercase letters, digits and underscores, starts with a letter and is at most 31 characters');
    if (seen.has(kind.name)) throw invalid(`${field}.name`, `The kind "${kind.name}" is listed twice`);
    seen.add(kind.name);
    const schema = kind.schema;
    if (!isObject(schema) || schema.type !== 'object') throw invalid(`${field}.schema`, 'A kind schema is a JSON Schema with "type": "object"');
    if (schema.properties !== undefined && !isObject(schema.properties)) throw invalid(`${field}.schema`, '"properties" must be an object');
    if (schema.required !== undefined && !(Array.isArray(schema.required) && schema.required.every((r) => typeof r === 'string'))) throw invalid(`${field}.schema`, '"required" must be a list of property names');
    checkPatterns(schema, `${field}.schema`);
    checkRefs(schema, schema, `${field}.schema`);
    try {
      new Validator(schema, '2020-12').validate({});
    } catch (error) {
      throw invalid(`${field}.schema`, `The schema does not compile: ${error instanceof Error ? error.message : error}`);
    }
    const properties = schema.properties ?? {};
    const searchable = Object.keys(properties).filter((p) => isText(properties[p]));
    const search_fields = kind.search_fields ?? searchable;
    if (!Array.isArray(search_fields) || search_fields.some((f) => !searchable.includes(f))) throw invalid(`${field}.search_fields`, 'search_fields must name top-level string or string-array properties');
    return { name: kind.name, schema, search_fields };
  });
}

/** Record grants in one form: each kind once, sorted by name. `field` is where the caller passed them. */
function checkRecords(value: unknown, kinds: string[], field: string): RecordGrants {
  if (!isObject(value)) throw invalid(field, `${field} maps a kind to "read" or "write"; a kind left out gets no access`);
  for (const [kind, access] of Object.entries(value)) {
    if (!kinds.includes(kind)) throw invalid(`${field}.${kind}`, `${field} names "${kind}", which is not a kind of this app`);
    if (access !== 'read' && access !== 'write') throw invalid(`${field}.${kind}`, `Access to "${kind}" is "read" or "write"; leave the kind out for none`);
  }
  return Object.fromEntries(Object.entries(value as RecordGrants).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const APP_GRANT_KEYS = ['records', 'share_target'];

/** The installed app's grants in one form. */
function checkAppGrants(input: unknown, kinds: string[]): AppGrants {
  if (!isObject(input)) throw invalid('grants', 'grants is {"records": {"<kind>": "read" or "write"}, "share_target"?: true or false}');
  for (const key of Object.keys(input)) {
    if (!APP_GRANT_KEYS.includes(key)) throw invalid(`grants.${key}`, `"${key}" is not a grant of an installed app. The grants are ${new Intl.ListFormat('en-GB').format(APP_GRANT_KEYS)}.`);
  }
  const { share_target = false } = input;
  if (typeof share_target !== 'boolean') throw invalid('grants.share_target', 'share_target must be true or false');
  return { records: checkRecords(input.records, kinds, 'grants.records'), share_target };
}

/** Would `after` let its holder reach any kind further than `before` did: read what it could not, or write what it could only read? */
const addsRecords = (before: RecordGrants = {}, after: RecordGrants = {}) => Object.entries(after).some(([kind, access]) => (access === 'write' ? before[kind] !== 'write' : !before[kind]));

/** Would `after` let the installed app do anything `before` did not? That is what the owner must approve. */
export const addsAppGrants = (before: AppGrants, after: AppGrants) => addsRecords(before.records, after.records) || (after.share_target && !before.share_target);

/** Why replacing `before` with `after` could invalidate a stored record, or null when the change only adds. */
export function breakingChange(before: Record<string, unknown>, after: Record<string, unknown>): string | null {
  const was = (before.properties ?? {}) as Record<string, unknown>;
  const now = (after.properties ?? {}) as Record<string, unknown>;
  for (const name of Object.keys(was)) {
    if (!(name in now)) return `The property "${name}" was removed. Existing records may hold it, so a property can never be removed.`;
    if (stable(was[name]) !== stable(now[name])) return `The schema of the existing property "${name}" changed. Existing records were written under the old one; add a new property instead.`;
  }
  const required = new Set((before.required ?? []) as string[]);
  const added = ((after.required ?? []) as string[]).find((name) => !required.has(name));
  if (added) return `"${added}" became required. Existing records may lack it, so anything new must be optional.`;
  const free = new Set(['properties', 'required', 'title', 'description']);
  const keyword = [...new Set([...Object.keys(before), ...Object.keys(after)])].find((k) => !free.has(k) && stable(before[k]) !== stable(after[k]));
  if (keyword) return `The schema keyword "${keyword}" changed. Only new optional properties can be added to an existing kind.`;
  return null;
}

// ---- planning: validate, then return the statements that apply the change ---

function checkName(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !name.trim() || name.length > 60) throw invalid('name', 'A name is 1 to 60 characters');
}
function checkAccent(accent: unknown): asserts accent is string {
  if (typeof accent !== 'string' || !/^#[0-9a-f]{6}$/i.test(accent)) throw invalid('accent', 'accent is a colour written as #rrggbb');
}
function checkIcon(icon: unknown): asserts icon is string {
  if (typeof icon !== 'string' || bytes(icon) > MAX_ICON || !/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(icon)) throw invalid('icon', 'icon is SVG source of at most 20 kB');
  if (/<script|<foreignObject|\bon[a-z]+\s*=|javascript:/i.test(icon)) throw invalid('icon', 'An icon cannot carry scripts, event handlers or foreignObject');
}

type CopyOf = { app_id: string; name: string; version: number };

async function planCreate(env: Env, actor: Author, input: CreateAppInput, from?: CopyOf): Promise<Plan> {
  if (!isObject(input)) throw new CoreError(400, 'bad_request', 'Missing the app definition');
  const { slug, name, icon, accent } = input;
  if (!isSlug(slug)) throw invalid('slug', 'A slug is 2 to 31 lowercase letters and digits, starts with a letter and is not a reserved name');
  checkName(name);
  checkAccent(accent);
  checkIcon(icon);
  const kinds = checkKinds(input.kinds);
  const grants = checkAppGrants(input.grants, kinds.map((k) => k.name));
  if (await ownedAppBySlug(env, actor.owner, slug)) throw taken(slug);
  // A copy: the source must still be there, with the version that was shown.
  const source = from && (await loadApp(env, actor, from.app_id));
  if (source && !(await env.DB.prepare('SELECT 1 FROM app_versions WHERE app_id = ? AND version = ?').bind(source.id, from.version).first())) throw new CoreError(404, 'not_found', `"${source.name}" has no version ${from.version}`);

  const id = crypto.randomUUID();
  const now = Date.now();
  const note = from && `Copy of ${from.name}, version ${from.version}`.slice(0, 200);
  return {
    appId: id,
    statements: [
      env.DB.prepare('INSERT INTO apps (id, owner, slug, name, icon, accent, grants, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(id, actor.owner, slug, name.trim(), icon, accent.toLowerCase(), JSON.stringify(grants), now),
      ...kinds.map((k) => env.DB.prepare('INSERT INTO kinds (app_id, name, owner, schema, search_fields, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, k.name, actor.owner, JSON.stringify(k.schema), JSON.stringify(k.search_fields), now, now)),
      event(env, actor, id, 'app.create', { after: { slug, name: name.trim(), accent, kinds, grants, ...(from && { from }) } }),
      ...(await quota.appGuard(env, actor.owner)),
      // Version 1 of a copy is a draft with the source version's files. The blobs are shared: nothing is copied in R2.
      ...(source
        ? [
            env.DB.prepare('INSERT INTO app_versions (app_id, version, note, created, created_by) VALUES (?, 1, ?, ?, ?)').bind(id, note, now, actor.name),
            env.DB.prepare('INSERT INTO app_files (app_id, version, path, blob, size, content_type) SELECT ?, 1, path, blob, size, content_type FROM app_files WHERE app_id = ? AND version = ?').bind(id, source.id, from.version),
            env.DB.prepare('UPDATE apps SET draft_version = 1 WHERE id = ? AND owner = ?').bind(id, actor.owner),
          ]
        : []),
    ],
    // The git side of a copy, as soon as it is made: its repo is forked from the source's and version 1 committed.
    // A failure is left on the copy's app_repos row and repaired like any other commit that failed.
    ...(source && { after: async () => void (await caughtUp(env, id).catch(() => null)) }),
  };
}

async function planKinds(env: Env, actor: Author, appId: string, input: KindDef[], records?: RecordGrants): Promise<Plan> {
  const app = await loadApp(env, actor, appId);
  const kinds = checkKinds(input);
  if (!kinds.length) throw invalid('kinds', 'Name at least one kind to add or change');
  const rows = (await env.DB.prepare('SELECT name, schema, search_fields FROM kinds WHERE app_id = ?').bind(app.id).all<KindRow>()).results;
  const existing = new Map(rows.map((k) => [k.name, { raw: k, name: k.name, schema: JSON.parse(k.schema) as Record<string, unknown>, search_fields: JSON.parse(k.search_fields) as string[] }]));
  // The installed app's access rides along only for kinds this change adds; an existing kind's access is a change of grants.
  const added = records === undefined ? {} : checkRecords(records, kinds.map((k) => k.name), 'grants.records');
  for (const kind of Object.keys(added)) {
    if (existing.has(kind)) throw invalid(`grants.records.${kind}`, `"${kind}" already exists, so the installed app's access to it is a change of grants of its own (change_app_grants)`);
  }
  const now = Date.now();
  const statements = kinds.flatMap((kind) => {
    const found = existing.get(kind.name);
    const before = found && { name: found.name, schema: found.schema, search_fields: found.search_fields };
    const why = before && breakingChange(before.schema, kind.schema);
    if (why) throw new CoreError(422, 'breaking_schema', `The change to "${kind.name}" could invalidate existing records. ${why}`, { why, kind: kind.name });
    const reindex = before && stable(before.search_fields) !== stable(kind.search_fields);
    return [
      // Checked against this exact old definition: a change committed meanwhile makes this one a 409, never a lost update.
      guard(env, '(SELECT schema || search_fields FROM kinds WHERE app_id = ? AND name = ?) IS ?', app.id, kind.name, found ? found.raw.schema + found.raw.search_fields : null),
      ...(reindex
        ? [
            env.DB.prepare('DELETE FROM records_fts WHERE app_id = ? AND kind = ?').bind(app.id, kind.name),
            // The same text records.ts indexes: the named top-level strings, and the strings inside named string arrays.
            env.DB.prepare(
              `INSERT INTO records_fts (record_id, app_id, kind, text)
               SELECT r.id, r.app_id, r.kind, trim(
                 COALESCE((SELECT group_concat(t.value, ' ') FROM json_each(r.data) t WHERE t.type = 'text' AND t.key IN (SELECT value FROM json_each(?1))), '') || ' ' ||
                 COALESCE((SELECT group_concat(e.value, ' ') FROM json_each(r.data) t, json_each(t.value) e WHERE t.type = 'array' AND e.type = 'text' AND t.key IN (SELECT value FROM json_each(?1))), ''))
               FROM records r WHERE r.app_id = ?2 AND r.kind = ?3 AND r.deleted IS NULL`,
            ).bind(JSON.stringify(kind.search_fields), app.id, kind.name),
          ]
        : []),
      env.DB.prepare(
        `INSERT INTO kinds (app_id, name, owner, schema, search_fields, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (app_id, name) DO UPDATE SET schema = excluded.schema, search_fields = excluded.search_fields, updated = excluded.updated WHERE kinds.owner = excluded.owner`,
      ).bind(app.id, kind.name, app.owner, JSON.stringify(kind.schema), JSON.stringify(kind.search_fields), now, now),
      event(env, actor, app.id, 'kind.change', { kind: kind.name, before: before ?? null, after: kind }),
    ];
  });
  if (Object.keys(added).length) {
    const before = JSON.parse(app.grants) as AppGrants;
    statements.push(
      env.DB.prepare('UPDATE apps SET grants = json_patch(grants, ?) WHERE id = ? AND owner = ?').bind(JSON.stringify({ records: added }), app.id, actor.owner),
      event(env, actor, app.id, 'grants.change', { before, after: { ...before, records: { ...before.records, ...added } } }),
    );
  }
  return { appId: app.id, statements };
}

async function planGrants(env: Env, actor: Author, appId: string, input: AppGrants): Promise<Plan> {
  const app = await loadApp(env, actor, appId);
  const grants = checkAppGrants(input, (await loadKinds(env, app.id)).map((k) => k.name));
  const before = JSON.parse(app.grants) as AppGrants;
  return {
    appId: app.id,
    grants: { payload: { type: 'change_grants', grants }, adds: addsAppGrants(before, grants) },
    statements: [
      // Checked against the grants this was compared with: a change committed meanwhile makes this one a 409, so a removal never turns into an unapproved addition.
      guard(env, '(SELECT grants FROM apps WHERE id = ?) IS ?', app.id, app.grants),
      env.DB.prepare('UPDATE apps SET grants = ? WHERE id = ? AND owner = ?').bind(JSON.stringify(grants), app.id, actor.owner),
      event(env, actor, app.id, 'grants.change', { before, after: grants }),
    ],
  };
}

async function planIdentity(env: Env, actor: Author, appId: string, input: AppIdentity): Promise<Plan> {
  const app = await loadApp(env, actor, appId);
  if (!isObject(input)) throw new CoreError(400, 'bad_request', 'Missing the name, icon or accent');
  const { name, icon, accent } = input;
  if (name === undefined && icon === undefined && accent === undefined) throw invalid('name', 'Give a new name, icon or accent');
  if (name !== undefined) checkName(name);
  if (accent !== undefined) checkAccent(accent);
  if (icon !== undefined) checkIcon(icon);
  const next = { name: name?.trim() ?? app.name, icon: icon ?? app.icon, accent: accent?.toLowerCase() ?? app.accent };
  // The log names what changed. An icon is 20 kB of SVG, so it is only marked.
  const changed = (of: typeof next) => ({ ...(name !== undefined && { name: of.name }), ...(accent !== undefined && { accent: of.accent }), ...(icon !== undefined && { icon: true }) });
  return {
    appId: app.id,
    statements: [
      env.DB.prepare('UPDATE apps SET name = ?, icon = ?, accent = ? WHERE id = ? AND owner = ?').bind(next.name, next.icon, next.accent, app.id, actor.owner),
      event(env, actor, app.id, 'identity.change', { before: changed(app), after: changed(next) }),
    ],
  };
}

const GRANT_KEYS = ['schedule', 'on_record', 'records', 'notify', 'ai', 'hosts'];
const HOST_KEYS = ['host', 'methods', 'secret', 'token_path'];

type SavedKey = { name: string; host: string; broken: number | null; connection: number };

/** The hosts of a grant set in one form: one entry a host, sorted by host, each with its methods spelled out and sorted. */
function checkHosts(value: unknown, env: Env, keys: SavedKey[]): HostGrant[] {
  const bad = (message: string) => invalid('script_grants.hosts', message);
  const shape = 'hosts is a list of {"host": "api.example.com", "methods"?: ["GET", "POST"], "secret"?: "the name of a saved key", "token_path"?: "/where/the/key/buys/a/token"}';
  if (!Array.isArray(value)) throw bad(shape);
  if (value.length > LIMITS.script_hosts) throw bad(`hosts names ${value.length} hosts; a script may reach at most ${LIMITS.script_hosts}`);
  const hosts = value.map((entry): HostGrant => {
    if (!isObject(entry) || Object.keys(entry).some((k) => !HOST_KEYS.includes(k))) throw bad(shape);
    const { host, methods = ['GET'], secret, token_path } = entry;
    if (!isOutsideHost(host, env)) {
      throw bad(`${JSON.stringify(host)} is not a host a script may reach. Give the exact lowercase name, like "api.example.com": no "https://", port, path, wildcard or IP address, and not a private or Handroll host.`);
    }
    if (!Array.isArray(methods) || !methods.length || methods.some((m) => !HOST_METHODS.includes(m as HostMethod))) throw bad(`methods of ${host} is a list from ${HOST_METHODS.join(', ')}; leave it out for GET only`);
    if (secret !== undefined) {
      const key = typeof secret === 'string' ? keys.find((k) => k.name === secret) : undefined;
      // Read by an agent (change_script_grants, dry_run_script) and by the owner, when a key is removed between the consent screen loading and Approve.
      if (!key) throw bad(`${host} needs the key ${JSON.stringify(secret)}, and no key of that name is saved in Handroll. A key is saved in Handroll under Settings, "Keys & connected services"; an agent sees the saved names with list_connector_keys.`);
      if (key.host !== host) throw bad(`The key "${key.name}" was saved for ${key.host} and can only be sent there, not to ${host}`);
      if (key.broken !== null) throw bad(`${host} needs the connection "${key.name}", and the service has stopped accepting it. Only the user can reconnect it, in Handroll under Settings, "Keys & connected services".`);
      if (token_path !== undefined && key.connection) throw bad(`token_path of ${host} is for a key the user pasted, and "${key.name}" is a connection, which Handroll already renews: leave token_path out`);
    }
    if (token_path !== undefined) {
      if (secret === undefined) throw bad(`token_path of ${host} is where a saved key is traded for a token, so it needs a "secret" too`);
      if (!isTokenPath(token_path, host)) {
        throw bad(`token_path of ${host} is a path on that same host, like "/oauth/token": it starts with "/", has at most ${LIMITS.token_path_chars} characters, and has no "https://", host, query, "#", "%", "\\", "//", "." or ".." part`);
      }
    }
    return { host, methods: HOST_METHODS.filter((m) => methods.includes(m)), ...(secret !== undefined && { secret: secret as string }), ...(token_path !== undefined && { token_path }) };
  });
  const twice = hosts.find((h, i) => hosts.findIndex((o) => o.host === h.host) !== i);
  if (twice) throw bad(`hosts names ${twice.host} twice; name each host once, with all its methods`);
  return hosts.sort((a, b) => (a.host < b.host ? -1 : 1));
}

/** A valid grant set in one form: lists sorted without repeats, a host's methods spelled out, and nothing that grants nothing. */
function checkGrants(input: unknown, kinds: string[], env: Env, keys: SavedKey[]): ScriptGrants {
  if (!isObject(input)) throw new CoreError(400, 'bad_request', 'Missing the script grants');
  const field = (key: string) => `script_grants.${key}`;
  for (const key of Object.keys(input)) {
    if (!GRANT_KEYS.includes(key)) throw invalid(field(key), `"${key}" is not a script grant. The grants are ${new Intl.ListFormat('en-GB').format(GRANT_KEYS)}.`);
  }
  const records = input.records === undefined ? {} : checkRecords(input.records, kinds, field('records'));
  const listed = input.on_record ?? [];
  if (!Array.isArray(listed)) throw invalid(field('on_record'), 'on_record is a list of kind names');
  for (const kind of listed) {
    if (typeof kind !== 'string' || !kinds.includes(kind)) throw invalid(field('on_record'), `on_record names ${JSON.stringify(kind)}, which is not a kind of this app`);
  }
  const on_record = [...new Set(listed as string[])].sort();
  const blind = on_record.find((kind) => !records[kind]);
  if (blind) throw invalid(field('on_record'), `on_record names "${blind}", which the script could not read. Give it "read" or "write" in records as well.`);

  const { schedule, notify, ai } = input;
  if (schedule !== undefined && schedule !== 'hourly') {
    const bad = invalid(field('schedule'), 'schedule is "hourly" or {"daily": an hour from 0 to 23, "tz": an IANA time zone like "Europe/London"}');
    if (!isObject(schedule) || Object.keys(schedule).some((k) => k !== 'daily' && k !== 'tz') || !Number.isInteger(schedule.daily) || (schedule.daily as number) < 0 || (schedule.daily as number) > 23 || typeof schedule.tz !== 'string') throw bad;
    try {
      new Intl.DateTimeFormat('en', { timeZone: schedule.tz });
    } catch {
      throw bad;
    }
  }
  if (notify !== undefined && typeof notify !== 'boolean') throw invalid(field('notify'), 'notify must be true or false');
  if (ai !== undefined && typeof ai !== 'boolean') throw invalid(field('ai'), 'ai must be true or false');
  const hosts = input.hosts === undefined ? [] : checkHosts(input.hosts, env, keys);
  return {
    ...(schedule === 'hourly' ? { schedule } : schedule && { schedule: { daily: schedule.daily as number, tz: schedule.tz as string } }),
    ...(on_record.length && { on_record }),
    ...(Object.keys(records).length && { records }),
    ...(notify && { notify }),
    ...(ai && { ai }),
    ...(hosts.length && { hosts }),
  };
}

/**
 * Would `after` let the script do anything `before` did not? That is what the owner must approve. It adds when:
 * a kind becomes readable or writable (`records`) or a trigger (`on_record`) that was not; `notify` turns on;
 * there is a schedule that is not exactly the old one (a different schedule counts even when it runs less often);
 * `ai` turns on; or a host is new, gains a method, or is given a key it did not have (a different key included), or
 * its key's `token_path` is set, changed or dropped (dropping it sends the key itself on every request).
 */
export function addsGrants(before: ScriptGrants, after: ScriptGrants) {
  const beyond = (now: string[] = [], was: string[] = []) => now.some((kind) => !was.includes(kind));
  return (
    (after.schedule !== undefined && stable(after.schedule) !== stable(before.schedule)) ||
    beyond(after.on_record, before.on_record) ||
    addsRecords(before.records, after.records) ||
    (!!after.notify && !before.notify) ||
    (!!after.ai && !before.ai) ||
    (after.hosts ?? []).some((host) => {
      const was = before.hosts?.find((h) => h.host === host.host);
      return !was || beyond(host.methods ?? ['GET'], was.methods ?? ['GET']) || (host.secret !== undefined && (host.secret !== was.secret || host.token_path !== was.token_path));
    })
  );
}

/** A proposed grant set, checked against the app's kinds exactly as a change of grants is. */
export async function checkScriptGrants(env: Env, appId: string, input: unknown) {
  // Read here, not through `secrets`: only the names and hosts are needed, to hold a grant's `secret` to the host its key was saved for.
  const keys = await env.DB.prepare('SELECT name, host, broken, oauth IS NOT NULL AS connection FROM connector_keys WHERE owner = (SELECT owner FROM apps WHERE id = ?)').bind(appId).all<SavedKey>();
  return checkGrants(input, (await loadKinds(env, appId)).map((k) => k.name), env, keys.results);
}

async function planScript(env: Env, actor: Author, appId: string, input: ScriptGrants): Promise<Plan> {
  const app = await loadApp(env, actor, appId);
  const grants = await checkScriptGrants(env, app.id, input);
  const raw = await env.DB.prepare('SELECT grants FROM scripts WHERE app_id = ?').bind(app.id).first<string>('grants');
  const before: ScriptGrants = raw === null ? {} : JSON.parse(raw);
  const sameSchedule = stable(grants.schedule) === stable(before.schedule);
  const listens = !before.on_record?.length && !!grants.on_record?.length;
  return {
    appId: app.id,
    grants: { payload: { type: 'change_script_grants', grants }, adds: addsGrants(before, grants) },
    statements: [
      // Checked against the grants this was compared with: a change committed meanwhile makes this one a 409, so a removal never turns into an unapproved addition.
      guard(env, '(SELECT grants FROM scripts WHERE app_id = ?) IS ?', app.id, raw),
      event(env, actor, app.id, 'script.change', { before, after: grants }),
      // The cursor starts at the newest event, and again when on_record is first granted, so a script never replays history.
      // An unchanged schedule keeps its next_run: the tick may have moved it since it was read.
      env.DB.prepare(
        `INSERT INTO scripts (app_id, owner, grants, cursor, next_run) VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(id), 0) FROM events), ?4)
         ON CONFLICT (app_id) DO UPDATE SET grants = excluded.grants,
           cursor = CASE WHEN ?5 THEN excluded.cursor ELSE cursor END,
           next_run = CASE WHEN ?6 THEN next_run ELSE excluded.next_run END WHERE scripts.owner = excluded.owner`,
      ).bind(app.id, app.owner, JSON.stringify(grants), nextRun(grants.schedule, Date.now()), +listens, +sameSchedule),
    ],
  };
}

/** The manifest of one version, by path. */
export const filesOf = async (env: Env, appId: string, version: number) =>
  (await env.DB.prepare('SELECT path, blob, size, content_type FROM app_files WHERE app_id = ? AND version = ? ORDER BY path').bind(appId, version).all<FileEntry>()).results;

/** The git commit of one version, or null. */
const commitOf = (env: Env, appId: string, version: number) => env.DB.prepare('SELECT "commit" FROM app_versions WHERE app_id = ? AND version = ?').bind(appId, version).first<string | null>('commit');

/** path → blob (sha-256) of each file in one version. */
const fileBlobs = async (env: Env, appId: string, version: number) =>
  Object.fromEntries((await env.DB.prepare('SELECT path, blob FROM app_files WHERE app_id = ? AND version = ?').bind(appId, version).all<{ path: string; blob: string }>()).results.map((f) => [f.path, f.blob]));

/**
 * `pinned`: the file blobs the owner was shown when the publish was asked for; anything else is refused.
 * `commit`: the version's git commit when it was asked for. A version that then had one must still have that one;
 * one that had none may have gained one since (a repair), because its files are held to `pinned` all the same.
 */
async function planPublish(env: Env, actor: Author, appId: string, version: number, pinned?: Record<string, string>, commit?: string | null): Promise<Plan> {
  const app = await loadApp(env, actor, appId);
  if (!Number.isInteger(version)) throw invalid('version', 'version is a whole number');
  if (version === app.live_version) throw new CoreError(409, 'conflict', `Version ${version} is already live`);
  if (!(await env.DB.prepare('SELECT 1 FROM app_versions WHERE app_id = ? AND version = ?').bind(app.id, version).first())) throw new CoreError(404, 'not_found', `This app has no version ${version}`);
  if (pinned && stable(await fileBlobs(env, app.id, version)) !== stable(pinned)) {
    throw new CoreError(409, 'conflict', `The files of version ${version} changed after this publish was requested, so what was reviewed is not what would go live. Ask for a new publish.`);
  }
  if (commit && (await commitOf(env, app.id, version)) !== commit) {
    throw new CoreError(409, 'conflict', `Version ${version} is no longer commit ${commit.slice(0, 7)}, so what was reviewed is not what would go live. Ask for a new publish.`);
  }
  const n = pinned && Object.keys(pinned).length;
  const now = Date.now();
  return {
    appId: app.id,
    statements: [
      ...(pinned
        ? [guard(env, '(SELECT count(*) FROM app_files WHERE app_id = ?1 AND version = ?2) = ?3 AND (SELECT count(*) FROM app_files f JOIN json_each(?4) j ON j.key = f.path AND j.value = f.blob WHERE f.app_id = ?1 AND f.version = ?2) = ?3', app.id, version, n, JSON.stringify(pinned))]
        : []),
      ...(commit ? [guard(env, '(SELECT "commit" FROM app_versions WHERE app_id = ? AND version = ?) IS ?', app.id, version, commit)] : []),
      // Publishing the draft ends it; rolling back to an older version leaves a draft in progress alone.
      env.DB.prepare('UPDATE apps SET live_version = ?1, draft_version = CASE WHEN draft_version = ?1 THEN NULL ELSE draft_version END WHERE id = ?2 AND owner = ?3').bind(version, app.id, actor.owner),
      env.DB.prepare('UPDATE app_versions SET published = COALESCE(published, ?) WHERE app_id = ? AND version = ?').bind(now, app.id, version),
      event(env, actor, app.id, 'app.publish', { before: { live_version: app.live_version }, after: { live_version: version } }),
    ],
  };
}

/** Validates a change and returns what applies it. Runs before an approval is asked for and again when it is granted. */
export function plan(env: Env, actor: Author, payload: ApprovalPayload, appId: string | null): Promise<Plan> {
  switch (payload.type) {
    case 'create_app':
      return planCreate(env, actor, payload.app, payload.from);
    case 'change_kinds':
      return planKinds(env, actor, appId!, payload.kinds, payload.grants?.records);
    case 'change_grants':
      return planGrants(env, actor, appId!, payload.grants);
    case 'change_identity':
      return planIdentity(env, actor, appId!, payload);
    case 'publish':
      return planPublish(env, actor, appId!, payload.version, payload.files, payload.commit);
    case 'change_script_grants':
      return planScript(env, actor, appId!, payload.grants);
  }
}

/** Apply now, or leave an approval for the owner when an agent asks and the gate is on. */
async function gated(env: Env, actor: Actor, payload: ApprovalPayload, appId: string | null, reason: string): Promise<Gated<AppDetail>> {
  assertAuthor(actor);
  const change = await plan(env, actor, payload, appId); // so the owner is never asked to approve something that would fail
  // A change of grants that only removes never waits. What a script may do has no gate to switch off: an agent's change that adds anything always waits.
  const adds = change.grants?.adds ?? true;
  if (actor.type === 'agent' && adds && (payload.type === 'change_script_grants' || (await gatesOf(env, actor.owner))[payload.type === 'change_identity' ? 'create_app' : payload.type])) {
    if (change.grants) payload = change.grants.payload;
    if (payload.type === 'publish') payload = { ...payload, files: await fileBlobs(env, change.appId, payload.version), commit: await commitOf(env, change.appId, payload.version) };
    const row: ApprovalRow = {
      id: crypto.randomUUID(),
      owner: actor.owner,
      agent_id: actor.id,
      agent_name: actor.name,
      type: payload.type,
      app_id: appId && change.appId,
      payload: JSON.stringify(payload),
      reason: String(reason ?? '').slice(0, 1000),
      status: 'pending',
      result: null,
      created: Date.now(),
      decided: null,
    };
    await env.DB.prepare('INSERT INTO approvals (id, owner, agent_id, agent_name, type, app_id, payload, reason, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(row.id, row.owner, row.agent_id, row.agent_name, row.type, row.app_id, row.payload, row.reason, row.created).run();
    return { status: 'pending', approval: approvalView(env, row, await users.usernameOf(env, row.owner)) };
  }
  await commit(env, change.statements);
  await change.after?.();
  return { status: 'applied', value: await apps.get(env, actor, change.appId) };
}

// The rules every file of a version meets, however it arrived: `writeFiles` and `syncPush` share them.
function checkPath(path: string) {
  const field = `files.${path}`;
  if (path.length > 200 || !FILE_PATH.test(path)) throw invalid(field, `"${path.slice(0, 200)}" is not a path an app can hold. A path is relative, like "index.html" or "js/app.js": letters, digits, ".", "_", "-", "@" and "+", no leading slash, no ".." and no name that starts with a dot`);
  if (PLATFORM_PATH.test(path)) throw invalid(field, `"${path}" belongs to the platform; an app cannot upload it`);
}
function checkSize(path: string, size: number) {
  if (size > LIMITS.file_bytes) throw invalid(`files.${path}`, `"${path}" is ${size} bytes; a file is at most ${LIMITS.file_bytes / 1e6} MB`);
}
function checkCount(files: number) {
  if (files > LIMITS.version_files) throw invalid('files', `The version would have ${files} files; a version holds at most ${LIMITS.version_files}`);
}
function checkTotal(total: number) {
  if (total > LIMITS.version_bytes) throw invalid('files', `The version would be ${total} bytes; all files together are at most ${LIMITS.version_bytes / 1e6} MB`);
}
function contentTypeOf(path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return (name.includes('.') && CONTENT_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()]) || OCTET_STREAM;
}
function checkNote(note: unknown) {
  if (note !== undefined && (typeof note !== 'string' || note.length > 200)) throw invalid('note', 'A note is at most 200 characters');
}
/** Adds a note to a draft that has some: notes of one draft are joined, and the oldest text falls off past 200 characters. */
const addNote = (env: Env, appId: string, version: number, note: string) =>
  // A known limit: one note per version. A notes table, if history comes to matter.
  env.DB.prepare("UPDATE app_versions SET note = substr(CASE WHEN note IS NULL OR note = ?1 THEN ?1 ELSE note || ' · ' || ?1 END, -200) WHERE app_id = ?2 AND version = ?3").bind(note, appId, version);

/** One attempt at a draft write; `apps.writeFiles` retries it once when a concurrent upload lands first. */
async function writeDraft(env: Env, actor: Actor, appId: string, files: Record<string, string | Uint8Array | null>, note?: string): Promise<AppDetail> {
  assertAuthor(actor);
  const app = await loadApp(env, actor, appId);
  if (!isObject(files)) throw invalid('files', 'files maps each path to its text or bytes, or to null to delete it');
  checkNote(note);

  const base = app.draft_version ?? app.live_version;
  const sizes = new Map((await env.DB.prepare('SELECT path, size FROM app_files WHERE app_id = ? AND version = ?').bind(app.id, base).all<{ path: string; size: number }>()).results.map((f) => [f.path, f.size]));
  const written: { path: string; data: Uint8Array; contentType: string }[] = [];
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      sizes.delete(path);
      continue;
    }
    checkPath(path);
    if (typeof content !== 'string' && !(content instanceof Uint8Array)) throw invalid(`files.${path}`, 'File content must be text or bytes, or null to delete the file');
    const data = typeof content === 'string' ? utf8(content) : content;
    checkSize(path, data.byteLength);
    sizes.set(path, data.byteLength);
    written.push({ path, data, contentType: contentTypeOf(path) });
  }
  checkCount(sizes.size);
  checkTotal([...sizes.values()].reduce((a, b) => a + b, 0));

  // Every blob is in R2 before the batch that names it; if the batch fails, an orphan blob is harmless.
  const stored = await Promise.all(written.map(async (f) => ({ ...f, ...(await blobs.put(env, f.data)) })));

  let version = app.draft_version;
  // The draft read above must still be the draft: not started by a concurrent upload, not published meanwhile.
  const statements: D1PreparedStatement[] = [guard(env, '(SELECT draft_version FROM apps WHERE id = ?) IS ?', app.id, app.draft_version)];
  if (version === null) {
    version = ((await env.DB.prepare('SELECT MAX(version) AS v FROM app_versions WHERE app_id = ?').bind(app.id).first<number>('v')) ?? 0) + 1;
    statements.push(
      env.DB.prepare('INSERT INTO app_versions (app_id, version, note, created, created_by) VALUES (?, ?, ?, ?, ?)').bind(app.id, version, note ?? null, Date.now(), actor.name),
      env.DB.prepare('INSERT INTO app_files (app_id, version, path, blob, size, content_type, git) SELECT app_id, ?, path, blob, size, content_type, git FROM app_files WHERE app_id = ? AND version = ?').bind(version, app.id, app.live_version),
      env.DB.prepare('UPDATE apps SET draft_version = ? WHERE id = ? AND owner = ?').bind(version, app.id, actor.owner),
    );
  } else {
    // The draft's files are about to change, so the commit it had no longer names them. The commit after this batch sets the new one.
    statements.push(env.DB.prepare('UPDATE app_versions SET "commit" = NULL WHERE app_id = ? AND version = ?').bind(app.id, version));
    if (note !== undefined) statements.push(addNote(env, app.id, version, note));
  }
  for (const [path, content] of Object.entries(files)) {
    if (content === null) statements.push(env.DB.prepare('DELETE FROM app_files WHERE app_id = ? AND version = ? AND path = ?').bind(app.id, version, path));
  }
  for (const f of stored) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO app_files (app_id, version, path, blob, size, content_type) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (app_id, version, path) DO UPDATE SET git = CASE WHEN blob = excluded.blob THEN git END, blob = excluded.blob, size = excluded.size, content_type = excluded.content_type`,
      ).bind(app.id, version, f.path, f.blob, f.size, f.contentType),
    );
  }
  // Checked again inside the batch: uploads that each fit can still overflow together.
  statements.push(
    guard(env, '(SELECT COALESCE(SUM(size), 0) FROM app_files WHERE app_id = ? AND version = ?) <= ?', app.id, version, LIMITS.version_bytes),
    guard(env, '(SELECT COUNT(*) FROM app_files WHERE app_id = ? AND version = ?) <= ?', app.id, version, LIMITS.version_files),
    ...(await quota.bytesGuard(env, actor.owner, app.id, version)),
  );

  statements.push(event(env, actor, app.id, 'app.update', { after: { version, note: note ?? null, files: Object.fromEntries(Object.entries(files).map(([path, content]) => [path, content === null ? 'deleted' : 'written'])) } }));
  await commit(env, statements);
  return apps.get(env, actor, app.id);
}

/** How the app's repo stands: the newest version's commit, and why it has none when the last try failed. */
async function gitState(env: Env, appId: string): Promise<GitState> {
  const row = await env.DB.prepare(
    'SELECT (SELECT "commit" FROM app_versions WHERE app_id = ?1 ORDER BY version DESC LIMIT 1) AS head, (SELECT error FROM app_repos WHERE app_id = ?1) AS error',
  ).bind(appId).first<GitState>();
  return { head: row?.head ?? null, error: row?.head ? null : (row?.error ?? null) };
}

/** A call to the app's repo that the caller is waiting on: when Artifacts fails it, the answer is a 502 in plain words. */
const upstream = <T>(call: Promise<T>): Promise<T> =>
  call.catch((error) => {
    throw error instanceof CoreError ? error : new CoreError(502, 'upstream', `The app's git repo did not answer, so nothing was changed. Try again in a moment. (${error instanceof Error ? error.message : error})`.slice(0, 600));
  });

type VersionRow = { version: number; note: string | null; commit: string | null };
const newestVersion = (env: Env, appId: string) => env.DB.prepare('SELECT version, note, "commit" FROM app_versions WHERE app_id = ? ORDER BY version DESC LIMIT 1').bind(appId).first<VersionRow>();
const messageOf = (v: VersionRow) => v.note ?? `Version ${v.version}`;

/**
 * Commits a version to the app's repo; never rejects. The repo of a copy (`apps.duplicate`) is first made as a fork of
 * its source's, which keeps the history: a copy with no repo yet is forked here. That is right after the copy is made
 * (`Plan.after`), or, had that been cut short, the first time its repo is needed. When the fork fails, `mirror` makes
 * a plain repo.
 */
async function mirrorVersion(env: Env, appId: string, v: VersionRow, wait?: number) {
  try {
    const from = await env.DB.prepare(
      `SELECT e.after ->> '$.from.app_id' AS app_id, e.after ->> '$.from.version' AS version FROM events e
       WHERE e.app_id = ?1 AND e.action = 'app.create' AND NOT EXISTS (SELECT 1 FROM app_repos WHERE app_id = ?1)`,
    ).bind(appId).first<{ app_id: string | null; version: number | null }>();
    if (from?.app_id) {
      await repos.fork(env, from.app_id, appId);
      // The fork holds every file the source's repo held, so those files need not be sent again.
      await env.DB.prepare(
        'UPDATE app_files SET git = (SELECT s.git FROM app_files s WHERE s.app_id = ?1 AND s.version = ?2 AND s.path = app_files.path AND s.blob = app_files.blob) WHERE app_id = ?3 AND git IS NULL',
      ).bind(from.app_id, from.version, appId).run();
    }
  } catch {
    // no fork: a plain repo
  }
  return repos.mirror(env, appId, v.version, messageOf(v), wait);
}

/**
 * The newest version's commit, made now if it has none: what the repo is caught up to before anyone clones or syncs.
 * Null for an app with no version. Unlike a version write, this waits for the commit to its end (`LIMITS.commit_ms`):
 * the caller is about to hand out the repo, or to read it, and must not do so while it holds half a version.
 */
async function caughtUp(env: Env, appId: string) {
  const newest = await newestVersion(env, appId);
  if (!newest || newest.commit) return newest?.commit ?? null;
  const commit = await mirrorVersion(env, appId, newest, LIMITS.commit_ms + 5_000);
  if (!commit) throw new CoreError(502, 'upstream', `The app's git repo could not be brought up to version ${newest.version}: ${(await gitState(env, appId)).error ?? 'it did not answer'}. Try again in a moment.`);
  return commit;
}

/**
 * Publishing the draft is refused while `main` holds a push that never became the draft, so an agent that pushed and
 * forgot `git_sync` does not publish the files from before its push. One read of the repo's head per request.
 * Any head that is not the draft's commit counts: Handroll always commits on top of the head, so a different head is
 * someone else's push. Not checked: a draft with no commit (its own commit failed, so the head says nothing), an app
 * with no repo, going back to an earlier version, and approving a request that was already asked for. When Artifacts
 * does not answer the publish goes through: the working product comes first, and the Worker's log says so.
 */
async function assertSynced(env: Env, appId: string, draft: number) {
  if (!artifactsOn(env)) return;
  const commit = await commitOf(env, appId, draft);
  if (!commit) return;
  const head = await repos.head(env, appId).catch((error) => {
    console.warn(`publish of app ${appId}: its repo did not answer, so the draft was published without checking for a push that was not synced`, error);
    return null;
  });
  if (!head || head === commit) return;
  throw new CoreError(
    409,
    'conflict',
    `Files were pushed to this app with git (commit ${head.slice(0, 7)}) and have not been taken into the draft, so publishing now would leave them out. An agent takes them in with git_sync; then publish. To publish the draft as it is instead, change any file with write_app_files first: that puts the repo back on the draft.`,
    { unsynced: head, commit },
  );
}

/** The rules of a pushed tree that end the walk before anything deeper is read: `repos.tree` calls this for every file and folder as it is listed. */
function treeRules() {
  let files = 0;
  let folders = 0;
  return ({ path, type }: { path: string; type: string }) => {
    if (type === 'tree') {
      // A folder of installed packages at the top is a build's leftovers, thousands of files that are not the app. (Deeper down, a bundler puts fonts and images under a folder of that name.)
      if (path === 'node_modules') throw invalid('files.node_modules', 'The pushed commit has a "node_modules" folder. A repo holds the app\'s files and nothing a build installs: take the folder out of the commit (git rm -r --cached node_modules), keep it outside the clone or in .git/info/exclude, and push again.');
      if (path.split('/').length > LIMITS.sync_depth) throw invalid(`files.${path.slice(0, 200)}`, `The pushed commit has folders more than ${LIMITS.sync_depth} deep ("${path.slice(0, 200)}"). Push a flatter tree.`);
      if (++folders > LIMITS.sync_folders) throw invalid('files', `The pushed commit has more than ${LIMITS.sync_folders} folders; an app synced from git holds at most that many. Push a smaller tree.`);
      return;
    }
    if (++files > LIMITS.version_files) throw invalid('files', `The pushed commit has more than ${LIMITS.version_files} files; an app synced from git holds at most that many. Push a smaller tree.`);
    if (type === 'symlink') throw invalid(`files.${path}`, `"${path}" is a symbolic link. An app holds plain files only; push a commit without it.`);
    if (type === 'gitlink') throw invalid(`files.${path}`, `"${path}" is a git submodule. An app holds plain files only; push a commit without it.`);
    checkPath(path);
  };
}

/** One attempt at a sync; `apps.syncPush` retries it once when a write lands first. */
async function syncDraft(env: Env, actor: Author, appId: string, note?: string): Promise<{ status: 'synced' | 'unchanged'; commit: string | null; app: AppDetail }> {
  const app = await loadApp(env, actor, appId);
  checkNote(note);
  // A version whose own commit failed goes first, so the head is never mistaken for a push.
  const known = await caughtUp(env, app.id);
  const head = await upstream(repos.head(env, app.id));
  if (!head || head === known) return { status: 'unchanged', commit: head, app: await apps.get(env, actor, app.id) };

  const tree = await upstream(repos.tree(env, app.id, head, treeRules()));
  // Bytes Handroll already has under the same git id, in any version of this app, are not read again.
  const seen = await env.DB.prepare('SELECT DISTINCT git, blob, size FROM app_files WHERE app_id = ? AND git IN (SELECT value FROM json_each(?))').bind(app.id, JSON.stringify([...new Set(tree.map((f) => f.git))])).all<{ git: string; blob: string; size: number }>();
  const stored = new Map(seen.results.map((f) => [f.git, { blob: f.blob, size: f.size }]));
  const pathsOf = new Map<string, string[]>();
  for (const f of tree) pathsOf.set(f.git, [...(pathsOf.get(f.git) ?? []), f.path]);
  const fresh = [...pathsOf.keys()].filter((id) => !stored.has(id));
  if (fresh.length > LIMITS.sync_files) throw invalid('files', `The pushed commit adds or changes ${fresh.length} files; one sync reads at most ${LIMITS.sync_files}. Push the change in smaller commits and call git_sync after each.`);
  let total = tree.reduce((sum, f) => sum + (stored.get(f.git)?.size ?? 0), 0);
  checkTotal(total); // what is known already, before anything is read
  // One file at a time. Artifacts hands a file over whole and says its size only then (a tree entry has none), so
  // the most a sync holds is one file as large as a push may carry (32 MiB, refused here without being copied) or
  // one file an app may hold, twice (20 MB): well under a Worker's 128 MB. A commit that is too large in all is
  // refused at the file that takes it over, before the next is read.
  await upstream(
    repos.blobs(env, app.id, fresh, LIMITS.file_bytes, async (id, file) => {
      const paths = pathsOf.get(id)!;
      if (!file) throw new CoreError(502, 'upstream', `The app's git repo did not return "${paths[0]}", so nothing was changed. Try again in a moment.`);
      checkSize(paths[0]!, file.size);
      checkTotal((total += file.size * paths.length));
      stored.set(id, await blobs.put(env, file.bytes!));
    }),
  );

  const base = app.draft_version ?? app.live_version;
  const before = new Map((base === null ? [] : await filesOf(env, app.id, base)).map((f) => [f.path, f.blob]));
  const files = tree.map((f) => ({ path: f.path, ...stored.get(f.git)!, content_type: contentTypeOf(f.path), git: f.git }));
  const changed = Object.fromEntries([
    ...files.filter((f) => before.get(f.path) !== f.blob).map((f) => [f.path, 'written']),
    ...[...before.keys()].filter((path) => !files.some((f) => f.path === path)).map((path) => [path, 'deleted']),
  ]);
  const text = note ?? ((await upstream(repos.subject(env, app.id, head))).slice(0, 200) || undefined);

  let version = app.draft_version;
  const statements: D1PreparedStatement[] = [guard(env, '(SELECT draft_version FROM apps WHERE id = ?) IS ?', app.id, app.draft_version)];
  if (version === null) {
    version = ((await env.DB.prepare('SELECT MAX(version) AS v FROM app_versions WHERE app_id = ?').bind(app.id).first<number>('v')) ?? 0) + 1;
    statements.push(
      env.DB.prepare('INSERT INTO app_versions (app_id, version, note, created, created_by, "commit") VALUES (?, ?, ?, ?, ?, ?)').bind(app.id, version, text ?? null, Date.now(), actor.name, head),
      env.DB.prepare('UPDATE apps SET draft_version = ? WHERE id = ? AND owner = ?').bind(version, app.id, actor.owner),
    );
  } else {
    statements.push(
      env.DB.prepare('UPDATE app_versions SET "commit" = ? WHERE app_id = ? AND version = ?').bind(head, app.id, version),
      ...(text === undefined ? [] : [addNote(env, app.id, version, text)]),
      env.DB.prepare('DELETE FROM app_files WHERE app_id = ? AND version = ?').bind(app.id, version),
    );
  }
  // The draft's whole file list is the commit's tree. A statement carries 500 files, so a large tree stays a small batch.
  for (let i = 0; i < files.length; i += 500) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO app_files (app_id, version, path, blob, size, content_type, git)
         SELECT ?1, ?2, value ->> 'path', value ->> 'blob', value ->> 'size', value ->> 'content_type', value ->> 'git' FROM json_each(?3)`,
      ).bind(app.id, version, JSON.stringify(files.slice(i, i + 500))),
    );
  }
  statements.push(event(env, actor, app.id, 'app.update', { after: { version, note: text ?? null, commit: head, files: changed } }));
  await commit(env, statements);
  return { status: 'synced', commit: head, app: await apps.get(env, actor, app.id) };
}

// ---- the core ----------------------------------------------------------------

export const apps: AppsCore = {
  async list(env, actor) {
    // Why a paused script is paused comes from its newest `script.pause` event, as `scriptState` reads it.
    const rows = await env.DB.prepare(
      `SELECT a.*, CASE WHEN s.paused IS NULL THEN NULL ELSE (SELECT e.after ->> 'reason' FROM events e WHERE e.app_id = a.id AND e.action = 'script.pause' ORDER BY e.id DESC LIMIT 1) END AS script_paused
       FROM apps a LEFT JOIN scripts s ON s.app_id = a.id
       WHERE a.owner = ?1 AND a.deleted IS NULL AND (?2 IS NULL OR a.id = ?2) ORDER BY a.name`,
    ).bind(actor.owner, 'appId' in actor ? actor.appId : null).all<AppRow & { script_paused: AppListItem['script_paused'] }>();
    // An installed app is told nothing of its script, as in `get`.
    const username = await users.usernameOf(env, actor.owner);
    return Promise.all(rows.results.map(async (row) => ({ ...(await summary(env, row, username)), script_paused: actor.type === 'app' ? null : row.script_paused })));
  },

  async get(env, actor, ref) {
    const [app, username] = await Promise.all([loadApp(env, actor, ref), users.usernameOf(env, actor.owner)]);
    // A session sees every pending approval, an agent its own, an app token none.
    const asker = actor.type === 'session' ? null : actor.type === 'agent' ? actor.id : '';
    const [counts, versions, files, pending] = await env.DB.batch([
      env.DB.prepare('SELECT kind, COUNT(*) AS n FROM records WHERE app_id = ? AND deleted IS NULL GROUP BY kind').bind(app.id),
      env.DB.prepare('SELECT version, note, created, created_by, published, "commit" FROM app_versions WHERE app_id = ? ORDER BY version').bind(app.id),
      env.DB.prepare('SELECT path, blob, size, content_type FROM app_files WHERE app_id = ? AND version = ? ORDER BY path').bind(app.id, app.draft_version ?? app.live_version),
      env.DB.prepare("SELECT * FROM approvals WHERE app_id = ?1 AND status = 'pending' AND (?2 IS NULL OR agent_id = ?2) ORDER BY created").bind(app.id, asker),
    ]);
    const count = new Map((counts.results as { kind: string; n: number }[]).map((c) => [c.kind, c.n]));
    const grants = JSON.parse(app.grants) as AppGrants;
    // An app actor never learns of kinds its grants keep from it.
    const visible = (kind: string) => actor.type !== 'app' || kind in grants.records;
    return {
      ...(await summary(env, app, username)),
      icon: app.icon,
      kinds: (await loadKinds(env, app.id)).filter((k) => visible(k.name)).map((k) => ({ ...k, record_count: count.get(k.name) ?? 0 })),
      grants,
      versions: versions.results as AppDetail['versions'],
      files: files.results as AppDetail['files'],
      // What the script may touch names kinds, so an installed app, which is kept from some, is not told.
      script: actor.type === 'app' ? null : await scriptState(env, app),
      git: actor.type === 'app' || !artifactsOn(env) ? null : await gitState(env, app.id),
      pending_approvals: (pending.results as ApprovalRow[]).map((row) => approvalView(env, row, username)),
    };
  },

  create: (env, actor, input, reason) => gated(env, actor, { type: 'create_app', app: input }, null, reason),

  changeKinds: (env, actor, appId, kinds, reason, records) => gated(env, actor, { type: 'change_kinds', kinds, ...(records && { grants: { records } }) }, appId, reason),

  changeGrants: (env, actor, appId, grants, reason) => gated(env, actor, { type: 'change_grants', grants: grants as AppGrants }, appId, reason),

  changeIdentity: (env, actor, appId, identity, reason) => gated(env, actor, { type: 'change_identity', name: identity?.name, icon: identity?.icon, accent: identity?.accent }, appId, reason),

  async publish(env, actor, appId, version, reason) {
    assertAuthor(actor);
    const app = await loadApp(env, actor, appId);
    const target = version ?? app.draft_version;
    if (target == null) throw new CoreError(409, 'conflict', 'There is no draft to publish. Upload files first, or name a version to go back to.');
    if (target === app.draft_version) await assertSynced(env, app.id, target);
    return gated(env, actor, { type: 'publish', version: target }, appId, reason);
  },

  async writeFiles(env, actor, appId, files, note) {
    // A concurrent upload that lands first trips a guard; one retry re-reads the draft, so both land or the cap refuses cleanly.
    const written = await writeDraft(env, actor, appId, files, note).catch((error) =>
      error instanceof CoreError && error.code === 'conflict' ? writeDraft(env, actor, appId, files, note) : Promise.reject(error),
    );
    if (!artifactsOn(env)) return written;
    // The write has succeeded whatever the repo answers: a commit that fails is noted on the app and made later.
    await mirrorVersion(env, written.id, written.versions.at(-1)!);
    return apps.get(env, actor, written.id);
  },

  async entry(env, appId, path, draft) {
    // A preview with no draft in progress shows the live version rather than nothing.
    return env.DB.prepare(
      `SELECT f.path, f.blob, f.size, f.content_type FROM apps a JOIN app_files f ON f.app_id = a.id
         AND f.version = ${draft ? 'COALESCE(a.draft_version, a.live_version)' : 'a.live_version'}
       WHERE a.id = ? AND a.deleted IS NULL AND f.path = ?`,
    )
      .bind(appId, path)
      .first<FileEntry>();
  },

  changeScriptGrants: (env, actor, appId, grants, reason) => gated(env, actor, { type: 'change_script_grants', grants }, appId, reason),

  async duplicate(env, actor, appId, input, reason) {
    if (!artifactsOn(env)) throw gitOff();
    assertAuthor(actor);
    const source = await loadApp(env, actor, appId);
    if (!isObject(input)) throw new CoreError(400, 'bad_request', 'Missing the slug and name of the copy');
    if (source.live_version === null) throw new CoreError(409, 'conflict', `"${source.name}" has never been published, so there is no version to copy. Publish it first.`);
    const { slug, name, icon, accent }: DuplicateInput = input;
    const app: CreateAppInput = {
      slug,
      name,
      icon: icon ?? source.icon,
      accent: accent ?? source.accent,
      kinds: await loadKinds(env, source.id),
      grants: JSON.parse(source.grants),
    };
    return gated(env, actor, { type: 'create_app', app, from: { app_id: source.id, name: source.name, version: source.live_version } }, null, reason);
  },

  async gitAccess(env, actor, appId, scope) {
    if (!artifactsOn(env)) throw gitOff();
    assertAuthor(actor);
    const app = await loadApp(env, actor, appId);
    if (scope !== 'read' && scope !== 'write') throw invalid('scope', 'scope is "read" or "write"');
    // A clone made with this token checks out the newest version's files.
    const head = await caughtUp(env, app.id);
    return { ...(await upstream(repos.token(env, app.id, scope))), scope, branch: 'main', head };
  },

  async syncPush(env, actor, appId, note) {
    if (!artifactsOn(env)) throw gitOff();
    assertAuthor(actor);
    // A write that lands first trips the guard; one retry reads the app again.
    return syncDraft(env, actor, appId, note).catch((error) => (error instanceof CoreError && error.code === 'conflict' ? syncDraft(env, actor, appId, note) : Promise.reject(error)));
  },

  async remove(env, actor, appId) {
    if (actor.type !== 'session') throw new CoreError(403, 'forbidden', 'Only the owner can remove an app');
    const app = await loadApp(env, actor, appId);
    await commit(env, [
      env.DB.prepare('UPDATE apps SET deleted = ? WHERE id = ? AND owner = ?').bind(Date.now(), app.id, actor.owner),
      event(env, actor, app.id, 'app.remove', { before: { slug: app.slug, name: app.name } }),
      env.DB.prepare('DELETE FROM push_subscriptions WHERE app_id = ? AND owner = ?').bind(app.id, actor.owner), // a removed app has nobody to notify
      env.DB.prepare('DELETE FROM scripts WHERE app_id = ? AND owner = ?').bind(app.id, actor.owner), // and no script left to run
      env.DB.prepare("UPDATE approvals SET status = 'denied', result = ?, decided = ? WHERE app_id = ? AND owner = ? AND status = 'pending'")
        .bind(JSON.stringify(new CoreError(404, 'not_found', 'The app was removed').toJSON()), Date.now(), app.id, actor.owner),
    ]);
    await repos.remove(env, app.id); // which ends every git token for it; a failure is left on its app_repos row
  },
};
