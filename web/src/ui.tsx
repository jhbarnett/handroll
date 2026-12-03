import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { claudeConnectUrl } from '../../src/agents';
import { ApiError, get, type Agent, type Me } from './api';

// ---- routing: the path is the state --------------------------------------

/** Set when go() opens a screen, until that screen's heading is shown and takes focus (see Heading). */
let focusHeading = false;

/**
 * The address, and a render each time it changes, also to the same screen, so the screen's heading can take focus and
 * name the tab again (see Heading). Until it does, such as while the screen loads, the tab says only Handroll.
 */
export function usePath() {
  const [, render] = useState(0);
  useEffect(() => {
    const sync = (e: Event) => {
      // Back and forward, the browser's own (go() sends its own event), leave focus and scrolling to the browser.
      if (e.isTrusted) focusHeading = false;
      document.title = 'Handroll';
      render((n) => n + 1);
    };
    addEventListener('popstate', sync);
    return () => removeEventListener('popstate', sync);
  }, []);
  return location.pathname + location.search;
}

/**
 * Open another screen: it starts at the top, with focus on its heading, so a keyboard or screen reader starts there
 * too. Until the heading is shown, the main region holds focus. A control that only changes what the same screen
 * shows, such as a filter, passes `moveFocus` false, so the page stays where it was and focus stays on the control.
 * The new history entry notes the screen it was opened from (see openedFrom); a replace keeps what the entry already
 * noted, so changing a filter does not change it.
 */
export function go(to: string, replace = false, moveFocus = true) {
  if (replace) history.replaceState(history.state, '', to);
  else history.pushState({ from: location.pathname }, '', to);
  if (moveFocus) {
    scrollTo(0, 0);
    focusHeading = true;
    document.getElementById('main')?.focus({ preventScroll: true });
  }
  dispatchEvent(new PopStateEvent('popstate'));
}

/**
 * A screen's one h1. It names the browser's tab too, "<title> · Handroll", so `title` is what the heading says; a
 * heading with markup in it, or one the tab says more or less than (Deleted items, which the tab names the app for),
 * passes its own content as children. When go() opened the screen, the heading takes focus as it is shown, unless
 * focus has moved since, such as by a Tab while the screen loaded. An address with a fragment, such as
 * `/settings#connect`, names a place further down: the screen puts focus there itself, so the heading leaves it to the
 * main region until then, and focus moves once.
 */
export function Heading({ title, children, class: cls }: { title: string; children?: ComponentChildren; class?: string }) {
  const h = useRef<HTMLHeadingElement>(null);
  // After every render: each change of address renders the screen again (usePath), and words can change in place,
  // such as an app's name once it loads or a filter's.
  useLayoutEffect(() => {
    document.title = `${title} · Handroll`;
    if (!focusHeading) return;
    focusHeading = false;
    const at = document.activeElement;
    if (!location.hash && (!at || at === document.body || at.id === 'main')) h.current?.focus({ preventScroll: true });
  });
  return <h1 ref={h} tabIndex={-1} class={cls}>{children ?? title}</h1>;
}

/**
 * The path of the screen this one was opened from, as go() noted it. It stays with the history entry through back,
 * forward and a reload. '' when the screen was opened by its address.
 */
export const openedFrom = (): string => (history.state as { from?: string } | null)?.from ?? '';

export function Link({ to, children, ...rest }: { to: string; children: ComponentChildren; id?: string; class?: string; 'aria-current'?: 'page' | undefined; 'aria-label'?: string }) {
  return (
    <a
      href={to}
      {...rest}
      onClick={(e) => {
        if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

// ---- loading --------------------------------------------------------------

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, set] = useState<{ data?: T; error?: ApiError }>({});
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then(
      (data) => live && set({ data }),
      (error) => live && set({ error }),
    );
    return () => void (live = false);
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

/**
 * The connected agents, for a page that shows the Connect card in place until one is: undefined until the first
 * answer, null when that failed. A later check that fails keeps the list it had, so a moment offline while coming back
 * to the tab never swaps the screen for an error. Connecting happens in the agent's own app, so while no agent is known
 * to be connected, the page checks now and each time the person comes back to this tab, and switches to the ask box
 * without a reload; once one is found, nothing here runs again. Signed out there is nothing to check: the list is empty.
 *
 * `joined` says which agent arrived while the page showed none, for a status line that is always on the page. The
 * Connect card goes with that check, so focus that was in it moves to the ask box that takes its place.
 */
export function useAgents(signedIn: boolean) {
  const [agents, setAgents] = useState<Agent[] | null>();
  const [joined, setJoined] = useState('');
  // Whether the last list that came in was empty.
  const empty = useRef(false);
  // Answers whether the list came in.
  const check = () =>
    get.agents().then(
      (list) => {
        if (empty.current && list.length) {
          setJoined(`${list[0].name} is connected.`);
          if (document.getElementById('connect')?.contains(document.activeElement)) requestAnimationFrame(() => document.querySelector<HTMLElement>('.ask textarea')?.focus());
        }
        empty.current = !list.length;
        setAgents(list);
        return true;
      },
      () => (setAgents((had) => had ?? null), false),
    );
  const none = signedIn && !agents?.length;
  useEffect(() => {
    if (!none) return;
    // A return to the tab, or to the window, fires one or both: while a check is on its way, it answers both.
    let asking: Promise<boolean> | null = null;
    const back = () => document.hidden || asking || (asking = check().finally(() => (asking = null)));
    back();
    // visibilitychange bubbles from the document up to the window, so the window hears both.
    const events = ['visibilitychange', 'focus'];
    events.map((e) => addEventListener(e, back));
    return () => events.map((e) => removeEventListener(e, back));
  }, [none]);
  return { agents: signedIn ? agents : [], check, joined };
}

/**
 * The list of agents did not load, so whether one is connected is unknown: say so quietly and offer to look again.
 * The note is a status line, so "Checking…" and a second failure are both announced. Once a check works, the note
 * gives way, and focus goes to the ask box that takes its place, or to the page when the Connect card does.
 */
export function AgentsUnknown({ check }: { check: () => Promise<boolean> }) {
  const [checking, setChecking] = useState(false);
  const again = () => {
    setChecking(true);
    void check().then((ok) => (ok ? requestAnimationFrame(() => (document.querySelector<HTMLElement>('.ask textarea') ?? document.getElementById('main'))?.focus()) : setChecking(false)));
  };
  return (
    <p class="muted" role="status">
      Could not check which agents are connected. <button class="link" onClick={again}>{checking ? 'Checking…' : 'Try again'}</button>
    </p>
  );
}

// The button that opened the dialog asking to confirm (Confirm), which stands for the dialog's own once it has gone.
let opener: Element | null = null;

/** An action button's state: running, and the message if it failed. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    // A button is disabled while busy, which drops its focus to the page. When the action fails, focus goes back to it
    // once it is enabled again, so it can be pressed again. A press in a dialog stands for the button that opened it, as
    // the dialog goes; a button that has gone with its card is left alone.
    const at = document.activeElement;
    const from = at?.closest('dialog') ? opener : at;
    setBusy(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      requestAnimationFrame(() => from instanceof HTMLElement && from.isConnected && document.activeElement === document.body && from.focus());
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export const Problem = ({ children }: { children?: ComponentChildren }) => (children ? <p class="problem" role="alert">{children}</p> : null);
export const Loading = () => <p class="muted" role="status">Loading…</p>;

export function Failed({ error }: { error: ApiError }) {
  return <Problem>{error.status === 404 ? 'We could not find that.' : error.message}</Problem>;
}

/** The screen for an address that leads nowhere, or to an app or approval that is not there: a heading, and the way back. */
export const NotFound = ({ to = '/', name = 'Apps' }: { to?: string; name?: string }) => (
  <>
    <Back to={to} name={name} />
    <Heading title="Not found" />
    <p>We could not find that.</p>
  </>
);

/** A screen that could not load what it is about: the not-found screen when that is not there, else what went wrong. */
export const Unavailable = ({ error }: { error: ApiError }) =>
  error.status === 404 ? <NotFound /> : <><Back to="/" name="Apps" /><Failed error={error} /></>;

// ---- pieces -----------------------------------------------------------------

/** The way back up, named for where it goes: "Back to Apps", "Back to Recipes". */
export function Back({ to, name }: { to: string; name: string }) {
  return (
    <p class="back-row">
      <Link to={to} class="back"><span aria-hidden="true">←</span> Back to {name}</Link>
    </p>
  );
}

/** Copies text, or fails as a promise where the browser offers no clipboard (a page not served over https). */
export const copyText = async (text: string) => navigator.clipboard.writeText(text);

/**
 * A web address with places to wrap after each slash (never inside "//") and before each dot, so a long one breaks
 * between its parts, not inside a word. A part too long for the line on its own still wraps where it must (style.css).
 */
const wrappable = (address: string) =>
  address.replace(/\/+|\./g, (m) => (m === '.' ? '\n.' : `${m}\n`)).split('\n').flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]));

/** An address to give elsewhere, with Copy. */
export function CopyBox({ value, label, buttonLabel = 'Copy' }: { value: string; label: string; buttonLabel?: string }) {
  const [note, setNote] = useState('');
  const copy = () =>
    copyText(value).then(
      () => setNote('Copied.'),
      () => setNote('Could not copy. Select the text and copy it.'),
    );
  return (
    <>
      <div class="copyline" role="group" aria-label={label}>
        <code>{wrappable(value)}</code>
        <button type="button" class="plain" onClick={copy}>{buttonLabel}</button>
      </div>
      <p class="muted" role={note ? 'status' : undefined} aria-live="polite">{note}</p>
    </>
  );
}

export function Confirm({ title, yes, onYes, onNo, children }: { title: string; yes: string; onYes: () => void; onNo: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // Closed as it goes, so focus goes back to the button that opened it. A layout effect's cleanup runs while the
  // dialog is still on the page; an effect's would run after it had gone, too late to hand focus back.
  useLayoutEffect(() => {
    const d = ref.current;
    opener = document.activeElement;
    d?.showModal();
    cancel.current?.focus();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} onClose={onNo} aria-labelledby="confirm-title">
      <h2 id="confirm-title">{title}</h2>
      <p>{children}</p>
      <div class="row">
        <button type="button" class="danger" onClick={onYes}>{yes}</button>
        <button type="button" class="plain" ref={cancel} autoFocus onClick={onNo}>Cancel</button>
      </div>
    </dialog>
  );
}

/**
 * How to connect an agent: the address to copy, then where to add it. Claude, ChatGPT and Gemini only connect to a
 * server added in their settings, so the steps say where; the starter message is for after that, and optional.
 * Both come from /s/me, so the starter message's text is not part of the super app's JavaScript.
 */
export function ConnectCard({ me, primary = false }: { me: Me; primary?: boolean }) {
  const prompt = me.starter;
  const [note, setNote] = useState('');
  const copy = () => copyText(prompt).then(() => setNote('Copied. Paste it to your agent.'), () => setNote('Could not copy. Select the text and copy it.'));
  return (
    <section class="card" id="connect" aria-labelledby="connect-title">
      <h2 id="connect-title" tabIndex={-1}>Connect an agent</h2>
      <p>Link your AI agent once so it can build and update apps for you.</p>
      {/* Claude takes a link that fills in its own "add a connector" box; no other agent does, so those get the address to paste. */}
      <p><a class={primary ? 'button action' : 'button plain'} href={claudeConnectUrl(me.mcp_url)} target="_blank" rel="noopener">Add Handroll to Claude</a></p>
      <p>Claude opens with Handroll’s address filled in. Add it there and approve with your passkey. Then, in a chat, turn Handroll on from the <strong>+</strong> menu.</p>
      <details>
        <summary>Using ChatGPT, Gemini, or another agent?</summary>
        <p class="muted">Copy your Handroll address, then paste it where your agent adds a connection.</p>
        <CopyBox value={me.mcp_url} label="Handroll connection address" buttonLabel="Copy address" />
        <ul class="plainlist">
          <li><strong>ChatGPT:</strong> <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener">chatgpt.com/plugins</a> → + → Add custom MCP server. Name it Handroll and paste the address. For authentication, pick the one choice that does not say “no authentication”, accept the warning, then Create as a plugin. Install it, approve with your passkey, then type @ in a chat and pick Handroll.</li>
          <li><strong>Gemini</strong> (personal accounts): <a href="https://gemini.google.com" target="_blank" rel="noopener">gemini.google.com</a> → Settings → Connected Apps → Add a custom app. Paste the address, choose Next, approve with your passkey, then type @ in a chat and pick Handroll.</li>
          <li><strong>Claude, by hand:</strong> Customize → Connectors → + Add → Add custom connector. Name it Handroll, paste the address, choose Continue, then Add, and approve with your passkey.</li>
          <li><strong>Another agent:</strong> add the address where it connects to apps or tools (connectors or MCP servers) and approve with your passkey.</li>
        </ul>
      </details>
      <details>
        <summary>Starter message (optional)</summary>
        <p class="muted">Once Handroll is connected, paste this into a new chat to get started.</p>
        <textarea readOnly rows={5} value={prompt} aria-label="Message to paste to your agent" />
        <div class="row">
          <button type="button" class="plain" onClick={copy}>Copy</button>
        </div>
        <p class="muted" role={note ? 'status' : undefined} aria-live="polite">{note}</p>
      </details>
    </section>
  );
}

/** An icon from its address `src` (an app's `icon_url`, or the one an approval proposes) on the app's accent. */
export function AppIcon({ accent, size = 48, src }: { accent: string; size?: number; src: string }) {
  return (
    <span class="icon" style={{ background: accent, width: `${size}px`, height: `${size}px` }}>
      <img src={src} alt="" width={size * 0.6} height={size * 0.6} />
    </span>
  );
}
