import { useEffect, useState } from 'preact/hooks';
import type { AppDetail, ApprovalView, KindDef, RecordGrants, VersionDiff } from '../../src/contract';
import { approvalHeadline, grantChanges, grantSentences, grantsKept } from '../../src/headline';
import { ApiError, call, get, type Me } from './api';
import { AppIcon, Back, Heading, Link, Loading, Problem, Unavailable, useAction, useLoad } from './ui';
import { PICTURES, cap, changeSummary, fields, fileChange, list, loadsPictures, connectionNames, lapsedConnections, missingKeys, patchLines, youCan, plural, sameFiles, scriptChange, shortRef } from './words';

const keeps = (kinds: KindDef[]) => (
  <ul class="plainlist">
    {kinds.map((k) => (
      <li key={k.name}><strong>{cap(plural(k.name))}</strong>: {fields(k).join(', ')}</li>
    ))}
  </ul>
);

/** What a change adds to the app as it is now: new kinds, and new fields in old ones. */
function added(kinds: KindDef[], app: AppDetail) {
  return kinds.flatMap((k) => {
    const now = app.kinds.find((x) => x.name === k.name);
    if (!now) return [`New: ${plural(k.name)}`];
    const had = new Set(fields(now));
    const more = fields(k).filter((f) => !had.has(f));
    return more.length ? [`${cap(plural(k.name))}: new ${more.length === 1 ? 'field' : 'fields'} ${more.join(', ')}`] : [];
  });
}

function ScopeTable({ scope }: { scope: RecordGrants }) {
  const word = { read: 'read', write: 'read and write' };
  return (
    <table>
      <caption>What the phone may do, by kind of record</caption>
      <thead><tr><th scope="col">Kind</th><th scope="col">Phone access</th></tr></thead>
      <tbody>
        {Object.entries(scope).map(([kind, level]) => (
          <tr key={kind}><th scope="row">{kind}</th><td>{word[level]}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

const MARK = { add: '+ ', del: '- ', same: '  ' };

/**
 * What making a version live would change: plain words first, then each file behind "Show what changed".
 * Every line is shown as text. Nothing an app's files hold (HTML, SVG) is ever put on this page as markup.
 */
function Changes({ diff, name, open, version, commit }: { diff: VersionDiff; name: string; open: boolean; version: number; commit?: string | null }) {
  const script = scriptChange(diff.files, name);
  return (
    <>
      <p>{changeSummary(diff)}</p>
      {script && <p><strong>{script}</strong></p>}
      {diff.files.length > 0 && (
        <details open={open}>
          <summary>Show what changed</summary>
          <ul class="changes">
            {diff.files.map((f) => (
              <li key={f.path}>
                <strong>{f.path}</strong>
                <div class="muted">{fileChange(f)}</div>
                {f.patch !== null && (
                  <pre class="patch">
                    {patchLines(f.patch).map((l, i) => (l.type === 'at' ? <span key={i} class="at">{l.text}</span> : <span key={i} class={l.type}>{MARK[l.type]}{l.text}{'\n'}</span>))}
                  </pre>
                )}
              </li>
            ))}
          </ul>
          <p class="muted">Lines marked + are new; lines marked - are taken out.{diff.files.some((f) => f.patch === null) ? ' A file with no lines here is not text, or is too large to show line by line.' : ''}</p>
          <p class="muted">Version {version}{commit ? `, commit ${shortRef(commit)}` : ''}.</p>
        </details>
      )}
    </>
  );
}

function Facts({ a, app, connections, diff, technical }: { a: ApprovalView; app: AppDetail | null; connections: string[]; diff: { data?: VersionDiff | null; error?: unknown }; technical: boolean }) {
  const p = a.payload;
  const name = app?.name ?? 'the app';
  if (p.type === 'create_app') {
    // The address comes from the server, which knows the host apps live under; the super app's own host can differ.
    return (
      <>
        <div class="apphead" style={{ marginBottom: '0.75rem' }}>
          <AppIcon src={`/s/approvals/${a.id}/icon.svg`} accent={p.app.accent} />
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>{p.app.name}</strong>
            {a.app_url && <div class="muted">{new URL(a.app_url).host}</div>}
          </div>
        </div>
        {p.from && <p>It starts as a copy of {p.from.name}, version {p.from.version}. What you saved in {p.from.name} is not copied.</p>}
        <h2>It will keep</h2>
        {keeps(p.app.kinds)}
        <p>{youCan(p.app.grants.records, true)}.</p>
        {p.app.grants.share_target && <p>It will show up when you share a page from your phone.</p>}
        {loadsPictures(p.app.kinds) && <p>{PICTURES}</p>}
      </>
    );
  }
  if (p.type === 'change_kinds') {
    const more = app && a.status === 'pending' ? added(p.kinds, app) : [];
    return (
      <>
        {more.length > 0 && (
          <>
            <h2>What is new</h2>
            <ul class="plainlist">{more.map((m) => <li key={m}>{m}</li>)}</ul>
          </>
        )}
        <h2>It will keep</h2>
        {keeps(p.kinds)}
        {p.grants && <p>{youCan(p.grants.records, true)}.</p>}
        {loadsPictures(p.kinds) && <p>{PICTURES}</p>}
      </>
    );
  }
  if (p.type === 'change_grants') {
    return (
      <>
        <p>{youCan(p.grants.records, true)}.</p>
        {p.grants.share_target ? <p>{name} will show up when you share a page from your phone.</p> : app?.grants.share_target && a.status === 'pending' && <p>{name} will no longer show up when you share a page.</p>}
      </>
    );
  }
  if (p.type === 'change_identity') {
    const accent = p.accent ?? app?.accent;
    return (
      <>
        {p.name !== undefined && <p>It will be called <strong>{p.name}</strong>{app && app.name !== p.name ? `, not ${app.name}` : ''}.</p>}
        {p.accent !== undefined && <p>Its colour will be <span class="icon" style={{ background: p.accent, width: '1em', height: '1em', verticalAlign: 'middle' }} /> {p.accent}.</p>}
        {p.icon !== undefined && (
          <p>
            It will get this icon:{' '}
            <span class="icon" style={{ background: accent, width: '72px', height: '72px', verticalAlign: 'middle' }}>
              <img src={`/s/approvals/${a.id}/icon.svg`} alt="The new icon" width={43} height={43} />
            </span>
          </p>
        )}
        <p>Its address stays the same. An installed copy picks up the change when your phone next refreshes it.</p>
      </>
    );
  }
  if (p.type === 'change_script_grants') {
    // The request carries everything the script would be allowed, not only what it adds. When it adds to grants
    // already given, what is new comes first and what was already allowed follows, each said once.
    const before = app?.script && a.status === 'pending' && Object.keys(app.script.grants).length ? app.script.grants : null;
    const more = before ? grantChanges(before, p.grants, name, connections) : [];
    const kept = before && more.length ? grantsKept(before, p.grants, name, connections) : [];
    return (
      <>
        {more.length > 0 ? (
          <>
            <h2>What is new</h2>
            <ul class="plainlist">{more.map((m) => <li key={m}>{m}</li>)}</ul>
            {kept.length > 0 && (
              <>
                <h2>Already allowed</h2>
                <ul class="plainlist">{kept.map((s) => <li key={s}>{s}</li>)}</ul>
              </>
            )}
          </>
        ) : (
          <>
            <h2>What {name} will be allowed to do</h2>
            <ul class="plainlist">{grantSentences(p.grants, name, connections).map((s) => <li key={s}>{s}</li>)}</ul>
          </>
        )}
        {!!p.grants.hosts?.length && <p>It can contact only the {p.grants.hosts.length === 1 ? 'address' : 'addresses'} listed here{p.grants.hosts.some((h) => h.secret !== undefined) ? ', and it never sees your key: Handroll adds it on the way out' : ''}. Everything it sends is listed on the app’s page.</p>}
        <p>It runs with nobody watching. You can pause it, and undo what a run changed, from the app’s page.</p>
      </>
    );
  }
  const goingBack = app?.live_version != null && p.version < app.live_version;
  return (
    <>
      <p>{goingBack ? `${name} will go back to version ${p.version}.` : `Version ${p.version} of ${name} will become the one you use.`}</p>
      {a.status === 'pending' && (diff.data ? <Changes diff={diff.data} name={name} open={technical} version={p.version} commit={p.commit} /> : diff.error ? <p class="muted">We could not load what this changes. Reload the page to try again.</p> : <p class="muted" role="status">Loading what this changes…</p>)}
    </>
  );
}

function Technical({ a }: { a: ApprovalView }) {
  const p = a.payload;
  return (
    <>
      {p.type === 'create_app' && <ScopeTable scope={p.app.grants.records} />}
      {(p.type === 'change_grants' || p.type === 'change_kinds') && p.grants && <ScopeTable scope={p.grants.records} />}
      {(p.type === 'create_app' || p.type === 'change_kinds') && (p.type === 'create_app' ? p.app.kinds : p.kinds).map((k) => (
        <section key={k.name}>
          <h3>Schema: {k.name}</h3>
          <pre tabIndex={0}>{JSON.stringify(k.schema, null, 2)}</pre>
        </section>
      ))}
      {p.type === 'publish' && <p>Version {p.version}{p.commit ? `, commit ${shortRef(p.commit)}` : ''}.</p>}
      {p.type === 'change_script_grants' && (
        <section>
          <h3>Script grants</h3>
          <pre tabIndex={0}>{JSON.stringify(p.grants, null, 2)}</pre>
        </section>
      )}
    </>
  );
}

/** `onPending` hears what still waits once this approval is decided, so the count on the home screen icon follows at once. */
export function Approval({ id, me, pending = [], onPending }: { id: string; me: Me; pending?: ApprovalView[]; onPending?: (list: ApprovalView[]) => void }) {
  const a = useLoad(() => get.approval(id), [id]);
  const loaded = a.data?.id === id ? a.data : undefined;
  const app = useLoad(() => (loaded?.app_id ? get.app(loaded.app_id) : Promise.resolve(null)), [loaded?.app_id]);
  // A key the request counts on may have been removed since it was asked: approving would only fail, so say so first.
  // The saved names also say which of them are connections, so each service is worded as what it is.
  const asked = loaded?.payload.type === 'change_script_grants' ? loaded.payload.grants.hosts : undefined;
  const hosts = loaded?.status === 'pending' ? asked : undefined;
  const needsKeys = !!hosts?.some((h) => h.secret !== undefined);
  const named = !!asked?.some((h) => h.secret !== undefined);
  const keys = useLoad(() => (named ? get.keys() : Promise.resolve([])), [named]);
  const missing = missingKeys(hosts, keys.data ?? []);
  const lapsed = lapsedConnections(hosts, keys.data ?? []);
  // A publish that waits shows what it would change. It is asked for once the approval is known, and never holds the page up.
  const publishes = loaded?.status === 'pending' && loaded.payload.type === 'publish' && loaded.app_id ? { app: loaded.app_id, version: loaded.payload.version } : null;
  const diff = useLoad(() => (publishes ? get.diff(publishes.app, publishes.version) : Promise.resolve(null)), [publishes?.app, publishes?.version]);
  const [decided, setDecided] = useState<ApprovalView | null>(null);
  // What still waits once this one is decided, asked for afresh: another may have been decided elsewhere meanwhile.
  // `after` is the approval it was asked for after, so a list that comes late never reaches another approval's page.
  const [waiting, setWaiting] = useState<{ after: string; list: ApprovalView[] } | null>(null);
  const act = useAction();
  useEffect(() => {
    setDecided(null);
    setWaiting(null);
  }, [id]);
  if (a.error) return <Unavailable error={a.error} />;
  const currentApp = loaded?.app_id ? (app.data?.id === loaded.app_id ? app.data : undefined) : null;
  if (!loaded || (loaded.app_id && currentApp === undefined && !app.error) || (named && !keys.data && !keys.error)) return <Loading />;
  const resolved = decided?.id === id ? decided : null;
  const view = resolved ?? loaded;
  const current = currentApp ?? null;
  // Core refuses a publish whose files are no longer the ones that were asked for. When the page can already see that
  // (the version is the draft, whose files it has), it says so before the owner taps.
  const wanted = view.payload;
  const moved = view.status === 'pending' && wanted.type === 'publish' && !!wanted.files && !!current && current.draft_version === wanted.version && !sameFiles(wanted.files, current.files);
  const decide = (approve: boolean) =>
    act.run(async () => {
      let done: ApprovalView;
      try {
        done = await call<ApprovalView>(`/s/approvals/${id}/decide`, 'POST', { approve });
      } catch (e) {
        // A failed approval is recorded as not allowed, so the page reads it again. A request that got no answer
        // leaves the page and its buttons as they were, with the alert above them, so it can be tapped again.
        if (!(e instanceof ApiError && e.status === 0)) {
          a.reload();
          void get.pending().then(onPending, () => {});
        }
        throw e;
      }
      // The decision is made, so it is shown at once. The next request is offered only once the list of what still
      // waits arrives, or, if it cannot be fetched, from the list the page already had, less this one.
      setDecided(done);
      void get.pending().catch(() => pending).then((all) => {
        const list = all.filter((x) => x.id !== id);
        onPending?.(list);
        setWaiting({ after: id, list });
      });
    });

  if (resolved) {
    const ok = resolved.status === 'approved';
    const result = resolved.result as AppDetail | null;
    const next = waiting?.after === id ? waiting.list : [];
    const isPublish = ok && wanted.type === 'publish' && !!result?.url;
    return (
      <>
        {(isPublish || next.length > 0) && <Back to="/" name="Apps" />}
        <Heading title={ok ? 'Approved' : 'Not allowed'} />
        <p>{ok ? 'The change has been made.' : 'Nothing was changed.'}</p>
        <p><strong>You can go back to your agent now.</strong></p>
        <div class="row">
          {isPublish ? (
            <>
              <a href={result!.url} class="button action">Open {result!.name}</a>
              {result!.slug && <Link to={`/apps/${result!.slug}`} class="button plain">See {result!.name}</Link>}
              {next.length > 0 && <Link to={`/approvals/${next[0].id}`} class="button plain">Review next request ({next.length} waiting)</Link>}
            </>
          ) : next.length > 0 ? (
            <>
              <Link to={`/approvals/${next[0].id}`} class="button action">Review next request ({next.length} waiting)</Link>
              {ok && result?.slug && <Link to={`/apps/${result.slug}`} class="button plain">See {result.name}</Link>}
            </>
          ) : (
            <>
              {ok && result?.slug && <Link to={`/apps/${result.slug}`} class="button plain">See {result.name}</Link>}
              <Link to="/" class="button plain">Back to Apps</Link>
            </>
          )}
        </div>
      </>
    );
  }

  const hideDetails = view.payload.type === 'publish' && view.status === 'pending' && !diff.error && (diff.data === undefined || (diff.data !== null && diff.data.files.length > 0));

  return (
    <>
      <Back to="/" name="Apps" />
      {/* Under the heading, which takes focus as the screen opens, so a screen reader goes on to it. */}
      <Heading title={approvalHeadline(view.agent_name, view.payload, current?.name)} />
      {view.status === 'pending' && <p class="tag">Waiting for you</p>}
      <section class="facts" aria-label="What will happen">
        <Facts a={view} app={current} connections={connectionNames(keys.data)} diff={diff} technical={me.approval_view === 'technical'} />
      </section>
      {view.reason && (
        <figure class="quote">
          <figcaption>In {view.agent_name}’s own words (not checked by Handroll)</figcaption>
          <blockquote>{view.reason}</blockquote>
        </figure>
      )}
      {!hideDetails && (
        <details open={me.approval_view === 'technical'}>
          <summary>Show details</summary>
          <Technical a={view} />
        </details>
      )}
      {view.status === 'pending' ? (
        <>
          <Problem>{act.error}</Problem>
          {keys.data && missing.length > 0 && (
            <Problem>
              <span>
                This needs {list(missing.map((h) => `the ${h.secret} key for ${h.host}`))}, which you have not saved.{' '}
                <Link to={`/settings/services?addKey=${encodeURIComponent(missing[0].secret!)}&host=${encodeURIComponent(missing[0].host)}&returnTo=${encodeURIComponent(`/approvals/${id}`)}`}>Add it in Settings</Link>, then come back to approve.
              </span>
            </Problem>
          )}
          {lapsed.length > 0 && (
            <Problem>
              <span>
                This needs {list(lapsed.map((h) => `the ${h.secret} connection to ${h.host}`))}, which the service has stopped accepting.{' '}
                <Link to={`/settings/services?reconnect=${encodeURIComponent(lapsed[0].secret!)}&returnTo=${encodeURIComponent(`/approvals/${id}`)}`}>Reconnect it in Settings</Link>, then come back to approve.
              </span>
            </Problem>
          )}
          {moved && <Problem>The files of this version changed after {view.agent_name} asked, so what would go live is no longer what was asked for. It cannot be approved. Ask {view.agent_name} to ask again.</Problem>}
          <div class="row">
            <button class="action" disabled={act.busy || moved || (needsKeys && (!keys.data || missing.length > 0 || lapsed.length > 0))} onClick={() => decide(true)}>Approve</button>
            <button class="plain" disabled={act.busy} onClick={() => decide(false)}>Don’t allow</button>
          </div>
        </>
      ) : (
        <>
          {/* An approval that could not be applied is recorded as not allowed; why stays on the page. */}
          <Problem>{act.error}</Problem>
          <p role="status"><strong>{view.status === 'approved' ? 'You approved this.' : 'This was not allowed.'}</strong></p>
        </>
      )}
    </>
  );
}
