import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { LIMITS, type AppDetail, type ApprovalView, type GitAccess, type ScriptRunView } from '../../src/contract';
import { approvalHeadline } from '../../src/headline';
import { grantSentences } from '../../src/headline';
import { gitCommands } from '../../src/mcp/instructions';
import { UNDOABLE } from './activity';
import { call, get, type Agent, type Me } from './api';
import { Ask, CHANGE, NEW_APP } from './ask';
import { AgentsUnknown, AppIcon, Back, Confirm, ConnectCard, Failed, Heading, Link, Loading, Problem, Unavailable, copyText, go, useAction, useAgents, useLoad } from './ui';
import { cap, connectionNames, fields, firstLine, lines, youCan, plural, recordTitle, requestLine, requestOutcome, scriptOf, sentence, shortRef, slugFrom, tally, when, singular } from './words';

/**
 * Installed, the super app opens other sites in an in-app browser, which never offers an install.
 * On Android an intent link sends the install page to Chrome itself; everywhere else it is a plain link.
 */
const installUrl = (appUrl: string) =>
  /Android/.test(navigator.userAgent) && matchMedia('(display-mode: standalone)').matches ? `intent://${new URL(appUrl).host}/install#Intent;scheme=${location.protocol.slice(0, -1)};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(`${appUrl}/install`)};end` : `${appUrl}/install`;

function Waiting({ pending, name }: { pending: ApprovalView[]; name: (id: string | null) => string | undefined }) {
  if (!pending.length) return null;
  return (
    <section class="banner" aria-label="Waiting for you">
      <h2>Waiting for you</h2>
      <ul>
        {pending.map((a) => (
          <li key={a.id}>
            <Link to={`/approvals/${a.id}`}>{approvalHeadline(a.agent_name, a.payload, name(a.app_id))}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const scrollFocus = (id: string) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
};

/** The first run's first two steps, before an agent is connected and after; "Install" is always the third. */
const STEPS = [
  [['Connect.', 'Link Claude or another agent once.'], ['Ask & approve.', 'Say what you want; tap yes when it’s ready.']],
  [['Ask.', 'Say it in your own words.'], ['Approve.', 'One tap when it’s ready.']],
];

/**
 * No apps yet: what Handroll is, in three steps, and either connecting an agent or the first ask. What waits for the
 * owner comes under the heading, as on the list of apps, so it is read next once the heading has focus (go()).
 */
function FirstRun({ me, agents, ask, check, joined, waiting }: { me: Me; agents: Agent[] | null; ask: string; check: () => Promise<boolean>; joined: string; waiting: ComponentChildren }) {
  const connected = !!agents?.length;
  return (
    <>
      <Heading class="hero" title="Easy as: ask + install">Easy as: <span class="nowrap"><span class="red">ask</span> + <span class="red">install</span>.</span></Heading>
      <p class="lede">Say what you wish existed. Your agent builds it, and it lands right here.</p>
      {waiting}
      {!agents ? <AgentsUnknown check={check} /> : (
        <>
          <ol class="steps">
            {[...STEPS[+connected], ['Install.', 'It goes on your home screen.']].map(([step, says], i) => (
              <li key={step}><span aria-hidden="true">{i + 1}</span><p><strong>{step}</strong> <span class="muted">{says}</span></p></li>
            ))}
          </ol>
          <p class="muted" role="status">{joined}</p>
          {connected ? <Ask id="first-ask" label="What your first app should do" phrases={NEW_APP} agents={agents} initial={ask} wide /> : (
            <>
              <ConnectCard me={me} primary />
              <p class="muted center-link">Once it’s connected, come back here and ask for your first app.</p>
            </>
          )}
          <p class="center-link"><Link to="/explore">{connected ? 'Not sure yet? Browse ideas' : 'Browse app ideas while you set up'}</Link></p>
        </>
      )}
    </>
  );
}

export function Apps({ me, pending, ask }: { me: Me; pending: ApprovalView[]; ask: string }) {
  const { data: apps, error } = useLoad(get.apps);
  const { agents, check, joined } = useAgents(true);
  if (error) return <Failed error={error} />;
  if (!apps || agents === undefined) return <Loading />;
  const name = (id: string | null) => apps.find((a) => a.id === id)?.name;
  const hasAgent = !!agents?.length;
  return (
    <>
      {apps.length === 0 ? (
        <FirstRun me={me} agents={agents} ask={ask} check={check} joined={joined} waiting={<Waiting pending={pending} name={name} />} />
      ) : (
        <>
          <Heading title="Your apps" />
          <Waiting pending={pending} name={name} />
          <ul class="grid">
            {apps.map((a) => (
              <li key={a.id} class="app-tile">
                {a.live_version !== null ? (
                  <>
                    <a href={a.url} class="tile-open">
                      <AppIcon src={a.icon_url} accent={a.accent} size={56} />
                      <span><span class="hidden">Open </span>{a.name}</span>
                    </a>
                    {/* A script that stopped after failing waits for the owner, so its app says so here. One the owner paused does not. */}
                    <Link to={`/apps/${a.slug}`} {...(a.script_paused === 'failures'
                      ? { class: 'tile-manage tile-alert', 'aria-label': `Needs a fix: ${scriptOf(a.name)} stopped after failing`, children: 'Needs a fix' }
                      : { class: 'tile-manage', 'aria-label': `Manage ${a.name}`, children: 'Manage' })} />
                  </>
                ) : (
                  <Link to={`/apps/${a.slug}`} class="tile-open">
                    <AppIcon src={a.icon_url} accent={a.accent} size={56} />
                    <span>{a.name}</span>
                    <small>Not live yet</small>
                  </Link>
                )}
              </li>
            ))}
            {hasAgent && (
              <li class="app-tile add-tile">
                <a href="#new-app" class="tile-open" onClick={(e) => { e.preventDefault(); scrollFocus('new-app'); }}>
                  <span class="icon add-plus" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg></span>
                  <span>Ask for one</span>
                </a>
              </li>
            )}
          </ul>
          <p class="muted" role="status">{joined}</p>
          {!agents ? (
            <AgentsUnknown check={check} />
          ) : hasAgent ? (
            <Ask id="new-app" label="Your idea for a new app" phrases={NEW_APP} agents={agents} initial={ask} />
          ) : (
            <ConnectCard me={me} primary />
          )}
        </>
      )}
    </>
  );
}

/**
 * The last few changes to one app, with undo, and a way to the full history. For an app with a script, what the script
 * did, and its pauses and resumes, are left to the script's own section, so a run is listed once on the page.
 */
function Recent({ app }: { app: AppDetail }) {
  const { data, error, reload } = useLoad(() => get.events(app.id), [app.id]);
  const act = useAction();
  if (error) return <Failed error={error} />;
  if (!data) return <Loading />;
  const undo = (event: number) => act.run(async () => { await call(`/s/apps/${app.id}/undo`, 'POST', { event_id: event }); reload(); });
  // A line with parts is a run (its `script.run` event, or what the run did when that event is older than the page).
  const shown = lines(data.events).filter((l) => !(app.script && (l.parts || /^script\.(pause|resume)$/.test(l.event.action))));
  const recent = shown.slice(0, 3).map((l) => ({ ...l.event, grouped: !!l.parts }));
  return (
    <section aria-labelledby="recent">
      <h2 id="recent">Recent changes</h2>
      {recent.length === 0 ? <p class="muted">{data.events.length ? 'Nothing else has changed lately.' : 'Nothing has changed yet.'}</p> : (
        <ul class="lines">
          {recent.map((e) => (
            <li key={e.id}>
              <span>{sentence(e, app.name)}</span>
              {UNDOABLE.has(e.action) && !e.grouped && !e.undone_by && !e.undoes ? (
                <button class="link" disabled={act.busy} aria-label={`Undo: ${sentence(e, app.name)}`} onClick={() => undo(e.id)}>Undo</button>
              ) : (
                <span class="muted nowrap">{when(e.created)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Problem>{act.error}</Problem>
      <p><Link to={`/settings/history?app=${app.slug}`}>Everything that changed in {app.name}</Link></p>
    </section>
  );
}

/** What the app's script lately asked of other services, and whether Handroll let it. */
function Requests({ appId }: { appId: string }) {
  const { data, error } = useLoad(() => get.requests(appId), [appId]);
  if (error) return <Failed error={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <h3>What it contacted lately</h3>
      {data.length === 0 ? <p class="muted">It has not contacted anything yet.</p> : (
        <ul class="lines requests">
          {data.slice(0, 10).map((r) => (
            <li key={r.id}>
              <span>{requestLine(r)}</span>
              <span class="muted">{requestOutcome(r)} · {when(r.created)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const STARTED = { scheduled: 'on schedule', records: 'after a change', manual: 'started by hand' };

/**
 * What the app's script may do, whether the owner paused it, how its last runs went, and Pause or Resume. A pause after
 * failures is told at the top of the page, with the fix and Resume, so it is not repeated here.
 */
function Script({ app, onChange, onAskFix }: { app: AppDetail; onChange: () => void; onAskFix?: (message: string) => void }) {
  const act = useAction();
  const script = app.script!;
  const set = (to: 'pause' | 'resume') => act.run(async () => { await call(`/s/apps/${app.id}/script/${to}`, 'POST'); onChange(); });
  // The agent's practice runs changed nothing, so they are not listed.
  const real = script.last_runs.filter((r) => !r.dry_run);
  // Newest first, with failures in a row that failed the same way as one entry: the newest of them, and how many.
  const runs: { run: ScriptRunView; times: number }[] = [];
  for (const run of real) {
    const last = runs[runs.length - 1];
    if (last && !run.ok && !last.run.ok && firstLine(run.error) === firstLine(last.run.error)) last.times++;
    else runs.push({ run, times: 1 });
  }
  // A full list may not reach back to where its oldest entry began, so that one says "or more". (The server's count of
  // failures in a row starts again at each resume, so it cannot say how far back a streak goes either.)
  const open = script.last_runs.length < LIMITS.last_runs ? -1 : runs.length - 1;
  const stopped = script.paused_reason === 'failures';
  const toggle = stopped ? null : script.paused !== null ? 'resume' : Object.keys(script.grants).length ? 'pause' : null;
  // When the last run failed: whether paused by the owner or not, the fix is offered here.
  const fix = !stopped && onAskFix && real[0] && !real[0].ok ? real[0] : null;
  // Once a pause ends, from here or from the callout at the top, the section says so: the Resume that was tapped is gone.
  const was = useRef(script.paused);
  const [resumed, setResumed] = useState(false);
  useEffect(() => {
    setResumed(was.current !== null && script.paused === null);
    was.current = script.paused;
  }, [script.paused]);
  // Which of the names it uses are connections, so each service is worded as what it is.
  const named = !!script.grants.hosts?.some((h) => h.secret !== undefined);
  const keys = useLoad(() => (named ? get.keys() : Promise.resolve([])), [named]);
  return (
    <section aria-labelledby="script">
      <h2 id="script" tabIndex={-1}>What it does on its own</h2>
      <ul class="plainlist">
        {grantSentences(script.grants, app.name, connectionNames(keys.data)).map((s) => <li key={s}>{s}</li>)}
      </ul>
      {/* Always there, so pausing is announced when the sentence arrives. */}
      <div role="status">
        {script.paused !== null && !stopped && (
          <p class="notice"><strong>Paused.</strong> You paused it on {when(script.paused)}. It will not run again until you resume it.</p>
        )}
        {resumed && script.version !== null && <p class="muted">{scriptOf(app.name)} will run again.</p>}
      </div>
      {script.paused === null && script.version === null && <p class="muted">Its code is not live yet, so nothing runs for now.</p>}
      <h3>Last runs</h3>
      {runs.length === 0 ? <p class="muted">It has not run yet.</p> : (
        <ul class="lines runs">
          {runs.slice(0, 5).map(({ run: r, times }, i) => (
            <li key={r.id}>
              {r.ok ? (
                <span>{['Worked', tally(r.usage.writes, r.usage.notifications)].filter(Boolean).join(': ')}</span>
              ) : (
                // The error is the script's own words, so it reads as detail under the plain line.
                <span class="failed">{times > 1 ? `Failed ${times}${i === open ? ' or more' : ''} times in a row` : 'Failed'} <code>{firstLine(r.error)}</code></span>
              )}
              <span class="muted">{times > 1 ? 'latest ' : ''}{when(r.started)}, {STARTED[r.trigger]}</span>
            </li>
          ))}
        </ul>
      )}
      {!!script.grants.hosts?.length && <Requests appId={app.id} />}
      <Problem>{act.error}</Problem>
      {(toggle || fix) && (
        <div class="row">
          {toggle && <button type="button" class="plain" disabled={act.busy} onClick={() => set(toggle)}>{cap(toggle)} {scriptOf(app.name)}</button>}
          {fix && (
            <button type="button" class="plain" onClick={() => onAskFix!(`Fix ${scriptOf(app.name)} — the last run failed with: ${firstLine(fix.error)}`)}>
              Ask to fix the last error
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * For someone who works with git: a command that copies the app's files to their computer. It is asked for on a tap,
 * shown once and kept nowhere. It can only read: changes go in through an agent.
 */
function Clone({ app }: { app: AppDetail }) {
  const [access, setAccess] = useState<GitAccess | null>(null);
  const [copied, setCopied] = useState('');
  const act = useAction();
  const ask = () => act.run(async () => { setCopied(''); setAccess(await call<GitAccess>(`/s/apps/${app.id}/git`, 'POST', { scope: 'read' })); });
  const cmd = access ? gitCommands(access, app.slug).clone : '';
  const copy = () => copyText(cmd).then(() => setCopied('Copied.'), () => setCopied('Could not copy. Select the command and copy it.'));
  return (
    <details>
      <summary>Clone with git</summary>
      <p class="muted">Every version is also kept as a commit, so the files of {app.name} can be copied to a computer with git. The command below can only read them, and it works for {LIMITS.git_token_seconds / 3600 === 1 ? 'one hour' : `${LIMITS.git_token_seconds / 60} minutes`}.</p>
      <Problem>{act.error}</Problem>
      {access ? (
        <>
          <pre class="command" tabIndex={0} aria-label="The command to clone with">{cmd}</pre>
          <div class="row">
            <button type="button" class="plain" onClick={copy}>Copy command</button>
          </div>
          <p class="muted" role="status">{copied}</p>
          <p class="muted">It is shown this once and Handroll does not keep it. Treat it like a password until it stops working at {when(access.expires)}.</p>
        </>
      ) : (
        <button type="button" class="plain" disabled={act.busy} onClick={ask}>Show the command</button>
      )}
    </details>
  );
}

/** A new app that starts from this one's live pages and code, with nothing saved in it. */
function Copy({ app }: { app: AppDetail }) {
  const [name, setName] = useState(`${app.name} copy`);
  const [address, setAddress] = useState<string | null>(null); // null: follow the name
  const act = useAction();
  const slug = address ?? slugFrom(name);
  // An app's address starts with its slug, so what follows it (its owner's name and the domain) is the copy's too.
  const host = new URL(app.url).host.slice(app.slug.length);
  const valid = /^[a-z][a-z0-9]{1,30}$/.test(slug);
  const make = (e: Event) => {
    e.preventDefault();
    void act.run(async () => {
      const made = await call<AppDetail>(`/s/apps/${app.id}/duplicate`, 'POST', { slug, name: name.trim() });
      go(`/apps/${made.slug}`);
    });
  };
  return (
    <section aria-labelledby="copy">
      <details>
        <summary id="copy">Make a copy</summary>
        <p>A new app that starts with the same pages and code as {app.name}. What you saved in {app.name} is not copied: the copy starts empty{app.script ? ', and its code does nothing on its own until you allow it' : ''}.</p>
        {app.live_version === null ? <p class="muted">You can make a copy once {app.name} is live.</p> : (
          <form onSubmit={make}>
            <label for="copy-name">What to call the copy</label>
            <input id="copy-name" name="name" type="text" required maxLength={40} autocomplete="off" value={name} onInput={(e) => setName(e.currentTarget.value)} />
            <label for="copy-address">Its address</label>
            <input id="copy-address" name="slug" type="text" required minLength={2} maxLength={31} pattern="[a-z][a-z0-9]*" autocomplete="off" autocapitalize="none" spellcheck={false} aria-describedby="copy-address-preview copy-address-note" value={slug} onInput={(e) => setAddress(e.currentTarget.value)} />
            <p class="domain-preview" id="copy-address-preview">Web address: {valid ? <code>{slug}{host}</code> : '…'}</p>
            <p class="muted" id="copy-address-note">At least 2 lowercase letters or digits, starting with a letter. It becomes part of the copy’s web address and cannot be changed later.</p>
            <Problem>{act.error}</Problem>
            <div class="row">
              <button type="submit" class="plain" disabled={act.busy}>Make a copy</button>
            </div>
          </form>
        )}
      </details>
    </section>
  );
}

export function AppPage({ slug }: { slug: string }) {
  const { data: app, error, reload } = useLoad(() => get.app(slug), [slug]);
  const agents = useLoad(get.agents);
  const [removing, setRemoving] = useState(false);
  // What a fix button put in the ask box, and for which app. The page of another app never starts with it, and it is
  // dropped once the page moves on, so coming back starts empty too.
  const [seed, setSeed] = useState<{ app: string; text: string } | null>(null);
  const act = useAction();

  useEffect(() => setSeed(null), [app?.id]);

  if (error) return <Unavailable error={error} />;
  if (!app) return <Loading />;
  const live = app.live_version !== null;
  // Only a list known to be empty hides the ask box: while the agents load, or if they cannot, it can still copy the prompt.
  const noAgent = agents.data?.length === 0;
  const stopped = app.script?.paused_reason === 'failures' ? app.script : null;
  const latestError = firstLine(stopped?.last_runs.find((r) => !r.ok && !r.dry_run)?.error);
  const back = (version: number) => act.run(async () => { await call(`/s/apps/${app.id}/publish`, 'POST', { version }); reload(); });
  // The callout goes once the script runs again, taking this button with it, so focus moves to the script's section.
  const resumeScript = () => act.run(async () => { await call(`/s/apps/${app.id}/script/resume`, 'POST'); reload(); scrollFocus('script'); });
  const remove = () => act.run(async () => { await call(`/s/apps/${app.id}`, 'DELETE'); go('/', true); });
  // Each tap is a new seed, so asking for the same fix again puts it back if it has left the box, below anything typed,
  // and changes nothing while it is still there.
  const askFix = (text: string) => {
    setSeed({ app: app.id, text });
    scrollFocus('change');
  };
  return (
    <>
      <Back to="/" name="Apps" />
      <div class="apphead">
        <AppIcon src={app.icon_url} accent={app.accent} size={64} />
        <Heading title={app.name} />
      </div>
      {live && <p class="muted"><code>{new URL(app.url).host}</code></p>}
      <Problem>{act.error}</Problem>
      {live ? (
        <div class="row">
          <a class="button action" href={app.url}>Open</a>
          <a class="button plain" href={installUrl(app.url)}>Install</a>
        </div>
      ) : (
        <p class="muted">Not live yet. Your agent is still working on it.</p>
      )}
      {/* A script that stopped after failing needs the owner, so it is told here, with the fix first. A pause the owner chose stays in the script's section. */}
      {stopped && (
        <div class="problem" role="status">
          <div>
            <p>
              <strong>{scriptOf(app.name)} stopped.</strong> It kept failing, so it was paused on {when(stopped.paused!)}. It will not run again until you resume it.
            </p>
            <details>
              <summary>What went wrong</summary>
              <code>{latestError}</code>
            </details>
            {noAgent && <p>Connect an agent in <Link to="/settings#connect">Settings</Link> to get it fixed.</p>}
            <div class="row">
              {!noAgent && (
                <button type="button" onClick={() => askFix(`Fix ${scriptOf(app.name)} — the last run failed with: ${latestError}`)}>
                  Ask to fix this
                </button>
              )}
              {/* Without a fix to ask for, Resume is the one thing to do here. */}
              <button type="button" class={noAgent ? undefined : 'plain'} disabled={act.busy} onClick={resumeScript}>Resume {scriptOf(app.name)}</button>
            </div>
          </div>
        </div>
      )}

      {noAgent ? (
        <p class="muted">Connect an agent in <Link to="/settings#connect">Settings</Link> to ask for changes.</p>
      ) : (
        <Ask key={app.id} id="change" label={`What you would like changed in ${app.name}`} phrases={CHANGE} app={app} agents={agents.data} initial={seed?.app === app.id ? seed : ''} tone="ink" />
      )}

      <section aria-labelledby="keeps">
        <h2 id="keeps">What it keeps</h2>
        {app.kinds.length === 0 ? <p>Nothing yet.</p> : (
          <ul class="plainlist">
            {app.kinds.map((k) => (
              <li key={k.name}>
                <strong>{cap(plural(k.name))}</strong>: {fields(k).join(', ')}
                <span class="muted"> · {k.record_count} saved</span>
              </li>
            ))}
          </ul>
        )}
        <p>{youCan(app.grants.records)}.</p>
        <p><Link to={`/apps/${app.slug}/trash`}>Deleted items</Link></p>
      </section>

      {app.script && <Script key={app.id} app={app} onChange={reload} onAskFix={noAgent ? undefined : askFix} />}

      <Recent app={app} />

      <section aria-labelledby="versions">
      <details>
        <summary id="versions">Versions</summary>
        {app.versions.length === 0 ? <p>No versions yet.</p> : (
          <ul class="cards">
            {[...app.versions].reverse().map((v) => (
              <li key={v.version}>
                <div>
                  <strong>Version {v.version}</strong>
                  {v.version === app.live_version && <span class="tag">Live</span>}
                  {v.version === app.draft_version && <span class="tag">Draft</span>}
                  <div class="muted">{v.note ? `${v.note} · ` : ''}{v.created_by}, {when(v.created)}{app.git && v.commit ? ` · ${shortRef(v.commit)}` : ''}</div>
                </div>
                {v.published !== null && v.version !== app.live_version && (
                  <button class="plain" disabled={act.busy} aria-label={`Go back to this version (version ${v.version})`} onClick={() => back(v.version)}>Go back to this version</button>
                )}
              </li>
            ))}
          </ul>
        )}
        {app.git?.error && <p class="muted">The newest version is not in the git copy of {app.name} yet. Handroll will try again by itself, and nothing is lost: the app and its versions work as they are. ({firstLine(app.git.error)})</p>}
        {app.git && app.versions.length > 0 && <Clone key={app.id} app={app} />}
      </details>
      </section>

      {app.git && <Copy key={app.id} app={app} />}

      <section>
        <h2>Remove</h2>
        <p>Removing hides {app.name} from your phone. What you saved in it is kept.</p>
        <button class="danger" onClick={() => setRemoving(true)}>Remove {app.name}</button>
      </section>
      {removing && (
        <Confirm title={`Remove ${app.name}?`} yes="Remove" onYes={() => { setRemoving(false); void remove(); }} onNo={() => setRemoving(false)}>
          It will disappear from your apps and stop opening on your phone.
        </Confirm>
      )}
    </>
  );
}

export function Trash({ slug }: { slug: string }) {
  const app = useLoad(() => get.app(slug), [slug]);
  const trash = useLoad(() => (app.data ? get.trash(app.data.id) : Promise.resolve(null)), [app.data?.id]);
  const [forever, setForever] = useState<string | null>(null);
  const act = useAction();

  if (app.error) return <Unavailable error={app.error} />;
  if (trash.error) return <Failed error={trash.error} />;
  if (!app.data || !trash.data) return <Loading />;
  const id = app.data.id;
  const restore = (event: number) => act.run(async () => { await call(`/s/apps/${id}/undo`, 'POST', { event_id: event }); trash.reload(); });
  const purge = (rid: string) => act.run(async () => { await call(`/s/apps/${id}/records/${rid}`, 'DELETE'); setForever(null); trash.reload(); });
  return (
    <>
      <Back to={`/apps/${slug}`} name={app.data.name} />
      <Heading title={`Deleted items in ${app.data.name}`}>Deleted items</Heading>
      <Problem>{act.error}</Problem>
      {trash.data.length === 0 ? <p>Nothing has been deleted from {app.data.name}.</p> : (
        <ul class="cards">
          {trash.data.map((r) => (
            <li key={r.id}>
              <div>
                <strong>{recordTitle(r.data)}</strong>
                <div class="muted">{cap(singular(r.kind))} · deleted {when(r.deleted ?? r.updated)}</div>
              </div>
              <div class="row">
                {r.delete_event !== null && <button class="plain" disabled={act.busy} onClick={() => restore(r.delete_event!)}>Restore</button>}
                <button class="danger" disabled={act.busy} onClick={() => setForever(r.id)}>Delete forever</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {forever && (
        <Confirm title="Delete forever?" yes="Delete forever" onYes={() => purge(forever)} onNo={() => setForever(null)}>
          This cannot be undone.
        </Confirm>
      )}
    </>
  );
}
