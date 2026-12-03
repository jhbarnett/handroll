import { useState } from 'preact/hooks';
import { call, type Me } from './api';
import { Ask } from './ask';
import { PITCH, SHELVES, type Idea, type Shelf } from './ideas';
import { AgentsUnknown, Back, ConnectCard, Failed, Heading, Link, Loading, NotFound, useAgents, useLoad } from './ui';

let loaded: Promise<Idea[]> | undefined;

/** The ideas, fetched once for both screens. A fetch that failed is tried again the next time a screen asks. */
function ideas(): Promise<Idea[]> {
  return (loaded ??= call<Idea[]>('/ideas.json').catch((error) => {
    loaded = undefined;
    throw error;
  }));
}

// Each idea has its own logo, drawn as an app's icon is: a square SVG, which the page rounds like an app's.
const Logo = ({ slug, size }: { slug: string; size: number }) => <img class="logo" src={`/ideas/${slug}.svg`} alt="" width={size} height={size} />;

// Signed out there are no agents to look up: the pages show the way to sign in instead. Signed in with none, they show
// the Connect card in place, and the ask box once one is connected (useAgents).
export function Explore({ me }: { me: Me | null }) {
  const { agents, check, joined } = useAgents(!!me);
  const all = useLoad(ideas);
  const [query, setQuery] = useState('');
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const q = query.trim().toLowerCase();
  const found = (all.data ?? []).filter((i) => !q || `${i.name} ${i.about} ${i.gets.join(' ')} ${i.ask}`.toLowerCase().includes(q));
  const shown = found.filter((i) => !shelf || i.shelf === shelf);
  return (
    <>
      <Heading title="Explore" />
      <h2 class="red">{PITCH.title}</h2>
      <p class="muted">{PITCH.line}</p>
      <label for="search" class="hidden">Search ideas</label>
      <input id="search" type="search" placeholder="Search ideas" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
      <div class="chips" role="group" aria-label="Shelves">
        {SHELVES.map((s) => (
          <button key={s.id} type="button" aria-pressed={shelf === s.id} onClick={() => setShelf(shelf === s.id ? null : s.id)}>{s.label}</button>
        ))}
      </div>
      <p class="muted" role="status">{joined}</p>
      {all.error ? (
        <Failed error={all.error} />
      ) : !all.data ? (
        <Loading />
      ) : shown.length === 0 ? (
        found.length > 0 ? (
          // The search finds ideas, only on other shelves: offer those before asking for something new.
          <p class="muted">
            Nothing {SHELVES.find((s) => s.id === shelf)!.label.toLowerCase()} matches “{query.trim()}”.{' '}
            <button type="button" class="link" onClick={() => { setShelf(null); document.getElementById('search')?.focus(); }}>Search every shelf</button>
          </p>
        ) : agents === null ? (
          <AgentsUnknown check={check} />
        ) : agents === undefined ? (
          <Loading />
        ) : agents.length > 0 ? (
          <>
            <p class="muted">No ideas match “{query.trim()}”. Ask your agent for it instead.</p>
            {/* One box for the whole search: it follows the search words as they change. */}
            <Ask id="explore-ask" label="Ask for your idea" title="Ask for it anyway" agents={agents} initial={query.trim()} wide />
          </>
        ) : me ? (
          <>
            <p class="muted">No ideas match “{query.trim()}”. Connect an agent to ask for exactly what you want.</p>
            <ConnectCard me={me} primary />
          </>
        ) : (
          <p class="muted">No ideas match “{query.trim()}”. <Link to="/signin">Sign in</Link> to ask for exactly what you want.</p>
        )
      ) : (
        SHELVES.filter((s) => shown.some((i) => i.shelf === s.id)).map((s) => (
          <section key={s.id} aria-labelledby={`shelf-${s.id}`}>
            <div class="shelf-head">
              <h3 id={`shelf-${s.id}`}>{s.label}</h3>
              <p class="muted">{s.line}</p>
            </div>
            <ul class="ideas">
              {shown.filter((i) => i.shelf === s.id).map((i) => (
                <li key={i.slug}>
                  <Link to={`/explore/${i.slug}`}>
                    <Logo slug={i.slug} size={56} />
                    <span><strong>{i.name}</strong><span class="muted">{i.about}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );
}

export function IdeaPage({ slug, me }: { slug: string; me: Me | null }) {
  const { agents, check, joined } = useAgents(!!me);
  const all = useLoad(ideas);
  if (all.error) return <><Back to="/explore" name="Explore" /><Failed error={all.error} /></>;
  if (!all.data) return <Loading />;
  const idea = all.data.find((i) => i.slug === slug);
  if (!idea) return <NotFound to="/explore" name="Explore" />;
  const shelf = SHELVES.find((s) => s.id === idea.shelf)!;
  return (
    <>
      <Back to="/explore" name="Explore" />
      <div class="apphead">
        <Logo slug={idea.slug} size={72} />
        <div>
          <Heading title={idea.name} />
          <p class="muted">{idea.about}</p>
        </div>
      </div>
      <p class="muted"><strong>{shelf.label}.</strong> {shelf.line}</p>
      <section class="card" aria-labelledby="gets">
        <h2 id="gets">What you get</h2>
        <ul class="checks">{idea.gets.map((g) => <li key={g}>{g}</li>)}</ul>
      </section>
      <p class="muted" role="status">{joined}</p>
      {agents === null ? (
        <AgentsUnknown check={check} />
      ) : agents === undefined ? (
        <Loading />
      ) : agents.length === 0 && me ? (
        <>
          <p class="muted">Connect an agent once, then come back to make this app yours.</p>
          <ConnectCard me={me} primary />
        </>
      ) : agents.length === 0 ? (
        <section class="card" aria-labelledby="connect-first">
          <h2 id="connect-first">Sign in to make this app yours</h2>
          <p><Link to="/signin" class="button action">Sign in</Link></p>
        </section>
      ) : (
        <>
          <div class="long">
            <Ask id="idea" label="Make it yours" title="Make it yours" agents={agents} initial={idea.ask} wide />
          </div>
          <p class="muted center-link">Change anything before you ask, and ask for changes any time after.</p>
        </>
      )}
    </>
  );
}
