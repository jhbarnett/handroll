import { useEffect, useState } from 'preact/hooks';
import type { ApprovalView } from '../../src/contract';
import { SIGNED_OUT, get, type Me } from './api';
import { Join, PickUsername, Recover } from './account';
import { Activity } from './activity';
import { AppPage, Apps, Trash } from './apps';
import { Approval } from './approval';
import { Explore, IdeaPage } from './explore';
import { Mark } from './mark';
import { Builders, Services, Settings } from './settings';
import { SignIn } from './signin';
import { Back, go, Heading, Link, Loading, NotFound, openedFrom, Problem, useLoad, usePath } from './ui';

type Session = { state: 'loading' } | { state: 'out'; firstRun: boolean } | { state: 'in'; me: Me };

// Three tabs. Activity lives in each app's page and in Settings, the technical parts behind "For builders".
const TABS = [
  { to: '/', label: 'Apps', icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
  { to: '/explore', label: 'Explore', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z' },
  { to: '/settings', label: 'Settings', icon: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4' },
];

// The Android app opens `/signin?source=twa`. That is remembered for this visit, for the parts of the page that
// differ inside it, and taken out of the address.
const start = new URL(location.href);
if (start.searchParams.get('source') === 'twa') {
  try {
    sessionStorage.setItem('handroll:twa', '1');
  } catch {}
  start.searchParams.delete('source');
  history.replaceState(null, '', start.pathname + start.search + start.hash);
}

// The admin's screen is for one person, so everyone else never downloads it.
function AdminScreen() {
  const { data, error } = useLoad(() => import('./admin'));
  if (data) return <data.Admin />;
  return (
    <>
      <Back to="/settings" name="Settings" />
      <Heading title="Admin" />
      {error ? <Problem>Could not load this screen. Check your connection and try again.</Problem> : <Loading />}
    </>
  );
}

export function App() {
  const [session, setSession] = useState<Session>({ state: 'loading' });
  const path = usePath();
  const [pending, setPending] = useState<ApprovalView[]>([]);
  // What another app shared to Handroll (manifest share_target), for the ask box on Apps.
  const [shared, setShared] = useState('');

  // `arrive`: someone has just made or recovered an account, or picked a username, and goes on to Apps.
  const load = (arrive = false) =>
    get.me().then(
      (me) => {
        // Signing in opens the screen as go() opens any, with focus on its heading. The first load leaves focus where
        // the browser puts it (this is the first render's `load`, so its session is still loading).
        const signingIn = me.signed_in && (arrive || session.state === 'out');
        // `/signin` is where the landing page sends you; once in, the super app's home is `/`. A share waits at
        // `/share` through sign-in, then its words go to the ask box.
        if (arrive) {
          // Another account may have been signed in here before: its saved Apps screen goes.
          void self.caches?.delete('apps').catch(() => {});
          go('/', true, signingIn);
        } else if (me.signed_in && location.pathname === '/share') {
          const p = new URLSearchParams(location.search);
          setShared([...new Set([p.get('title'), p.get('text'), p.get('url')])].filter(Boolean).join('\n'));
          go('/', true, signingIn);
        } else if (me.signed_in && location.pathname === '/signin') go('/', true, signingIn);
        else if (signingIn) go(location.pathname + location.search, true);
        // The service worker keeps the Apps screen as last seen (web/public/sw.js). However the session ended, the
        // next person to sign in on this device must not be shown it.
        if (!me.signed_in) void self.caches?.delete('apps').catch(() => {});
        setSession(me.signed_in ? { state: 'in', me } : { state: 'out', firstRun: me.first_run });
      },
      () => setSession({ state: 'out', firstRun: false }),
    );
  useEffect(() => {
    void load();
    const signedOut = () => void load();
    addEventListener(SIGNED_OUT, signedOut);
    return () => removeEventListener(SIGNED_OUT, signedOut);
  }, []);
  useEffect(() => {
    if (session.state === 'in') get.pending().then(setPending, () => {});
    if (path !== '/') setShared('');
  }, [session.state, path]);

  // The home screen icon shows how many approvals are waiting, where the browser supports it.
  const waiting = session.state === 'in' ? pending.length : 0;
  useEffect(() => void (waiting ? navigator.setAppBadge?.(waiting) : navigator.clearAppBadge?.())?.catch(() => {}), [waiting]);

  const [pathname, search] = path.split('?');
  const parts = pathname.split('/').filter(Boolean);
  const n = parts.length;
  const params = new URLSearchParams(search);
  const onApproval = parts[0] === 'approvals' && n === 2;
  const onServices = parts[0] === 'settings' && (n === 2 ? parts[1] === 'services' : n === 1 && (params.has('connected') || params.has('connection')));

  const explore = parts[0] === 'explore';

  // Each screen names the browser's tab through its heading (Heading in ui.tsx); while loading, the tab says Handroll.
  if (session.state === 'loading') return <main id="main" tabIndex={-1}><Loading /></main>;
  const arrive = () => void load(true);
  if (session.state === 'in' && !session.me.username) return <PickUsername onDone={arrive} />;
  // Joining and recovering stand alone, signed in or out: they stay up until the recovery code has been read.
  if (parts[0] === 'join' && n === 2) return <Join invite={parts[1]} onDone={arrive} />;
  if (parts[0] === 'recover' && n === 1) return <Recover invite={params.get('invite')} onDone={arrive} />;
  // Explore also works signed out, so the Android app has something to try before signing in.
  if (session.state === 'out' && !explore) return <SignIn firstRun={session.firstRun} onDone={() => void load()} />;
  const me = session.state === 'in' && session.me;

  // History opened from an app's page stays under Apps; opened from Settings or by its address, it is under Settings.
  // Choosing another app in its Show list keeps the tab it had (go() keeps where the screen was opened from).
  const current = explore ? '/explore' : parts[0] === 'admin' || parts[0] === 'settings' && !(parts[1] === 'history' && openedFrom().startsWith('/apps/')) ? '/settings' : '/';
  // A screen opens at its whole address only; any other address is not found. An app's page and its deleted items
  // start afresh for each app, so going from one app to another (Make a copy) never shows, names or focuses the app
  // left behind while the next one loads.
  const screen =
    explore ? (n === 1 ? <Explore me={me || null} /> : n === 2 ? <IdeaPage slug={parts[1]} me={me || null} /> : <NotFound to="/explore" name="Explore" />)
    : !me ? null
    : parts[0] === 'admin' && n === 1 && me.admin ? <AdminScreen />
    : onApproval ? <Approval id={parts[1]} me={me} pending={pending} onPending={setPending} />
    : parts[0] === 'apps' && n === 3 && parts[2] === 'trash' ? <Trash key={parts[1]} slug={parts[1]} />
    : parts[0] === 'apps' && n === 2 ? <AppPage key={parts[1]} slug={parts[1]} />
    : parts[0] === 'settings' && n === 2 && parts[1] === 'history' ? <Activity app={params.get('app')} />
    : parts[0] === 'settings' && n === 2 && parts[1] === 'builders' ? <Builders me={me} />
    : onServices ? <Services />
    : parts[0] === 'settings' && n === 1 ? <Settings me={me} onSignOut={() => void load()} />
    : n === 0 ? <Apps me={me} pending={pending} ask={shared} />
    : <NotFound />;

  return (
    <>
      <a href="#main" class="skip">Skip to main content</a>
      <header class="bar">
        <Link to="/" class="brand" aria-label="Handroll, your apps"><Mark />Handroll</Link>
      </header>
      {me && !onApproval && (
        <nav aria-label="Main">
          {TABS.map((t) => (
            <Link key={t.to} to={t.to} aria-current={current === t.to ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={t.icon} /></svg>
              <span class="label">{t.label}</span>
              {t.to === '/' && pending.length > 0 && <span class="badge" role="img" aria-label={`${pending.length} waiting for you`}>{pending.length}</span>}
            </Link>
          ))}
        </nav>
      )}
      <main id="main" tabIndex={-1} class={onApproval ? 'solo' : undefined}>{screen}</main>
    </>
  );
}
