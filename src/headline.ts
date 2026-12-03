// What an approval says in one line. Pure TypeScript, shared by the super app's consent screen and approvals list
// and by the push notification that tells the owner one is waiting, so the two never word it differently.
import { LIMITS, kindsGranted, type ApprovalPayload, type Gates, type HostGrant, type ScriptGrants } from './contract';

/**
 * What each approval rule holds back, as Settings lists the switches and the agent consent page lists what an
 * agent will ask first. A change of name, icon or colour follows `create_app`, so its label says so.
 */
export const GATE_LABELS: [keyof Gates, string][] = [
  ['create_app', 'Creating a new app, or changing an app’s name, icon or colour'],
  ['change_kinds', 'Changing what an app keeps'],
  ['change_grants', 'Letting you do more in an app'],
  ['publish', 'Making a new version of an app live'],
];

/** The approval no switch turns off: anything an agent's change adds to what a script may do. */
export const SCRIPT_ASKS = 'Letting an app’s script do something new on its own';

/** `appName` is the app the change is for; a request to create an app names it itself. */
export function approvalHeadline(agentName: string, payload: ApprovalPayload, appName = 'an app') {
  switch (payload.type) {
    case 'create_app': return payload.from ? `${agentName} wants to make a copy of ${payload.from.name} called ${payload.app.name}` : `${agentName} wants to create an app called ${payload.app.name}`;
    case 'change_kinds': return `${agentName} wants to change what ${appName} keeps`;
    case 'change_grants': return `${agentName} wants to change what you can do in ${appName}`;
    case 'change_identity': return payload.name === undefined ? `${agentName} wants to change how ${appName} looks` : `${agentName} wants to rename ${appName} to ${payload.name}${payload.icon === undefined && payload.accent === undefined ? '' : ' and change how it looks'}`;
    case 'change_script_grants': return `${agentName} wants to change what ${appName} may do on its own`;
    case 'publish': return `${agentName} wants to make version ${payload.version} of ${appName} live`;
  }
}

/** A kind name as people say it: `meal_plan` is "meal plans". A name that already ends in "s" is left alone. */
function plural(kind: string) {
  const words = kind.replace(/_/g, ' ');
  if (words.endsWith('s')) return words;
  if (/[^aeiou]y$/.test(words)) return `${words.slice(0, -1)}ies`;
  return /(x|z|ch|sh)$/.test(words) ? `${words}es` : `${words}s`;
}
const listOf = (kinds: string[], type: 'conjunction' | 'disjunction') => new Intl.ListFormat('en-GB', { type }).format(kinds.map(plural));

// The parts every sentence about grants is made of, so a whole set and a change to one are worded alike.
const clock = (schedule: NonNullable<ScriptGrants['schedule']>) => (schedule === 'hourly' ? 'every hour' : `each day at ${schedule.daily % 12 || 12} ${schedule.daily < 12 ? 'AM' : 'PM'} (${schedule.tz} time)`);
const onChange = (kinds: string[]) => `when ${listOf(kinds, 'disjunction')} change`;
const runs = (appName: string, when: string) => `${appName} may run code ${when}`;
const reading = (kinds: string[]) => `read ${listOf(kinds, 'conjunction')}`;
const writing = (kinds: string[]) => `add, change and delete ${listOf(kinds, 'conjunction')}`;
const NOTIFIES = `It can send you notifications (at most ${LIMITS.notifications_per_day} a day)`;
const USES_AI = `It can use AI (at most ${LIMITS.ai_per_day} requests a day)`;
/** "read only", "read and send", "send and delete": GET reads, POST, PUT and PATCH send, DELETE deletes. */
function reach(methods: string[] = ['GET']) {
  const does = [methods.includes('GET') && 'read', methods.some((m) => m === 'POST' || m === 'PUT' || m === 'PATCH') && 'send', methods.includes('DELETE') && 'delete'].filter((word) => word !== false);
  return does.length === 1 ? `${does[0]} only` : new Intl.ListFormat('en-GB').format(does);
}
// A key the owner called "Garmin key" reads "the Garmin key", not "the Garmin key key"; a connection likewise.
const keyName = (name: string) => `the ${name.replace(/\s+key$/i, '')} key you saved`;
const using = (name: string, connections: readonly string[]) =>
  connections.includes(name) ? `, using the ${name.replace(/\s+connection$/i, '')} connection you set up` : `, using ${keyName(name)}`;
// A key with a `token_path` is sent only to that path, and buys the token each request carries.
const sends = (host: HostGrant, connections: readonly string[]) =>
  host.secret === undefined ? '' : host.token_path === undefined ? using(host.secret, connections) : `, trading ${keyName(host.secret)} for a short-lived token there`;
const contacts = (connections: readonly string[]) => (host: HostGrant) => `It can contact ${host.host} (${reach(host.methods)})${sends(host, connections)}`;

/**
 * What a script's grants let it do, as the sentences the owner reads: when it runs, what it can read and change,
 * whether it can notify or use AI, and each host it can contact. Every surface that shows grants (the consent screen,
 * the app page) words them with this. `connections` names the owner's keys that are connections to a service
 * (`ConnectorKeyView.connection`), so a host that uses one says so; any other name reads as a key.
 */
export function grantSentences(grants: ScriptGrants, appName: string, connections: readonly string[] = []): string[] {
  const { schedule } = grants;
  const on = [...new Set(grants.on_record ?? [])];
  const [readOnly, write] = [kindsGranted(grants.records, 'read'), kindsGranted(grants.records, 'write')];
  const hosts = grants.hosts ?? [];
  if (!schedule && !on.length && !readOnly.length && !write.length && !grants.notify && !grants.ai && !hosts.length) return [`The script of ${appName} may do nothing`];

  const changes = on.length ? onChange(on) : '';
  const can = [readOnly.length && reading(readOnly), write.length && writing(write)].filter(Boolean);
  return [
    runs(appName, schedule ? clock(schedule) : changes || 'only when you or an agent starts it'),
    ...(schedule && changes ? [`…and ${changes}`] : []),
    can.length ? `It can ${can.join('; it can ')}` : `It cannot read or change what ${appName} keeps`,
    ...(grants.notify ? [NOTIFIES] : []),
    ...(grants.ai ? [USES_AI] : []),
    ...hosts.map(contacts(connections)),
  ];
}

/** Whether a host in a new grant set reaches further than `before` let it: it is new, or gains a method or a key, or its key's `token_path` changes. */
const gainsHost = (before: ScriptGrants) => (host: HostGrant) => {
  const was = before.hosts?.find((h) => h.host === host.host);
  return !was || (host.methods ?? ['GET']).some((m) => !(was.methods ?? ['GET']).includes(m)) || (host.secret !== undefined && (host.secret !== was.secret || host.token_path !== was.token_path));
};

/**
 * What `after` adds to `before`, one sentence for each thing added, in the words of `grantSentences`: a schedule
 * that is new or different, kinds whose changes newly start the script, kinds newly read or changed, notifications,
 * AI, and each host that is new or gains a method or a key (worded in full, as it will be). Empty when the change only removes.
 */
export function grantChanges(before: ScriptGrants, after: ScriptGrants, appName: string, connections: readonly string[] = []): string[] {
  const fresh = (to: string[] = [], from: string[] = []) => [...new Set(to)].filter((kind) => !from.includes(kind));
  const on = fresh(after.on_record, before.on_record);
  const write = fresh(kindsGranted(after.records, 'write'), kindsGranted(before.records, 'write'));
  const read = fresh(kindsGranted(after.records, 'read'), Object.keys(before.records ?? {}));
  return [
    ...(after.schedule && JSON.stringify(after.schedule) !== JSON.stringify(before.schedule) ? [runs(appName, clock(after.schedule))] : []),
    ...(on.length ? [runs(appName, onChange(on))] : []),
    ...(read.length ? [`It can ${reading(read)}`] : []),
    ...(write.length ? [`It can ${writing(write)}`] : []),
    ...(after.notify && !before.notify ? [NOTIFIES] : []),
    ...(after.ai && !before.ai ? [USES_AI] : []),
    ...(after.hosts ?? []).filter(gainsHost(before)).map(contacts(connections)),
  ];
}

/**
 * What `after` keeps of `before`, in the words of `grantSentences`: the other half of `grantChanges`, so the two
 * lists together say everything `after` allows, and nothing twice. It has no line for what is absent ("only when you
 * or an agent starts it", "cannot read or change"), because beside a list of what is new such a line would be false.
 * Empty when nothing is kept.
 */
export function grantsKept(before: ScriptGrants, after: ScriptGrants, appName: string, connections: readonly string[] = []): string[] {
  const both = (a: string[] = [], b: string[] = []) => [...new Set(a)].filter((kind) => b.includes(kind));
  const schedule = after.schedule && JSON.stringify(after.schedule) === JSON.stringify(before.schedule) ? after.schedule : undefined;
  const on = both(after.on_record, before.on_record);
  const read = both(kindsGranted(after.records, 'read'), Object.keys(before.records ?? {}));
  const write = both(kindsGranted(after.records, 'write'), kindsGranted(before.records, 'write'));
  const can = [read.length && reading(read), write.length && writing(write)].filter(Boolean);
  return [
    ...(schedule ? [runs(appName, clock(schedule))] : []),
    ...(on.length ? [schedule ? `…and ${onChange(on)}` : runs(appName, onChange(on))] : []),
    ...(can.length ? [`It can ${can.join('; it can ')}`] : []),
    ...(after.notify && before.notify ? [NOTIFIES] : []),
    ...(after.ai && before.ai ? [USES_AI] : []),
    ...(after.hosts ?? []).filter((host) => !gainsHost(before)(host)).map(contacts(connections)),
  ];
}
