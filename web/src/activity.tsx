import { useEffect, useState } from 'preact/hooks';
import type { EventView } from '../../src/contract';
import { ApiError, call, get } from './api';
import { Back, Confirm, Failed, Heading, Link, Loading, Problem, go, openedFrom, useAction, useLoad } from './ui';
import { cap, clock, day, lines, recordTitle, scriptOf, sentence, singular, type Line } from './words';

export const UNDOABLE = new Set(['record.create', 'record.update', 'record.delete', 'record.restore']);

type TypeFilter = 'all' | 'items' | 'apps' | 'scripts';
const FILTERS: { id: TypeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'items', label: 'Your items' },
  { id: 'apps', label: 'App updates' },
  { id: 'scripts', label: 'Scripts' },
];

function matchesType(line: Line, filter: TypeFilter) {
  if (filter === 'all') return true;
  const action = line.event.action;
  if (filter === 'scripts') return action.startsWith('script.') || line.parts !== null;
  if (filter === 'items') return line.parts === null && action.startsWith('record.');
  return line.parts === null && !action.startsWith('record.') && !action.startsWith('script.');
}

/** Whether a run's changes can still be undone, and whether they already were. Its script.run line counts the changes even when they are further down the feed. */
function undoState({ event, parts }: Line) {
  const writes = (parts ?? []).filter((p) => UNDOABLE.has(p.action));
  const undone = writes.length > 0 && writes.every((p) => p.undone_by);
  const changed = writes.length > 0 || ((event.after as { changes?: number } | null)?.changes ?? 0) > 0;
  return { undone, can: changed && !undone };
}

/** Undo every change of one run. A refusal is said in plain words: which item got in the way, and that nothing was undone. */
export async function undoRun(appId: string, runId: string) {
  try {
    await call(`/s/apps/${appId}/runs/${runId}/undo`, 'POST');
  } catch (e) {
    if (!(e instanceof ApiError) || (e.status !== 409 && e.status !== 404)) throw e;
    const detail = e.body?.error as { record_id?: string; current?: { kind: string; data: Record<string, unknown> } | null } | undefined;
    if (e.status === 404) throw new Error('This run changed nothing that can be undone.');
    if (detail?.record_id) {
      const item = detail.current ? `${cap(singular(detail.current.kind))} “${recordTitle(detail.current.data)}”` : 'An item';
      throw new Error(`${item} was changed after this run, so the run cannot be undone. Nothing was undone.`);
    }
    throw new Error(/already undone/.test(e.message) ? 'This run was already undone.' : 'Something changed while this run was being undone, so nothing was undone. Try again.');
  }
}

/** Under a run's line: what it changed and sent, what the script wrote down, and the way to take it all back. */
function Run({ line, appName, busy, onUndo }: { line: Line; appName: string; busy: boolean; onUndo: () => void }) {
  const { event, parts } = line;
  const [open, setOpen] = useState(false);
  const run = useLoad(() => (open ? get.run(event.app_id!, event.run_id!) : Promise.resolve(null)), [open]);
  const failed = (event.after as { ok?: boolean } | null)?.ok === false;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      {/* A failed run opens on its error, under the summary that already says what it is. */}
      <summary>{failed ? 'What went wrong' : 'What it did'}</summary>
      {open && run.data?.error && <pre tabIndex={0}>{run.data.error}</pre>}
      {parts!.length > 0 && (
        <>
          {failed && <h3>What it did first</h3>}
          <ul class="plainlist">
            {parts!.map((p) => <li key={p.id}>{sentence(p, appName, 'It')}{p.undone_by ? ' (undone)' : ''}</li>)}
          </ul>
        </>
      )}
      {open && (run.error ? <Failed error={run.error} /> : !run.data ? <Loading /> : (
        <>
          <h3>Notes the script wrote</h3>
          {run.data.logs.length ? <pre tabIndex={0}>{run.data.logs.join('\n')}</pre> : <p class="muted">It wrote no notes.</p>}
        </>
      ))}
      {undoState(line).can && <button class="plain" disabled={busy} onClick={onUndo}>Undo this run</button>}
    </details>
  );
}

export function Activity({ app }: { app: string | null }) {
  const apps = useLoad(get.apps);
  const [events, setEvents] = useState<EventView[] | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [n, setN] = useState(0);
  const [undoing, setUndoing] = useState<EventView | null>(null);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [statusNote, setStatusNote] = useState('');
  const act = useAction();
  const filter = apps.data?.find((a) => a.slug === app);

  // A fresh first page whenever the filter changes or something was undone.
  useEffect(() => {
    if (app && !apps.data) return;
    get.events(filter?.id).then((r) => { setEvents(r.events); setCursor(r.cursor); }, setError);
  }, [filter?.id, !!apps.data, n]);

  if (apps.error) return <Failed error={apps.error} />;
  if (error) return <Problem>{error.message}</Problem>;
  if (!events || !apps.data) return <Loading />;
  const names = new Map(apps.data.map((a) => [a.id, a.name]));
  // Back goes where History was opened from, as the current tab does (app.tsx): an app's page, or Settings. An app
  // removed since then leaves the way back to the list of apps. Choosing another app in Show changes neither.
  const opener = /^\/apps\/([^/]+)/.exec(openedFrom())?.[1];
  const from = apps.data.find((a) => a.slug === opener);
  const nameOf = (e: EventView) => (e.app_id && names.get(e.app_id)) || (e.before as { name?: string } | null)?.name || 'an app';
  const more = () => {
    setStatusNote('');
    return act.run(async () => { const r = await get.events(filter?.id, cursor); setEvents([...events, ...r.events]); setCursor(r.cursor); });
  };
  const undo = (e: EventView) => {
    setStatusNote('');
    return act.run(async () => {
      await call(`/s/apps/${e.app_id}/undo`, 'POST', { event_id: e.id });
      setStatusNote('Undone.');
      setN((x) => x + 1);
    });
  };
  const undoAll = (e: EventView) => {
    setStatusNote('');
    return act.run(async () => {
      await undoRun(e.app_id!, e.run_id!);
      setStatusNote('Run undone.');
      setN((x) => x + 1);
    });
  };

  // Newest first, in a section for each day. A script's run is one line, with what it did under it.
  const days: { label: string; items: Line[] }[] = [];
  for (const line of lines(events).filter((l) => matchesType(l, typeFilter))) {
    const label = day(line.event.created);
    if (days[days.length - 1]?.label === label) days[days.length - 1].items.push(line);
    else days.push({ label, items: [line] });
  }

  return (
    <>
      {from ? <Back to={`/apps/${from.slug}`} name={from.name} /> : opener ? <Back to="/" name="Apps" /> : <Back to="/settings" name="Settings" />}
      {/* The tab names the app shown, as the app's own page names this screen. */}
      <Heading title={filter ? `Everything that changed in ${filter.name}` : 'Everything that changed'}>Everything that changed</Heading>
      <label for="app-filter">Show</label>
      <select
        id="app-filter"
        value={app ?? ''}
        onChange={(e) => {
          setStatusNote('');
          go(e.currentTarget.value ? `/settings/history?app=${e.currentTarget.value}` : '/settings/history', true, false);
        }}
      >
        <option value="">All apps</option>
        {apps.data.map((a) => <option key={a.id} value={a.slug}>{a.name}</option>)}
      </select>
      <div class="chips" role="group" aria-label="Filter by type">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={typeFilter === f.id} onClick={() => setTypeFilter(f.id)}>{f.label}</button>
        ))}
      </div>
      {filter && <p><Link to={`/apps/${filter.slug}/trash`}>Deleted items in {filter.name}</Link></p>}
      {/* Always in the page, so a screen reader hears the words when they arrive. */}
      <div class={statusNote ? 'notice' : undefined} role="status">{statusNote && <p>{statusNote}</p>}</div>
      <Problem>{act.error}</Problem>
      {events.length === 0 ? (
        <p>Nothing has happened yet. When you or your agent change something, it shows up here.</p>
      ) : days.length === 0 ? (
        <p class="muted">No matching changes{cursor !== null ? ' yet. Show more to look further back.' : '.'}</p>
      ) : null}
      {days.map((d) => (
        <section key={d.label} aria-label={d.label}>
          <h2>{d.label}</h2>
          <ul class="cards">
            {d.items.map((line) => {
              const e = line.event;
              const name = nameOf(e);
              const app = e.app_id ? names.get(e.app_id) : undefined;
              // A run's line already says when it ran.
              if (line.parts && e.app_id) {
                return (
                  <li key={e.id}>
                    <div>
                      <span>{sentence(e, name)}</span>
                      <div class="muted">{[app, undoState(line).undone && 'undone'].filter(Boolean).join(' · ')}</div>
                    </div>
                    <Run line={line} appName={name} busy={act.busy} onUndo={() => setUndoing(e)} />
                  </li>
                );
              }
              return (
                <li key={e.id}>
                  <div>
                    <span>{sentence(e, name)}</span>
                    <div class="muted">{[app, clock(e.created), e.undone_by && 'undone', e.undoes && 'an undo'].filter(Boolean).join(' · ')}</div>
                  </div>
                  {UNDOABLE.has(e.action) && !e.undone_by && !e.undoes && e.app_id && (
                    <button class="plain" disabled={act.busy} aria-label={`Undo: ${sentence(e, name)}`} onClick={() => undo(e)}>Undo</button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {cursor !== null && <button class="plain" disabled={act.busy} onClick={more}>Show more</button>}
      {undoing && (
        <Confirm title="Undo this run?" yes="Undo this run" onYes={() => { const e = undoing; setUndoing(null); void undoAll(e); }} onNo={() => setUndoing(null)}>
          Everything {scriptOf(nameOf(undoing))} changed in this run goes back to how it was. Notifications it sent stay sent.
        </Confirm>
      )}
    </>
  );
}
