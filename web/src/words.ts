// Plain-language wording. The default screens never say schema, kind, scope, token, grant or OAuth.
import { LIMITS, type EgressLogView, type EventView, type FileChange, type FileEntry, type HostGrant, type KindDef, type RecordGrants, type VersionDiff } from '../../src/contract';

const FIELD: Record<string, string> = { url: 'link', id: 'ID' };
const text = (s: string) => s.replace(/_/g, ' ');

export const fields = (kind: KindDef) => Object.keys((kind.schema.properties as object | undefined) ?? {}).map((k) => FIELD[k] ?? text(k));

/** Whether a kind has a field that looks like the address of a picture, which the app would load from another site. */
export const loadsPictures = (kinds: KindDef[]) => kinds.some((k) => Object.keys((k.schema.properties as object | undefined) ?? {}).some((f) => /image|photo|picture|thumbnail/i.test(f)));
export const PICTURES = 'This app may load pictures from other websites, which lets those sites see your IP address.';

export function plural(kind: string) {
  const k = text(kind);
  return /[^aeiou]y$/.test(k) ? `${k.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(k) ? `${k}es` : `${k}s`;
}
export const singular = text;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function list(items: string[]) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "You can read and change bookmarks and read recipes", or "You have no access". */
export function youCan(scope: RecordGrants, future = false) {
  const names = (level: string) => Object.keys(scope).filter((k) => scope[k] === level).map(plural);
  const write = names('write');
  const read = names('read');
  const can = [write.length && `read and change ${list(write)}`, read.length && `read ${list(read)}`].filter(Boolean).join(' and ');
  return can ? `You ${future ? 'will be able to' : 'can'} ${can}` : `You ${future ? 'will have' : 'have'} no access`;
}

/** A record's name: its title, else its name, else its first piece of text. */
export function recordTitle(data: Record<string, unknown> | null | undefined) {
  const d = data ?? {};
  const pick = d.title ?? d.name ?? Object.values(d).find((v) => typeof v === 'string' && v);
  return typeof pick === 'string' ? pick : 'an item';
}

// A time and its AM or PM stay on one line: some browsers put an ordinary space between them.
const whole = (time: string) => time.replace(/\s(?=[AP]M\b)/, '\u00a0');
export const when = (ms: number) => whole(new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
export const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
export const clock = (ms: number) => whole(new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));

/** "Recipes’ script", "Journal’s script": how the screens name the code an app runs on its own. */
export const scriptOf = (appName: string) => `${appName}${appName.endsWith('s') ? '’' : '’s'} script`;

// What a script did reads as the app's script, never as an agent or the person.
const who = (e: EventView, appName: string) =>
  e.actor_type === 'session' || e.actor_type === 'app' ? 'You' : e.actor_type === 'script' && appName ? scriptOf(appName) : e.actor_name;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** The first line of an error: the rest is where in the code it happened. */
export const firstLine = (error: string | null | undefined) => (error ?? '').split('\n')[0].trim() || 'no reason given';

/** "3 changes, 1 notification", or nothing when it did neither. */
export const tally = (changes = 0, notifications = 0) => [changes && count(changes, 'change'), notifications && count(notifications, 'notification')].filter(Boolean).join(', ');

type Ran = { ok?: boolean; error?: string | null; changes?: number; notifications?: number };
/** "Recipes’ script ran at 7:00 AM: 3 changes, 1 notification", or that it failed and why. */
function ran(e: EventView, appName: string) {
  const r = (e.after ?? {}) as Ran;
  const what = tally(r.changes, r.notifications);
  const at = `${scriptOf(appName)} ${r.ok === false ? 'failed' : 'ran'} at ${clock(e.created)}`;
  return r.ok === false ? `${at}${what ? `, after ${what}` : ''}: ${firstLine(r.error)}` : `${at}: ${what || 'nothing changed'}`;
}

/** One entry of the feed: an event, and for a script's run everything else that run did, newest first. */
export interface Line { event: EventView; parts: EventView[] | null }

/** Events as the feed lists them: one line per run of a script, with its changes and notifications under it. */
export function lines(events: EventView[]): Line[] {
  const out: Line[] = [];
  const runs = new Map<string, Line>();
  for (const e of events) {
    const run = e.run_id ? runs.get(e.run_id) : undefined;
    if (!run) {
      const line = { event: e, parts: e.run_id ? [] : null };
      if (e.run_id) runs.set(e.run_id, line);
      out.push(line);
    } else if (e.action === 'script.run') {
      run.parts!.unshift(run.event);
      run.event = e;
    } else run.parts!.push(e);
  }
  return out;
}

type Upload = { version?: number; note?: string | null; files?: Record<string, string> };
/** "changed 3 files in draft 4 of" */
function upload(u: Upload | null) {
  const n = Object.keys(u?.files ?? {}).length;
  const what = n ? `changed ${n} ${n === 1 ? 'file' : 'files'} in` : 'worked on';
  return `${what}${u?.version ? ` draft ${u.version} of` : ''}`;
}

/** One line of the activity feed. `by` replaces who did it, for a line listed under its script's run. */
export function sentence(e: EventView, appName: string, by?: string) {
  const w = by ?? who(e, appName);
  const thing = e.kind ? singular(e.kind) : 'item';
  const rec = (e.after ?? e.before) as { data?: Record<string, unknown> } | null;
  const item = `${thing} “${recordTitle(rec?.data)}”`;
  switch (e.action) {
    case 'record.create': return `${w} added ${item}`;
    case 'record.update': return `${w} changed ${item}`;
    case 'record.delete': return `${w} deleted ${item}`;
    case 'record.restore': return `${w} brought back ${item}`;
    case 'record.purge': return `${w} deleted ${item} for good`;
    case 'app.create': return `${w} created the app ${appName}`;
    case 'app.update': return `${w} ${upload(e.after as Upload | null)} ${appName}`;
    case 'app.publish': return `${w} made ${appName} live${(e.after as { live_version?: number } | null)?.live_version ? ` (version ${(e.after as { live_version: number }).live_version})` : ''}`;
    case 'app.remove': return `${w} removed the app ${appName}`;
    case 'identity.change': return `${w} changed the name or look of ${appName}`;
    case 'kind.change': return `${w} changed what ${appName} keeps`;
    case 'app.notify': return `${w} sent a notification from ${appName}${(e.after as { title?: string } | null)?.title ? `: “${(e.after as { title: string }).title}”` : ''}`;
    case 'grants.change': return `${w} changed what you can do in ${appName}`;
    case 'script.change': return `${w} changed what ${appName} may do on its own`;
    case 'script.run': return ran(e, appName);
    case 'script.pause': return (e.after as { reason?: string } | null)?.reason === 'failures' ? `${scriptOf(appName)} was paused after failing ${LIMITS.failures_to_pause} times in a row` : `${w} paused ${scriptOf(appName)}`;
    case 'script.resume': return `${w} started ${scriptOf(appName)} again`;
  }
}

/** One request an app's script made to another service: what it did, and where. Never the query, which is not kept. */
export function requestLine(r: Pick<EgressLogView, 'method' | 'host' | 'path'>) {
  const did = r.method === 'GET' ? 'Read from' : r.method === 'DELETE' ? 'Asked to delete at' : 'Sent to';
  return `${did} ${r.host}${r.path === '/' ? '' : r.path}`;
}

/** Whether Handroll let the request through, and if the service then turned it down. */
export function requestOutcome(r: Pick<EgressLogView, 'allowed' | 'status'>) {
  if (!r.allowed) return 'Refused';
  if (r.status === null) return 'Allowed, but the service did not answer';
  return r.status < 400 ? 'Allowed' : `Allowed, but the service said no (${r.status})`;
}

/** The services a script would use a saved key for, where no key of that name is saved for that address. */
export const missingKeys = (hosts: HostGrant[] = [], keys: { name: string; host: string }[]) =>
  hosts.filter((h) => h.secret !== undefined && !keys.some((k) => k.name === h.secret && k.host === h.host));

/** The services a script would use a connection for, where the service has stopped accepting that connection. */
export const lapsedConnections = (hosts: HostGrant[] = [], keys: { name: string; host: string; connection?: { connected: boolean } }[]) =>
  hosts.filter((h) => keys.some((k) => k.name === h.secret && k.host === h.host && k.connection?.connected === false));

/** The names, among what the owner set up, that are connections: how `grantSentences` knows to say "connection". */
export const connectionNames = (keys: { name: string; connection?: unknown }[] = []) => keys.filter((k) => k.connection).map((k) => k.name);

/** An address as people paste it, made into the bare name a key is saved for: "https://API.example.com/v1" is "api.example.com". */
export const bareAddress = (typed: string) => typed.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '');

export const FEEDBACK_TYPE: Record<string, string> = { blocker: 'Blocked', pitfall: 'Pitfall', dead_end: 'Dead end', idea: 'Idea' };

// ---- what a new version changes ---------------------------------------------
// The screens say "what changed" and "a copy"; a version's reference is only ever shown under details.

/** "340 bytes", "12 kB", "1.1 MB". */
export const fileSize = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : bytes >= 1000 ? `${Math.round(bytes / 1000)} kB` : `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`);

/** "3 files change, 1 is added and 2 are removed." The first part names files; the rest lean on it. */
export function changeSummary(diff: Pick<VersionDiff, 'from' | 'files'>) {
  const n = (change: FileChange['change']) => diff.files.filter((f) => f.change === change).length;
  if (!diff.from) return `This is the first version to go live. It has ${count(n('added'), 'file')}.`;
  const parts = ([['changed', 'changes', 'change'], ['added', 'is added', 'are added'], ['removed', 'is removed', 'are removed']] as const).flatMap(([change, one, many]) => (n(change) ? [{ n: n(change), verb: n(change) === 1 ? one : many }] : []));
  if (!parts.length) return 'None of its files change.';
  return `${list(parts.map((p, i) => (i === 0 ? `${count(p.n, 'file')} ${p.verb}` : `${p.n} ${p.verb}`)))}.`;
}

/** The file an app's own code lives in: it runs with nobody watching, so a change to it is said out loud. */
export const SCRIPT_FILE = 'script.js';
export function scriptChange(files: Pick<FileChange, 'path' | 'change'>[], appName: string) {
  const change = files.find((f) => f.path === SCRIPT_FILE)?.change;
  if (!change) return null;
  const what = change === 'added' ? `This adds code that ${appName} runs on its own` : change === 'removed' ? `This removes the code that ${appName} runs on its own` : `This changes the code that ${appName} runs on its own`;
  return change === 'removed' ? `${what}.` : `${what}. It can still do only what you have allowed.`;
}

/** One file of the list: "Added, 12 kB", "Removed", "Changed, 1.1 MB (it was 900 kB)". */
export function fileChange(f: Pick<FileChange, 'change' | 'before' | 'after'>) {
  if (f.change === 'removed' || !f.after) return 'Removed';
  if (f.change === 'added' || !f.before) return `Added, ${fileSize(f.after.size)}`;
  return `Changed, ${fileSize(f.after.size)}${f.before.size === f.after.size ? '' : ` (it was ${fileSize(f.before.size)})`}`;
}

export interface PatchLine { type: 'add' | 'del' | 'same' | 'at'; text: string }
/**
 * A unified patch as lines to show: added, removed and unchanged ones, and "Around line 12" where a new stretch
 * begins. The file header and the "no newline" marker are left out. Always shown as text, never as markup.
 */
export function patchLines(patch: string): PatchLine[] {
  const out: PatchLine[] = [];
  let body = false;
  for (const line of patch.split('\n')) {
    const at = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    if (at) {
      body = true;
      out.push({ type: 'at', text: `Around line ${Math.max(1, Number(at[1]))}` });
    } else if (body && line[0] === '+') out.push({ type: 'add', text: line.slice(1) });
    else if (body && line[0] === '-') out.push({ type: 'del', text: line.slice(1) });
    else if (body && line[0] === ' ') out.push({ type: 'same', text: line.slice(1) });
  }
  return out;
}

/** Whether a version's files are still the ones a publish was asked for (`pinned`: path to blob). */
export const sameFiles = (pinned: Record<string, string>, files: Pick<FileEntry, 'path' | 'blob'>[]) =>
  files.length === Object.keys(pinned).length && files.every((f) => pinned[f.path] === f.blob);

/** The first seven characters of a version's reference, as it is shown under details. */
export const shortRef = (commit: string) => commit.slice(0, 7);

/** An address for a copy, from its name: "Recipes copy" is "recipescopy". Lowercase letters and digits, starting with a letter, at most 31. */
export const slugFrom = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 31);
