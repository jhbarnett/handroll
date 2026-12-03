import { startAuthentication } from '@simplewebauthn/browser';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Gates } from '../../src/contract';
import { GATE_LABELS } from '../../src/headline';
import { call, get, type Me, type Passkey, type SavedKey } from './api';
import { useInstall } from './install';
import { addPasskey } from './signin';
import { Back, Confirm, ConnectCard, CopyBox, Failed, Heading, Link, Loading, Problem, go, useAction, useLoad } from './ui';
import { EMPTY, hint, nextStep, settle, type Facts, type Form, type Moment, type Need, type Note } from './keys-step';
import { FEEDBACK_TYPE, bareAddress, list, when } from './words';

function AskBefore() {
  const { data, error } = useLoad(get.gates);
  const [shown, setShown] = useState<Gates | null>(null);
  const act = useAction();
  const gates = shown ?? data;
  if (error) return <Failed error={error} />;
  if (!gates) return <Loading />;
  // The switch moves at once; it moves back if the change could not be saved.
  const toggle = async (key: keyof Gates, on: boolean) => {
    setShown({ ...gates, [key]: on });
    if (!(await act.run(() => call<Gates>('/s/settings/gates', 'PUT', { ...gates, [key]: on })))) setShown(gates);
  };
  return (
    <fieldset>
      <legend>Ask me before an agent does any of these</legend>
      {GATE_LABELS.map(([key, label]) => (
        <label class="check" key={key}>
          <input type="checkbox" checked={gates[key]} onChange={(e) => void toggle(key, e.currentTarget.checked)} />
          {label}
        </label>
      ))}
      <Problem>{act.error}</Problem>
    </fieldset>
  );
}

// Web Push, for approvals: this device only. The browser holds the subscription; the server keeps a copy, and a
// device finds itself there by the hash of its own endpoint, so no endpoint ever comes back from the server.
const BLOCKED = 'Notifications are blocked for Handroll in this browser. Allow them in the browser’s settings for this site, then come back.';
type PushState = 'checking' | 'unsupported' | 'blocked' | 'off' | 'on';
const hash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const bytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function Notifications() {
  const [state, setState] = useState<PushState>('checking');
  const [key, setKey] = useState('');
  const act = useAction();
  const ready = () => navigator.serviceWorker.ready;
  useEffect(() => {
    void act.run(async () => {
      if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return setState('unsupported');
      const [reg, info] = await Promise.all([ready(), get.push()]);
      setKey(info.public_key);
      const sub = await reg.pushManager.getSubscription();
      const mine = sub && (await hash(sub.endpoint));
      setState(Notification.permission === 'denied' ? 'blocked' : mine && info.devices.some((d) => d.endpoint_hash === mine) ? 'on' : 'off');
    });
  }, []);
  // The switch moves at once and moves back if it could not be done. The browser only asks for permission in answer
  // to a tap, so `requestPermission` is the first thing the tap does.
  const turnOn = () => {
    let subscribed = false;
    setState('on');
    void act
      .run(async () => {
        if ((await Notification.requestPermission()) !== 'granted') return;
        const sub = await (await ready()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
        const { endpoint, keys } = sub.toJSON();
        await call('/s/push', 'POST', { endpoint, keys });
        subscribed = true;
      })
      .then(() => setState(subscribed ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off'));
  };
  const turnOff = () => {
    setState('off');
    void act
      .run(async () => {
        const sub = await (await ready()).pushManager.getSubscription();
        if (sub) {
          await call('/s/push', 'DELETE', { endpoint: sub.endpoint });
          await sub.unsubscribe();
        }
      })
      .then((done) => done || setState('on'));
  };
  return (
    <>
      {state === 'unsupported' && <p>This browser cannot show notifications. On an iPhone, add Handroll to your Home Screen and open it from there.</p>}
      {state === 'blocked' && <p>{BLOCKED}</p>}
      {(state === 'off' || state === 'on' || state === 'checking') && (
        <label class="check">
          <input type="checkbox" checked={state === 'on'} disabled={state === 'checking' || act.busy} onChange={(e) => (e.currentTarget.checked ? turnOn() : turnOff())} />
          Tell me when an agent needs my approval
        </label>
      )}
      {!act.busy && (state === 'off' || state === 'on') && <p class="muted" role="status">{state === 'on' ? 'On for this device.' : 'Off for this device. Each of your devices has its own switch.'}</p>}
      <Problem>{act.error}</Problem>
    </>
  );
}

// Hidden when Handroll is already an app here, or the browser has not offered to install it. A computer's browser
// offers it too, so it names this device, not a phone or a home screen. Once the browser's dialog is answered, either
// way, the section goes with the Install that had focus, so focus goes on to the next section's heading.
function InstallHere() {
  const install = useInstall();
  if (!install) return null;
  const ask = () => void install().then(() => requestAnimationFrame(() => document.activeElement === document.body && document.getElementById('s-notify')?.focus()));
  return (
    <section aria-labelledby="s-install">
      <h2 id="s-install">Install on this device</h2>
      <p>Install Handroll to open it like your other apps.</p>
      <button type="button" onClick={ask}>Install</button>
    </section>
  );
}

/**
 * The connected agents, and how to connect one. The steps fold away under "Connect another agent" only once the list
 * shows one; while it loads, or when it fails, nobody knows whether any is connected, so they stay open.
 * `/settings#connect`, where other screens send someone to connect an agent, opens the steps and brings them into view
 * with focus on their heading, once the list above them is in; the address is then made plain again. Until then the
 * screen's own heading leaves focus where it was (Heading), so focus moves once, to the steps.
 */
function Agents({ me }: { me: Me }) {
  const { data, error, reload } = useLoad(get.agents);
  const act = useAction();
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(null);
  const revoke = (id: string) => act.run(async () => { await call(`/s/agents/${id}`, 'DELETE'); reload(); });
  useEffect(() => {
    if (location.hash !== '#connect' || !(data || error)) return;
    history.replaceState(history.state, '', location.pathname);
    const card = document.getElementById('connect')!;
    card.closest('details')?.setAttribute('open', '');
    // Focus moves only while it is where go() or the first load left it: someone who tabbed on while the list loaded
    // keeps their place.
    const at = document.activeElement;
    if (at && at !== document.body && at.id !== 'main') return;
    card.scrollIntoView();
    document.getElementById('connect-title')?.focus({ preventScroll: true });
  }, [data, error]);
  return (
    <>
      {error ? <Failed error={error} /> : !data ? <Loading /> : data.length === 0 ? <p>No agents are connected.</p> : (
        <ul class="cards">
          {data.map((a) => (
            <li key={a.id}>
              <div><strong>{a.name}</strong><div class="muted">Connected {when(a.created)}</div></div>
              <button class="danger" disabled={act.busy} aria-label={`Revoke ${a.name}`} onClick={() => setRevoking(a)}>Revoke</button>
            </li>
          ))}
        </ul>
      )}
      {revoking && (
        <Confirm title={`Revoke ${revoking.name}?`} yes="Revoke" onYes={() => { setRevoking(null); void revoke(revoking.id); }} onNo={() => setRevoking(null)}>
          It loses access at once. To use it again you connect it again.
        </Confirm>
      )}
      <Problem>{act.error}</Problem>
      {data?.length ? (
        <details>
          <summary>Connect another agent</summary>
          <ConnectCard me={me} />
        </details>
      ) : <ConnectCard me={me} />}
    </>
  );
}

// A cancelled passkey prompt is told in our words, not the browser's. `what` finishes "…, so …".
const cancelled = (what: string) => (e: unknown): never => {
  throw e instanceof Error && e.name === 'NotAllowedError' ? new Error(`That was cancelled, so ${what}. Try again when you are ready.`) : e;
};

function Passkeys() {
  const { data, error, reload } = useLoad(get.passkeys);
  const act = useAction();
  const [renaming, setRenaming] = useState<Passkey | null>(null);
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const [note, setNote] = useState('');
  const noteRef = useRef<HTMLParagraphElement>(null);
  if (error) return <Failed error={error} />;
  if (!data) return <Loading />;
  // Focus was in the form that has gone, so it goes to the passkey's Rename once the card is back.
  const toCard = (p: Passkey) => requestAnimationFrame(() => document.getElementById(`rename-${p.id}`)?.focus());
  const stopRenaming = (p: Passkey) => {
    setRenaming(null);
    toCard(p);
  };
  // A name left empty on adding is filled in by the server, from the date.
  const save = (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const name = (new FormData(form).get('name') as string).trim();
    setNote('');
    void act.run(async () => {
      if (renaming) {
        await call(`/s/passkeys/${renaming.id}`, 'PATCH', { name });
        setNote(`Renamed to ${name}.`);
        stopRenaming(renaming);
      } else await addPasskey(name, cancelled('no passkey was added'));
      form.reset();
      reload();
    });
  };
  // Its card goes, so focus goes to the note that says so; when nothing was removed, it is back on Remove (useAction).
  const remove = (p: Passkey) => {
    setNote('');
    void act
      .run(async () => {
        // Any of the owner's passkeys will do for the touch, the one going included.
        const { challengeId, options } = await call<{ challengeId: string; options: any }>('/s/passkeys/options', 'POST');
        const response = await startAuthentication({ optionsJSON: options }).catch(cancelled('nothing was removed'));
        await call(`/s/passkeys/${p.id}`, 'DELETE', { challengeId, response });
        // The password manager still holds the removed passkey and would go on offering it at sign-in, where it can
        // only fail. Where the browser can pass the word on, tell it that this one is gone.
        void (PublicKeyCredential as any).signalUnknownCredential?.({ rpId: options.rpId, credentialId: p.id }).catch(() => {});
        setNote(`Removed ${p.name}.`);
        // After removing the passkey this browser signed in with, this reload is refused and the sign-in screen shows.
        reload();
      })
      .then((ok) => ok && requestAnimationFrame(() => noteRef.current?.focus()));
  };
  // One form names passkeys: a new one, below the list, or the one being renamed, in place of its card.
  const form = (
    <form onSubmit={save}>
      <label for="passkey-name">{renaming ? 'Name' : 'Device name (optional)'}</label>
      <input ref={(el) => void (renaming && el?.focus())} id="passkey-name" name="name" type="text" maxLength={60} autocomplete="off" defaultValue={renaming?.name} />
      <div class="row">
        <button type="submit" class="plain" disabled={act.busy}>{renaming ? 'Save' : 'Add a passkey'}</button>
        {renaming && <button type="button" class="plain" onClick={() => stopRenaming(renaming)}>Cancel</button>}
      </div>
    </form>
  );
  return (
    <>
      <ul class="cards">
        {data.map((p) => (
          <li key={p.id}>
            {renaming?.id === p.id ? (
              <div>{form}</div>
            ) : (
              <>
                <div>
                  <strong>{p.name}</strong>
                  <div class="muted">Added {when(p.created)}{p.last_used ? ` · last used ${when(p.last_used)}` : ''}</div>
                  {p.current && <div class="muted">You signed in here with it.</div>}
                </div>
                <div class="row">
                  <button id={`rename-${p.id}`} class="plain" disabled={act.busy} aria-label={`Rename ${p.name}`} onClick={() => setRenaming(p)}>Rename</button>
                  {data.length > 1 && <button class="danger" disabled={act.busy} aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)}>Remove</button>}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {data.length === 1 && <p class="muted">Add another passkey before removing this one.</p>}
      <p class="muted" role="status" tabIndex={-1} ref={noteRef}>{note}</p>
      <Problem>{act.error}</Problem>
      {removing && (
        <Confirm title={`Remove ${removing.name}?`} yes="Remove with your passkey" onYes={() => { setRemoving(null); remove(removing); }} onNo={() => setRemoving(null)}>
          It can no longer sign in or open your apps, and anywhere it signed in is signed out.
        </Confirm>
      )}
      {!renaming && form}
      {!renaming && <p class="muted">To add one, you are first asked for a passkey you already have.</p>}
    </>
  );
}

/** The passkey touch that saving a key, and connecting a service, each take. `what` finishes "…, so …". */
async function touch(what: string) {
  const { challengeId, options } = await call<{ challengeId: string; options: any }>('/s/secrets/options', 'POST');
  try {
    return { challengeId, response: await startAuthentication({ optionsJSON: options }) };
  } catch {
    throw new Error(`That was cancelled, so ${what}. Try again when you are ready.`);
  }
}

const noun = (k: SavedKey) => (k.connection ? 'connection' : 'key');

// A waiting approval that needs a key or a connection links here with `returnTo`, its own address. The trip out to a
// service and back is a new page load, so the visit rides along in this tab's session storage: the way back, the
// connection the trip is for, and the names that approval may need that are connections though the list may not show them.
const TRIP_KEY = 'handroll:trip';
type Trip = { returnTo: string; name: string; connections: string[] };
const SAFE_RETURN_TO = /^\/approvals\/[a-zA-Z0-9_-]+$/;
const safeReturnTo = (value: unknown) => (typeof value === 'string' && SAFE_RETURN_TO.test(value) ? value : null);

/**
 * Puts `trip` in place of the one saved for this tab, or clears it, and answers what was there. Every trip out to a
 * service sets it or clears it, so one left unfinished is never offered later; coming back reads it once.
 */
function swapTrip(trip: Trip | null): Partial<Trip> {
  try {
    const saved = sessionStorage.getItem(TRIP_KEY);
    if (trip) sessionStorage.setItem(TRIP_KEY, JSON.stringify(trip));
    else sessionStorage.removeItem(TRIP_KEY);
    return (saved && JSON.parse(saved)) || {};
  } catch {
    return {};
  }
}

/** What the address asked for, read once; the page then makes it plain again. None of it is believed until checked. */
function arrival() {
  const params = new URLSearchParams(location.search);
  const connected = params.get('connected');
  const connection = params.get('connection');
  const back = connected !== null || connection !== null;
  const trip = back ? swapTrip(null) : {};
  const addKey = params.get('addKey')?.trim();
  const moment = back ? { back: { connected, connection } } : { addKey: addKey ? { name: addKey, host: params.get('host')?.trim() ?? '' } : null };
  return {
    moment,
    returnTo: safeReturnTo(params.get('returnTo')) ?? safeReturnTo(trip.returnTo),
    cameFor: params.get('reconnect')?.trim() || trip.name || '',
    connections: Array.isArray(trip.connections) ? trip.connections : [],
  };
}

/**
 * Keys for other services: what an app's script uses to reach a service for you. A key is typed in here and never
 * shown again, to anyone; saving one takes the passkey, so being signed in is not enough to plant or swap one.
 * A connection is the same thing for a service you sign in to: Handroll keeps that sign-in fresh.
 *
 * Arriving from an approval, the way back is offered only while it waits. What is left to do for it, and so the hint,
 * the one vermilion control, what the forms are filled in with and where focus goes, all come from keys-step.ts.
 */
function Keys() {
  const [initial] = useState(arrival);
  // What the next list to come in follows. It comes in with that list, so what a save or a removal says shows with the
  // list that shows it.
  const moment = useRef<Moment>(initial.moment);
  // The keys, and the approval the visit came from, with its app's name, while it still waits on a change to that
  // app's script. Each reload asks again, so an approval decided meanwhile is no longer offered; one that cannot be
  // read is not offered at all.
  const page = useLoad(async () => {
    const after = moment.current;
    const [list, waiting] = await Promise.all([
      get.services(),
      initial.returnTo
        ? get.approval(initial.returnTo.slice('/approvals/'.length)).then(async (a) => (a.status === 'pending' && a.payload.type === 'change_script_grants' && a.app_id ? { hosts: a.payload.grants.hosts ?? [], appName: (await get.app(a.app_id)).name } : null)).catch(() => null)
        : null,
    ]);
    return { ...list, waiting, moment: after };
  });
  const act = useAction();
  // Where the last action started: a form, or the list for a Reconnect or a Remove. What went wrong is said there, next
  // to the button pressed, as the forms are long: a message above them would be out of sight.
  const [at, setAt] = useState<'list' | 'save' | 'connect'>('list');
  const run = (here: typeof at, fn: () => Promise<unknown>) => (setAt(here), act.run(fn));
  const problem = (here: typeof at) => at === here && <Problem>{act.error}</Problem>;
  const [removing, setRemoving] = useState<SavedKey | null>(null);
  const [keyForm, setKeyForm] = useState(EMPTY);
  const [linkForm, setLinkForm] = useState(EMPTY);
  const [connections, setConnections] = useState(initial.connections);
  const [note, setNote] = useState<Note | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  const loaded = page.data;
  const waiting = loaded?.waiting;
  const data = loaded?.keys ?? [];
  const facts: Facts = { waiting: waiting?.hosts ?? null, keys: data, cameFor: initial.cameFor, connections, key: keyForm, link: linkForm };
  const next = nextStep(facts);
  const done = !!waiting && !next;

  useEffect(() => {
    if (location.search || location.pathname !== '/settings/services') go('/settings/services', true, false);
  }, []);

  // Each time the list comes in, first and after each save or removal (the only reloads), settle() says what that does:
  // the note (set after the first paint, so the live region below announces it), what the forms take, and where focus
  // goes. A note kept in view (a refusal is the alert right after the live region) stays there as focus moves: the step
  // comes into view too when it can, clear of the tab bar, and when it cannot, the page stays at the top, heading and all.
  useEffect(() => {
    if (!loaded) return;
    const s = settle(facts, loaded.moment);
    setNote(s.note);
    setKeyForm((f) => ({ ...f, ...s.key }));
    setLinkForm((f) => ({ ...f, ...s.link }));
    const raf = requestAnimationFrame(() => {
      const status = noticeRef.current!;
      // The note takes focus only when the button pressed lost it: a Remove goes with its card, and a Save is disabled
      // while the passkey is asked for.
      const to = s.focus === 'note' ? (document.activeElement === document.body ? status : null) : s.focus && document.getElementById(s.focus);
      const kept = s.keep && (s.note?.error ? status.nextElementSibling : status);
      to?.focus({ preventScroll: !!kept });
      if (kept) {
        to?.scrollIntoView({ block: 'nearest' });
        kept.scrollIntoView({ block: 'nearest' });
        if (to && to.getBoundingClientRect().bottom > (document.querySelector('nav')?.getBoundingClientRect().top ?? innerHeight)) scrollTo(0, 0);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [loaded]);

  if (page.error) return <Failed error={page.error} />;
  if (!loaded) return <Loading />;
  const reload = page.reload;
  const replaces = data.some((k) => k.name === keyForm.name.trim());
  const banner = note && !note.error ? note : null;
  // The one vermilion action is the step. With none, and no approval waiting, each form's own submit is.
  const vermilion = (by: Need['by'], name?: string) => (next ? next.by === by && (!name || next.name === name) : !waiting && !name);
  // The name and address in each form, and whether it is open, are kept here, so the page can fill a form in for the
  // step; the rest of each form is the browser's, read when it is sent.
  const typed = (form: Form, set: typeof setKeyForm, field: 'name' | 'host') => ({
    value: form[field],
    onInput: (e: Event) => {
      const value = (e.currentTarget as HTMLInputElement).value;
      set((f) => ({ ...f, [field]: value }));
    },
  });
  const fold = (form: Form, set: typeof setKeyForm) => ({
    open: form.open,
    onToggle: (e: Event) => {
      const open = (e.currentTarget as HTMLDetailsElement).open;
      set((f) => ({ ...f, open }));
    },
  });
  // Each form's fields are named as the request names them, so the body is the form itself, trimmed, its address bare.
  const fields = (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    setNote(null);
    const body: Record<string, string> = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, (v as string).trim()]));
    body.host = bareAddress(body.host);
    return { form, body };
  };
  const save = (e: Event) => {
    const { form, body } = fields(e);
    void run('save', async () => {
      const saved = await call<SavedKey>('/s/secrets', 'POST', { ...body, header: body.header.toLowerCase() || undefined, scheme: body.scheme || null, ...(await touch('the key was not saved')) });
      form.reset();
      setKeyForm((f) => ({ ...f, name: '', host: '' }));
      moment.current = { saved: saved.name };
      reload();
    });
  };
  // The answer is the service's own sign-in page; it sends you back here when you are done. `name` is the connection
  // the trip is for: the one to reconnect, or the one a new connection sets up.
  const leave = (here: typeof at, path: string, body: object, name: string) =>
    run(here, async () => {
      const { redirect } = await call<{ redirect: string }>(path, 'POST', { ...body, ...(await touch('nothing was connected')) });
      swapTrip(waiting ? { returnTo: initial.returnTo!, name, connections: [...connections, name] } : null);
      location.assign(redirect);
    });
  const connect = (e: Event) => {
    const { body } = fields(e);
    void leave('connect', '/s/connections', { ...body, client_secret: body.client_secret || undefined }, body.name);
  };
  const remove = (key: SavedKey) =>
    run('list', async () => {
      await call(`/s/secrets/${encodeURIComponent(key.name)}`, 'DELETE');
      // Nothing in the list will say it was a connection.
      if (key.connection) setConnections((c) => [...c, key.name]);
      moment.current = { removed: key.name, connection: !!key.connection };
      reload();
    });
  return (
    <>
      {/* One live region, always on the page, so each new note is announced; the way back is outside it. */}
      <p class={banner ? 'notice' : 'muted'} role="status" tabIndex={-1} ref={noticeRef}>{banner?.text}</p>
      <Problem>{note?.error && note.text}</Problem>
      {waiting && (
        <div class={done ? undefined : 'notice'}>
          {next && <p>{hint(next)} below, then come back to approve.</p>}
          <p><Link to={initial.returnTo!} id={done ? 'step' : undefined} class={done ? 'button action' : undefined}>{`Return to approve ${waiting.appName}`}</Link></p>
        </div>
      )}
      <p>Some apps fetch things for you from another service, like the weather or your fitness data. A key is what lets them in. Handroll sends each key only to the address you save it for, and nobody can read it back: not you, not your apps, not your agents.</p>
      {data.length === 0 ? <p class="muted">You have not saved any keys.</p> : (
        <ul class="cards">
          {data.map((k) => (
            <li key={k.name}>
              <div>
                <strong>{k.name}</strong>
                <div class="muted">{k.host} · {k.last_used ? `last used ${when(k.last_used)}` : 'not used yet'}</div>
                {k.connection && (k.connection.connected ? <div class="muted">Connected · kept fresh {when(k.connection.refreshed)}</div> : <div><strong>Needs reconnecting.</strong> The service stopped accepting it.</div>)}
                <div class="muted">{k.used_by.length ? `Used by ${list(k.used_by)}` : 'No app uses it'}</div>
              </div>
              {k.connection && (
                <button
                  id={vermilion('reconnect', k.name) ? 'step' : undefined}
                  class={vermilion('reconnect', k.name) ? 'action' : 'plain'}
                  disabled={act.busy}
                  aria-label={`Reconnect ${k.name}`}
                  onClick={() => void leave('list', `/s/connections/${encodeURIComponent(k.name)}/reconnect`, {}, k.name)}
                >
                  Reconnect
                </button>
              )}
              <button class="danger" disabled={act.busy} aria-label={`Remove the ${k.name} ${noun(k)}`} onClick={() => setRemoving(k)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {problem('list')}
      <details {...fold(keyForm, setKeyForm)}>
        <summary>Add a key</summary>
        <form onSubmit={save}>
          <label for="key-name">What to call it</label>
          <input id="key-name" name="name" type="text" required maxLength={40} autocomplete="off" placeholder="Garmin" {...typed(keyForm, setKeyForm, 'name')} />
          {replaces && <p class="muted">You already have a key called {keyForm.name.trim()}. Saving replaces it.</p>}
          <label for="key-host">The service’s address</label>
          <input id="key-host" name="host" type="text" required autocomplete="off" autocapitalize="none" spellcheck={false} placeholder="api.example.com" {...typed(keyForm, setKeyForm, 'host')} />
          <label for="key-value">The key</label>
          <input id="key-value" name="value" type="password" required autocomplete="off" />
          <details>
            <summary>Advanced</summary>
            <p class="muted">How the key is sent. Leave these alone unless the service says otherwise.</p>
            <label for="key-header">Header name</label>
            <input id="key-header" name="header" type="text" autocomplete="off" autocapitalize="none" spellcheck={false} defaultValue="authorization" />
            <label for="key-scheme">Word before the key (empty for none)</label>
            <input id="key-scheme" name="scheme" type="text" autocomplete="off" spellcheck={false} defaultValue="Bearer" />
          </details>
          {problem('save')}
          <button type="submit" class={vermilion('save') ? 'action' : 'plain'} disabled={act.busy}>Save with your passkey</button>
        </form>
      </details>
      <details {...fold(linkForm, setLinkForm)}>
        <summary>Connect a service</summary>
        <p>Some services have no key to copy: you sign in to them and say yes, and Handroll keeps that sign-in fresh for your apps. It takes a few details from the service’s developer page, where you set Handroll up as an app of your own. Your agent can tell you where that page is and what to copy.</p>
        <p>When the service asks where to send you back (it may say “redirect” or “callback” address), give it this:</p>
        <CopyBox value={loaded.redirect_url} label="Callback address" buttonLabel="Copy address" />
        <form onSubmit={connect}>
          <label for="link-name">What to call this connection</label>
          <input id="link-name" name="name" type="text" required maxLength={40} autocomplete="off" placeholder="Strava" {...typed(linkForm, setLinkForm, 'name')} />
          <label for="link-host">Where your apps will reach it</label>
          <input id="link-host" name="host" type="text" required autocomplete="off" autocapitalize="none" spellcheck={false} placeholder="api.example.com" {...typed(linkForm, setLinkForm, 'host')} />
          <fieldset>
            <legend>Copy these from the service’s developer page</legend>
            <label for="link-authorize">Authorization URL</label>
            <input id="link-authorize" name="authorization_url" type="text" inputmode="url" required autocomplete="off" autocapitalize="none" spellcheck={false} placeholder="https://example.com/oauth/authorize" />
            <label for="link-token">Token URL</label>
            <input id="link-token" name="token_url" type="text" inputmode="url" required autocomplete="off" autocapitalize="none" spellcheck={false} placeholder="https://example.com/oauth/token" />
            <label for="link-id">Client ID</label>
            <input id="link-id" name="client_id" type="text" required autocomplete="off" autocapitalize="none" spellcheck={false} />
            <label for="link-secret">Client secret (leave empty if the service gave none)</label>
            <input id="link-secret" name="client_secret" type="password" autocomplete="off" />
            <label for="link-scopes">Scopes: what to ask the service for, separated by spaces</label>
            <input id="link-scopes" name="scopes" type="text" autocomplete="off" autocapitalize="none" spellcheck={false} />
          </fieldset>
          <details>
            <summary>Advanced</summary>
            <p class="muted">How the client secret is sent. Leave this alone unless the service says otherwise.</p>
            <label for="link-auth">Send the client secret</label>
            <select id="link-auth" name="client_auth">
              <option value="client_secret_post">In the form (client_secret_post)</option>
              <option value="client_secret_basic">In a header (client_secret_basic)</option>
            </select>
          </details>
          <p class="muted">Next you go to the service to sign in, and it sends you back here.</p>
          {problem('connect')}
          <button type="submit" class={vermilion('connect') ? 'action' : 'plain'} disabled={act.busy}>Connect with your passkey</button>
        </form>
      </details>
      {removing && (
        <Confirm title={`Remove the ${removing.name} ${noun(removing)}?`} yes="Remove" onYes={() => { setRemoving(null); void remove(removing); }} onNo={() => setRemoving(null)}>
          {removing.used_by.length
            ? `${list(removing.used_by)} ${removing.used_by.length === 1 ? 'uses' : 'use'} it. Without it, what ${removing.used_by.length === 1 ? 'it asks' : 'they ask'} of ${removing.host} will be refused until you ${removing.connection ? 'connect a service' : 'save a key'} with this name again.`
            : `No app uses it. Handroll forgets it for good.`}
        </Confirm>
      )}
    </>
  );
}

function FeedbackList() {
  const { data, error, reload } = useLoad(get.feedback);
  const act = useAction();
  if (error) return <Failed error={error} />;
  if (!data) return <Loading />;
  if (!data.length) return <p>Your agents have not left any notes yet.</p>;
  const triage = (id: string) => act.run(async () => { await call(`/s/feedback/${id}/triage`, 'POST'); reload(); });
  return (
    <>
      <ul class="cards">
        {data.map((f) => (
          <li key={f.id} class={f.status === 'triaged' ? 'done' : ''}>
            <div>
              <strong>{FEEDBACK_TYPE[f.type] ?? f.type}</strong>
              <p>{f.message}</p>
              <div class="muted">{f.agent_name}{f.app_name ? ` · ${f.app_name}` : ''} · {when(f.created)}</div>
            </div>
            {f.status === 'new' ? <button class="plain" disabled={act.busy} onClick={() => triage(f.id)}>Mark as triaged</button> : <span class="tag">Triaged</span>}
          </li>
        ))}
      </ul>
      <Problem>{act.error}</Problem>
    </>
  );
}

const Row = ({ to, label, hint, badge }: { to: string; label: string; hint?: string; badge?: string }) => (
  <li>
    <Link to={to}>
      <span>
        {label}
        {hint && <span class="muted">{hint}</span>}
        {badge && <span class="row-badge">{badge}</span>}
      </span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
    </Link>
  </li>
);

/** Ends every session but this one, for a browser that is lost or was left signed in. */
function SignOutEverywhere() {
  const act = useAction();
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const end = () => {
    setNote('');
    void act.run(async () => {
      await call('/s/sessions/end-all', 'POST');
      setNote('Signed out everywhere else.');
    });
  };
  return (
    <>
      <button type="button" class="plain wide" disabled={act.busy} onClick={() => setAsking(true)}>Sign out everywhere</button>
      <p class="muted" role="status">{note}</p>
      <Problem>{act.error}</Problem>
      {asking && (
        <Confirm title="Sign out everywhere?" yes="Sign out everywhere" onYes={() => { setAsking(false); end(); }} onNo={() => setAsking(false)}>
          Every other browser signed in to your Handroll is signed out. This one stays signed in.
        </Confirm>
      )}
    </>
  );
}

export function Settings({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const act = useAction();
  const keys = useLoad(get.keys);
  const brokenCount = (keys.data ?? []).filter((k) => k.connection?.connected === false).length;
  return (
    <>
      <Heading title="Settings" />
      <section aria-labelledby="s-agents">
        <h2 id="s-agents">Who builds your apps</h2>
        <Agents me={me} />
      </section>
      <InstallHere />
      <section aria-labelledby="s-notify">
        <h2 id="s-notify" tabIndex={-1}>Notifications</h2>
        <Notifications />
      </section>
      <section aria-labelledby="s-keys">
        <h2 id="s-keys">Passkeys</h2>
        <Passkeys />
      </section>
      <section aria-labelledby="s-yours">
        <h2 id="s-yours">Your stuff</h2>
        <ul class="rows">
          <Row to="/settings/services" label="Keys & connected services" hint="Keys and sign-ins your apps use for other services" badge={brokenCount ? `${brokenCount} ${brokenCount === 1 ? 'needs' : 'need'} reconnecting` : undefined} />
          <Row to="/settings/history" label="Everything that changed" hint="Activity log and undo" />
          <Row to="/settings/builders" label="For builders" hint="Approval rules, connection address and notes from your agents" />
          {me.admin && <Row to="/admin" label="Admin" hint="Invites and people" />}
        </ul>
      </section>
      <section aria-label="Signing out">
        <SignOutEverywhere />
        <Problem>{act.error}</Problem>
        <button class="danger wide" disabled={act.busy} onClick={() => act.run(async () => { await call('/auth/logout', 'POST'); await self.caches?.delete('apps'); onSignOut(); })}>Sign out</button>
      </section>
    </>
  );
}

export function Services() {
  return (
    <>
      <Back to="/settings" name="Settings" />
      <Heading title="Keys & connected services" />
      <section aria-label="Keys for other services">
        <Keys />
      </section>
    </>
  );
}

export function Builders({ me }: { me: Me }) {
  return (
    <>
      <Back to="/settings" name="Settings" />
      <Heading title="For builders" />
      <section aria-labelledby="s-address">
        <h2 id="s-address">Connection address</h2>
        <p>Agents connect to Handroll over MCP at this address.</p>
        <CopyBox value={me.mcp_url} label="MCP connection address" buttonLabel="Copy address" />
      </section>
      <section aria-labelledby="s-ask">
        <h2 id="s-ask">Approval rules</h2>
        <AskBefore />
      </section>
      <section aria-labelledby="s-notes">
        <h2 id="s-notes">Notes from your agents</h2>
        <FeedbackList />
      </section>
    </>
  );
}
