import type { HostGrant } from '../../src/contract';
import { bareAddress, lapsedConnections, missingKeys } from './words';

// What Keys & connected services (`Keys` in settings.tsx) does next, apart from the page so it can be tested: what the
// approval the visit is for still needs, the one next step, and what each list that comes in does about it.

/** One of the page's two forms, for a key and for connecting a service: the name and address in it, and whether it is open. */
export type Form = { name: string; host: string; open: boolean };
export const EMPTY: Form = { name: '', host: '', open: false };

export type Note = { text: string; error?: boolean };

/** Something still needed here, and the control that sees to it: a connection's Reconnect, or a form's submit. */
export type Need = { name: string; host: string; by: 'reconnect' | 'save' | 'connect' };

export type Facts = {
  /** What the approval the visit is for would let its app's script reach, while it waits; null when none waits. */
  waiting: HostGrant[] | null;
  keys: { name: string; host: string; connection?: { connected: boolean } }[];
  /** The connection the visit came for: the one a link said to reconnect, or the one the trip to the service was for. */
  cameFor: string;
  /** Names that are connections though the list may not show them: those removed on this visit, and those a trip was for. */
  connections: string[];
  key: Form;
  link: Form;
};

/**
 * What a list that comes in follows: the first load, from a link (with the key it said to add) or back from a service
 * (with how that went, in the address's one word); a save; or a removal.
 */
export type Moment =
  | { addKey: { name: string; host: string } | null }
  | { back: { connected: string | null; connection: string | null } }
  | { saved: string }
  | { removed: string; connection: boolean };

// How the way back from a service went when it did not connect: the address says it in one fixed word.
const CAME_BACK: Record<string, string> = {
  expired: 'That took too long, or was started in another browser, so nothing was connected. Start again.',
  refused: 'The service did not let Handroll in, so nothing was connected. Check what you copied from the service, then try again.',
};

const formOf = (n: Need) => (n.by === 'save' ? 'key' : 'link');
const holds = (form: Form, n: Need) => form.name.trim() === n.name && bareAddress(form.host) === n.host;

/**
 * What is still needed, in the order the page takes it: the connection the visit came for; then what is to set up, a
 * key or a connection to connect again (a service you sign in to has no key to paste), the one its form holds first;
 * then the connections to reconnect; otherwise in the approval's order. With no approval waiting, only the connection a
 * notification named, while it needs reconnecting.
 */
function needs(f: Facts): Need[] {
  const grants = f.waiting ?? f.keys.filter((k) => k.name === f.cameFor).map((k) => ({ host: k.host, secret: k.name }));
  const lapsed = lapsedConnections(grants, f.keys);
  const all = [...missingKeys(grants, f.keys), ...lapsed].map((h): Need => ({ name: h.secret!, host: h.host, by: lapsed.includes(h) ? 'reconnect' : f.connections.includes(h.secret!) ? 'connect' : 'save' }));
  const rank = (n: Need) => (n.name === f.cameFor ? 0 : n.by === 'reconnect' ? 3 : holds(f[formOf(n)], n) ? 1 : 2);
  return all.sort((a, b) => rank(a) - rank(b));
}

/** The one next step. While an approval waits and this is undefined, going back to approve it is all that is left. */
export const nextStep = (f: Facts): Need | undefined => needs(f)[0];

/** What the hint says to do: the page goes on "below, then come back to approve." */
export const hint = (n: Need) => (n.by === 'reconnect' ? `Reconnect ${n.name}` : n.by === 'connect' ? `Connect ${n.name} again` : `Add the ${n.name} key`);

/** The way back from a service names a connection only when that connection is really there and working. */
function cameBack({ connected, connection }: { connected: string | null; connection: string | null }, keys: Facts['keys']): Note | null {
  if (connected && keys.some((k) => k.name === connected && k.connection?.connected)) return { text: `${connected} is connected.` };
  return connection && Object.hasOwn(CAME_BACK, connection) ? { error: true, text: CAME_BACK[connection] } : null;
}

export type Settled = {
  note: Note | null;
  /** What each form takes: the name and address filled in, and whether it opens or closes. */
  key: Partial<Form>;
  link: Partial<Form>;
  /** What takes focus, by id: the step's control, or the field to type in next in the step's form; or the note. */
  focus: 'step' | 'key-value' | 'link-authorize' | 'note' | null;
  /** Whether the note stays in view as focus moves. */
  keep: boolean;
};

/**
 * What a list that comes in does: the note it brings, what each form takes, and where focus goes. The first thing left
 * to set up is filled into its form, while that form's name and address are empty; on a link's first load, only when
 * it is the key the link named, at the address it named. That never changes the step: what is filled in is the step
 * already, or comes after the connection the visit came for. Only a save closes a form, once it has emptied it, and only
 * one filled in now or open already opens, so what someone typed, and a form they shut, stay as they left them.
 */
export function settle(f: Facts, m: Moment): Settled {
  const all = needs(f);
  const next = all[0];
  const done = !!f.waiting && !next;
  const fill = all.find((n) => n.by !== 'reconnect');
  const set: Record<'key' | 'link', Partial<Form>> = { key: {}, link: {} };
  if (fill && !f[formOf(fill)].name && !f[formOf(fill)].host && (!('addKey' in m) || (fill.name === m.addKey?.name && fill.host === m.addKey.host))) set[formOf(fill)] = { name: fill.name, host: fill.host };
  // The step's form, once it holds the step, opens with focus in the field to type in next: when it is filled in for it
  // now, or is open already. One shut by hand stays shut.
  const form = next && next.by !== 'reconnect' ? formOf(next) : null;
  const field = form && (f[form].open || 'name' in set[form]) && holds({ ...f[form], ...set[form] }, next!) ? (form === 'key' ? 'key-value' : 'link-authorize') : null;
  if (form && field) set[form].open = true;
  // A save empties the form for keys; it closes once the approval waits on no more keys.
  if ('saved' in m && f.waiting && !all.some((n) => n.by === 'save')) set.key.open = false;
  const note = 'saved' in m ? { text: `Saved the ${m.saved} key.` } : 'removed' in m ? { text: `Removed the ${m.removed} ${m.connection ? 'connection' : 'key'}.` } : 'back' in m ? cameBack(m.back, f.keys) : null;
  // With no step to go to after a save or a removal, focus goes to the note, when the button pressed lost it.
  const focus = done || next?.by === 'reconnect' ? 'step' : field ?? ('saved' in m || 'removed' in m ? 'note' : null);
  // What the way back from a service said stays in view, as does what a save or a removal did when the way back is
  // right under it, or nothing else takes focus.
  return { note, ...set, focus, keep: !!note && ('back' in m || done || focus === 'note') };
}
