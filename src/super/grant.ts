import { Hono } from 'hono';
import { html, raw } from 'hono/html';
import { CoreError } from '../contract';
import { auth, requestOrigin, sessionPasskey } from '../core/auth';
import { checkGrant, grantApp, grantCodes } from '../core/grantcodes';
import { overLimit, tooMany } from '../core/ratelimit';

// /grant: an app host with no cookie sends the browser here. The owner confirms, by a live session or a passkey, and
// the browser goes back to the app's own host with a one-time code. The code is worth nothing without the
// `__Host-grant` cookie of the browser that started, and it only ever travels to the host built from the app's slug
// and its owner's username.
export const grantRoutes = new Hono<{ Bindings: Env }>();

grantRoutes.onError((error, c) => {
  if (error instanceof CoreError) return c.json(error.toJSON(), error.status);
  throw error;
});

const STYLE = `
  :root {
    color-scheme: light dark;
    --bg: #f2ede1; --text: #1d1b19; --muted: #5d5a55;
    --bar-bg: #c23a2b; --on-bar: #f2ede1;
    --action: #c23a2b; --on-action: #f2ede1; --action-hover: #a93224;
    --error-bg: #fbefc9; --error-rule: #d4a017; --error-icon: #a87400;
    --radius: 4px;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #171513; --text: #efe8d8; --muted: #aea99d; --action: #ec5a49; --on-action: #171513; --action-hover: #f07a6b; }
  }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; font: 17px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; background: var(--bg); color: var(--text); -webkit-text-size-adjust: 100%; }
  :focus-visible { outline: 3px solid var(--text); outline-offset: 2px; }
  .bar { background: var(--bar-bg); color: var(--on-bar); padding: 6px 16px; }
  .bar-in { max-width: 26rem; margin: 0 auto; min-height: 44px; display: flex; align-items: center; font-weight: 700; font-size: 1.15rem; }
  main { max-width: 26rem; margin: 2rem auto; padding: 0 1rem 3rem; text-align: center; }
  main > img { width: 96px; height: 96px; border-radius: 14%; display: block; margin: 0 auto 1.25rem; }
  h1 { font-size: 1.6rem; line-height: 1.2; margin: 0 0 0.75rem; }
  .note { color: var(--muted); font-size: 0.95rem; }
  button { min-height: 48px; padding: 0 20px; font: inherit; font-weight: 600; border: 2px solid var(--action); border-radius: var(--radius); background: var(--action); color: var(--on-action); cursor: pointer; }
  button:disabled { opacity: 0.55; cursor: default; }
  @media (hover: hover) { button:not(:disabled):hover { background: var(--action-hover); border-color: var(--action-hover); } }
  button:not(:disabled):active { transform: translateY(1px); }
  #out:not(:empty) { display: flex; gap: 10px; align-items: flex-start; margin: 1rem 0; padding: 10px 12px; text-align: left; border-left: 4px solid var(--error-rule); border-radius: var(--radius); background: var(--error-bg); color: #1d1b19; font-weight: 600; }
  #out:not(:empty)::before { content: '!'; content: '!' / ''; flex: none; display: grid; place-items: center; width: 1.4em; height: 1.4em; margin-top: 0.05em; border-radius: 50%; background: var(--error-icon); color: var(--error-bg); font-weight: 800; line-height: 1; }
`;

// The button carries the request in data attributes, so nothing the caller sent is ever read as script.
const CONFIRM = `
  const button = document.getElementById('confirm');
  const out = document.getElementById('out');
  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { throw Object.assign(new Error(), { name: 'Offline' }); });
  const refused = async (res, text) => { const reply = await res.json().catch(() => null); return Object.assign(new Error((reply && reply.error && reply.error.message) || text), { name: 'Refused' }); };
  button.addEventListener('click', async () => {
    const { app, state, path } = button.dataset;
    out.textContent = '';
    button.disabled = true;
    let asked = 0;
    try {
      const options = await post('/grant/options', { app, state });
      if (!options.ok) throw await refused(options, 'Something went wrong. Try again.');
      const { challenge_id, options: optionsJSON } = await options.json();
      asked = Date.now();
      const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON });
      const done = await post('/grant/verify', { challenge_id, response, app, state, path });
      if (!done.ok) throw await refused(done, 'That passkey was not accepted. Try again.');
      location.replace((await done.json()).location);
    } catch (error) {
      const name = error && error.name;
      out.textContent = name === 'Refused' ? error.message
        : name === 'Offline' ? 'Could not reach Handroll. Check your connection and try again.'
        : name === 'NotAllowedError' && Date.now() - asked < 1000 ? 'No passkey prompt opened. If this page is inside another app, open it in Safari or Chrome and try again.'
        : name === 'NotAllowedError' ? 'That was cancelled. Try again when you are ready.'
        : 'Your passkey could not be used here. Try again.';
      button.disabled = false;
      button.focus();
    }
  });
`;

/** The page under its own policy: this response's style and scripts, and images from here and the app's own host. */
function respond(nonce: string, title: string, main: unknown, status: 200 | 400 | 403 | 404, appOrigin = '') {
  const body = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#c23a2b">
<title>${title}</title>
<style nonce="${nonce}">${raw(STYLE)}</style>
</head>
<body><header class="bar"><div class="bar-in">Handroll</div></header><main>${main}</main></body>
</html>`;
  return new Response(body.toString(), {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self'${appOrigin ? ` ${appOrigin}` : ''}; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
      'Cache-Control': 'no-store',
      // Not no-referrer: under it a same-origin POST carries `Origin: null`, which the same-origin check refuses.
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Opener-Policy': 'same-origin',
    },
  });
}

const problem = (status: 400 | 403 | 404, text: string) => respond(crypto.randomUUID(), 'Handroll', html`<h1>That did not work</h1><p>${text}</p>`, status);

const purpose = (appId: string, stateHash: string) => `grant:${appId}:${stateHash}`;
const actorName = (app: { name: string }) => `${app.name} app`;

grantRoutes.get('/grant', async (c) => {
  const { app: appId, state, path } = c.req.query();
  const app = await grantApp(c.env, appId);
  if (!app) return problem(404, 'No app here.');
  try {
    checkGrant(state, path);
  } catch {
    return problem(400, 'That link is not right. Open the app again.');
  }
  const session = await auth.session(c.env, c.req.raw);
  if (session) {
    // The owner is signed in here: the code goes out at once, to the app's own host only.
    if (session.owner !== app.owner) return problem(403, 'This app belongs to another Handroll account.');
    const who = { owner: session.owner, id: (await sessionPasskey(c.env, c.req.raw)) ?? session.owner, name: actorName(app) };
    return new Response(null, { status: 302, headers: { Location: await grantCodes.issue(c.env, who, app.id, state, path), 'Cache-Control': 'no-store' } });
  }
  const nonce = crypto.randomUUID();
  const main = html`<img src="${app.origin}/icon.svg" alt="">
<h1>Open ${app.name} on this device</h1>
<p class="note">It will use only the records you approved for it in Handroll.</p>
<p><button id="confirm" type="button" data-app="${app.id}" data-state="${state}" data-path="${path}">Confirm with passkey</button></p>
<p id="out" role="alert"></p>
<script nonce="${nonce}" src="/oauth/webauthn.js"></script>
<script nonce="${nonce}">${raw(CONFIRM)}</script>`;
  return respond(nonce, `Open ${app.name}`, main, 200, app.origin);
});

const sameOrigin = (req: Request) => {
  if (req.headers.get('origin') !== requestOrigin(req)) throw new CoreError(403, 'forbidden', 'Cross-site request refused');
};

grantRoutes.post('/grant/options', async (c) => {
  sameOrigin(c.req.raw);
  if (await overLimit(c.env, c.req.raw, 'auth')) return tooMany();
  const { app: appId, state } = await c.req.json<{ app?: unknown; state?: unknown }>().catch(() => ({}) as Record<string, undefined>);
  const app = await grantApp(c.env, appId);
  if (!app || typeof state !== 'string') throw new CoreError(404, 'not_found', 'No app here');
  // No owner named: the browser offers every passkey it holds here, and one of another account is refused at verify.
  const { challengeId, options } = await auth.assertionOptions(c.env, purpose(app.id, state));
  return c.json({ challenge_id: challengeId, options });
});

grantRoutes.post('/grant/verify', async (c) => {
  sameOrigin(c.req.raw);
  const body = await c.req.json<{ challenge_id?: unknown; response?: unknown; app?: unknown; state?: unknown; path?: unknown }>().catch(() => ({}) as Record<string, undefined>);
  const app = await grantApp(c.env, body.app);
  if (!app) throw new CoreError(404, 'not_found', 'No app here');
  const state = String(body.state);
  const proof = await auth.verifyAssertion(c.env, String(body.challenge_id), purpose(app.id, state), body.response, requestOrigin(c.req.raw));
  const location = await grantCodes.issue(c.env, { owner: proof.owner, id: proof.passkeyId, name: actorName(app) }, app.id, state, String(body.path));
  return c.json({ location });
});
