import { useEffect, useState } from 'preact/hooks';

// A deploy changes the hashed file names the page links. When the page on the server names different
// files from the ones this tab is running, a newer build is out; the user reloads into it when they choose.

const HOUR = 60 * 60 * 1000;

/** The hashed scripts and stylesheets a page links, as one string. */
const build = (doc: Document) =>
  [...doc.querySelectorAll('script[src], link[rel=stylesheet]')].map((el) => el.getAttribute('src') ?? el.getAttribute('href')).join(' ');

// `/signin` is always the super app's page; `/` is the landing page for a browser without a session.
async function deployedBuild() {
  const res = await fetch('/signin', { cache: 'no-store' });
  if (!res.ok || !res.headers.get('content-type')?.startsWith('text/html')) return null;
  return build(new DOMParser().parseFromString(await res.text(), 'text/html'));
}

export function UpdateNotice() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD || ready) return; // in dev, Vite reloads the page itself
    const running = build(document);
    const check = () => {
      if (document.visibilityState === 'visible') deployedBuild().then((b) => b && b !== running && setReady(true), () => {});
    };
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, HOUR);
    return () => {
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [ready]);
  if (!ready) return null;
  return (
    <p class="update">
      <button type="button" onClick={() => location.reload()}>Update ready, tap to reload</button>
    </p>
  );
}
