import { AuthorizationError, CimdFetchError, type ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { html, raw } from 'hono/html';
import type { Context } from 'hono';
// The package ships its browser build only as a UMD file outside its export map, hence the path.
import webauthnBrowser from '../../node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js?raw';
import { approvals } from '../core/approvals';
import { SESSION_COOKIE, auth, requestOrigin, sha256Hex } from '../core/auth';
import { GATE_LABELS, SCRIPT_ASKS } from '../headline';
import type { AgentProps } from './grants';
import { oauthApi } from './routes';

type C = Context<{ Bindings: Env }>;

// The consent page at /oauth/authorize. Server-rendered; the library owns the request (a single-use handle
// bound to this browser by a cookie), the passkey session says who is answering.
export const consentRoutes = new Hono<{ Bindings: Env }>();

// The library's reasons are written for whoever built the agent, and some repeat what the request itself said (its
// response_type, for one), which anyone can put in a link. So no reason reaches the page: the owner reads a sentence
// of ours, and the reason goes to the log. These are the ones an owner can act on: the request is tied to another
// browser, or was already answered.
const SPENT = new Set([
  'Missing transaction handle',
  'This authorization was not started in this browser; start again',
  'This authorization belongs to a different browser session; start again',
  'This authorization expired or was already used; start again',
]);
consentRoutes.onError((error) => {
  if (error instanceof CimdFetchError) return problem(400, 'This agent could not be verified. Try connecting again from the agent.');
  if (!(error instanceof AuthorizationError)) throw error;
  console.warn(`consent refused: ${error.code}: ${error.description}`);
  return problem(
    400,
    SPENT.has(error.description)
      ? 'This page was opened in another browser or has already been used. Start again from the agent.'
      : 'Handroll could not go on with this connection. Start again from the agent.',
  );
});

consentRoutes.get('/oauth/webauthn.js', (c) => c.body(webauthnBrowser, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }));

/** Ties the form to this session and this request: only a page we rendered for this session can know it. */
const csrfToken = (c: C, handle: string) => sha256Hex(`${getCookie(c, SESSION_COOKIE)}:${handle}`);

// Sumi on washi; vermilion on the sticky bar and the one action (Allow, or Sign in); errors amber. The error's '!'
// gets empty alternative text where the browser knows the syntax, so the alert is read as its message alone.
const STYLE = `
  :root {
    color-scheme: light dark;
    --bg: #f2ede1; --surface: #eae5d9; --surface-hover: #e3ddcf;
    --text: #1d1b19; --muted: #5d5a55; --line: #c7c3b9; --field-line: #857f76;
    --bar-bg: #c23a2b; --on-bar: #f2ede1; --bar-crease: #1d1b19;
    --action: #c23a2b; --on-action: #f2ede1; --action-hover: #a93224;
    --error-bg: #fbefc9; --error-rule: #d4a017; --error-icon: #a87400;
    --radius: 4px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #171513; --surface: #22201d; --surface-hover: #2b2925;
      --text: #efe8d8; --muted: #aea99d; --line: #423f3a; --field-line: #726c63;
      --bar-crease: #171513;
      --action: #ec5a49; --on-action: #171513; --action-hover: #f07a6b;
    }
  }
  *, *::before, *::after { box-sizing: border-box; }
  body { margin: 0; font: 17px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; background: var(--bg); color: var(--text); -webkit-text-size-adjust: 100%; }
  :focus-visible { outline: 3px solid var(--text); outline-offset: 2px; }
  a { color: var(--text); }
  .bar { position: sticky; top: 0; z-index: 2; background: var(--bar-bg); color: var(--on-bar); padding: 6px 16px; }
  .bar-in { max-width: 32rem; margin: 0 auto; display: flex; align-items: center; }
  .brand { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; font-weight: 700; font-size: 1.15rem; }
  .mark { display: block; flex: none; width: 20px; height: 28px; }
  .mark .paper { fill: var(--on-bar); }
  .mark .crease { fill: var(--bar-crease); }
  main { max-width: 32rem; margin: 2rem auto; padding: 0 1rem 3rem; }
  h1 { font-size: 1.6rem; line-height: 1.2; margin: 0 0 0.75rem; }
  p { margin: 0.75rem 0; }
  .note { color: var(--muted); font-size: 0.9rem; }
  .facts { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 1rem; margin: 1rem 0; }
  .facts > :first-child { margin-top: 0; }
  .facts > :last-child { margin-bottom: 0; }
  .facts ul { margin: 0.5rem 0 0.75rem; padding-left: 1.2rem; display: grid; gap: 0.35rem; }
  label { display: block; font-weight: 600; margin: 1.25rem 0 1rem; }
  input[type=text] { display: block; width: 100%; min-height: 48px; padding: 10px 12px; margin-top: 0.35rem; font: inherit; font-weight: 400; background: var(--surface); color: var(--text); border: 2px solid var(--field-line); border-radius: var(--radius); }
  .actions { display: flex; flex-wrap: wrap; gap: 12px; margin: 1.25rem 0 0.75rem; }
  button { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 0 20px; font: inherit; font-weight: 600; border: 2px solid var(--text); border-radius: var(--radius); background: transparent; color: var(--text); cursor: pointer; }
  button:disabled { opacity: 0.55; cursor: default; }
  #allow, #signin { background: var(--action); border-color: var(--action); color: var(--on-action); }
  @media (hover: hover) {
    button:not(#allow, #signin, :disabled):hover { background: var(--surface-hover); }
    #allow:not(:disabled):hover, #signin:not(:disabled):hover { background: var(--action-hover); border-color: var(--action-hover); }
  }
  button:not(:disabled):active { transform: translateY(1px); }
  #out { margin: 0; }
  #out:not(:empty) { display: flex; gap: 10px; align-items: flex-start; margin: 1rem 0; padding: 10px 12px; border-left: 4px solid var(--error-rule); border-radius: var(--radius); background: var(--error-bg); color: #1d1b19; font-weight: 600; }
  #out:not(:empty)::before { content: '!'; content: '!' / ''; flex: none; display: grid; place-items: center; width: 1.4em; height: 1.4em; margin-top: 0.05em; border-radius: 50%; background: var(--error-icon); color: var(--error-bg); font-weight: 800; line-height: 1; }
`;

// The folded-h mark, the same polygons as web/src/mark.tsx draws: a change to the mark is made in every copy.
const MARK = html`<svg class="mark" viewBox="16 10 32 44" aria-hidden="true">
  <polygon class="crease" points="16,47 26,32.6 16,54" />
  <polygon class="crease" points="36.3,34 41,24 38,34" />
  <polygon class="crease" points="38,34 48,34 38,39" />
  <polygon class="paper" points="16,10 26,10 26,32.6 16,47" />
  <polygon class="paper" points="16,54 27,54 41,24 30,24" />
  <polygon class="paper" points="41,24 48,34 38,34" />
  <polygon class="paper" points="38,39 48,34 48,54 38,54" />
</svg>`;

// What went wrong, in a sentence of ours, for both scripts below. Handroll's own refusals already say what to do next. A
// request that got no answer is the connection, not the passkey. The browser's and the library's wording, for a
// cancelled prompt or a passkey it could not use, is not for this page. A refusal within a second of asking (`asked`)
// means no prompt was shown, as inside another app's browser, which may not use passkeys. A SecurityError is the address.
const SAY = `
  const reach = (path, init) => fetch(path, init).catch(() => { throw Object.assign(new Error(), { name: 'Offline' }); });
  const refused = (text) => Object.assign(new Error(text), { name: 'Refused' });
  const say = (error, asked) => {
    const name = error && error.name;
    return name === 'Refused' ? error.message
      : name === 'Offline' ? 'Could not reach Handroll. Check your connection and try again.'
      : name === 'NotAllowedError' && Date.now() - asked < 1000 ? 'No passkey prompt opened. If this page is inside another app, open it in Safari or Chrome and try again.'
      : name === 'NotAllowedError' ? 'That was cancelled. Try again when you are ready.'
      : name === 'SecurityError' ? 'Passkeys do not work at this address. Start again from the agent, connected with the address in Settings.'
      : 'Your passkey could not be used here. Try again, or start again from the agent.';
  };
`;

// Allow is a second passkey touch, not a click: a signed-in tab left open, or a session cookie in the wrong hands,
// must not be enough to hand an agent everything. Deny stays a plain submit.
// Disabling the focused button while the passkey prompt is open drops focus to the page, so a failure hands focus back.
const ALLOW = `
  const form = document.getElementById('form');
  const button = document.getElementById('allow');
  const out = document.getElementById('out');
  // Enter in the name field would submit the form with its default button, Deny. It moves on to Allow instead.
  // An Enter that confirms an input method's text is left alone; Safari sends it after compositionend, as keyCode 229.
  form.elements.namedItem('name').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    button.focus();
  });
  const again = (text) => {
    button.disabled = false;
    button.focus();
    out.textContent = text;
  };
  button.addEventListener('click', async () => {
    out.textContent = '';
    button.disabled = true;
    let asked = 0; // a refusal within a second of asking means no prompt was shown, as inside another app's browser
    try {
      const answer = await reach('/oauth/consent/options', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle: form.elements.handle.value, csrf: form.elements.csrf.value }),
      });
      // A refusal from Handroll (401 or 403) already says what to do next; a fault does not, and its words are the server's.
      if (!answer.ok) return again(answer.status < 500 ? await answer.text() : 'Something went wrong. Try again.');
      const { challenge_id, options } = await answer.json();
      asked = Date.now();
      const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options });
      form.elements.challenge_id.value = challenge_id;
      form.elements.assertion.value = JSON.stringify(response);
      const decision = document.createElement('input');
      Object.assign(decision, { type: 'hidden', name: 'decision', value: 'allow' });
      form.append(decision);
      form.submit();
    } catch (error) {
      again(say(error, asked));
    }
  });
`;

const SIGN_IN = `
  document.getElementById('signin').addEventListener('click', async () => {
    const out = document.getElementById('out');
    const button = document.getElementById('signin');
    out.textContent = '';
    button.disabled = true;
    const post = (path, body) => reach(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let asked = 0;
    try {
      const answer = await post('/auth/login/options', {});
      // A refusal from Handroll (too many tries, say) carries its own sentence.
      if (!answer.ok) {
        const reply = await answer.json().catch(() => null);
        throw refused((reply && reply.error && reply.error.message) || 'Something went wrong. Try again.');
      }
      const { challenge_id, options } = await answer.json();
      asked = Date.now();
      const response = await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options });
      // So does a refusal of the passkey: one this Handroll does not know cannot work if tried again.
      const done = await post('/auth/login/verify', { challenge_id, response });
      if (!done.ok) {
        const reply = await done.json().catch(() => null);
        throw refused((reply && reply.error && reply.error.message) || 'That passkey was not accepted. Try again.');
      }
      location.reload();
    } catch (error) {
      button.disabled = false;
      button.focus();
      out.textContent = say(error, asked);
    }
  });
`;

/** A Handroll page: the bar over `main`, with this response's own style. */
const shell = (nonce: string, title: string, main: unknown) =>
  html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" content="#c23a2b" />
        <title>${title}</title>
        <style nonce="${nonce}">
          ${raw(STYLE)}
        </style>
      </head>
      <body>
        <header class="bar">
          <div class="bar-in">
            <span class="brand">${MARK}Handroll</span>
          </div>
        </header>
        <main>${main}</main>
      </body>
    </html>`;

/** The consent page and its failure pages, under a CSP that admits only this response's own style and scripts. */
function respond(headers: Headers, nonce: string, title: string, main: unknown, status = 200) {
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  // Not no-referrer: under it Chromium posts the form with `Origin: null`, which the same-origin check refuses.
  headers.set('Referrer-Policy', 'same-origin');
  return new Response(shell(nonce, title, main).toString(), { status, headers });
}

/** A step of the flow that failed, on the same branded page, saying what to do next in a sentence of ours. */
function problem(status: number, text: string) {
  const main = html`<h1>That did not work</h1>
    <p>${text}</p>`;
  return respond(new Headers(), crypto.randomUUID(), 'That did not work', main, status);
}

/**
 * The consent page, or the passkey sign-in in front of it when `form` is null. `asks` is what the agent will have
 * to ask the owner first, from the owner's approval rules as they are now.
 */
function page(details: ConsentDescription, headers: Headers, form: { handle: string; csrf: string; asks: string[] } | null) {
  const nonce = crypto.randomUUID();
  // hono/html escapes every interpolated value; the client's name and redirect host are the client's own claims.
  const who = html`<strong id="client">${details.clientName}</strong>`;
  // A client that names itself with a metadata document is known by the domain that document is on. A registered
  // client is known only by what it says of itself.
  const from = details.clientDomain
    ? html`It is published by <strong id="domain">${details.clientDomain}</strong>.`
    : html`The name is what the agent calls itself; Handroll has not verified it.`;
  const body = form
    ? html`<h1>Connect ${who} to Handroll?</h1>
        <p class="note">${from} It will send you back to <strong id="redirect">${details.redirectHost}</strong>.</p>
        ${details.redirectIsLoopback
          ? html`<p class="note" id="local"><strong>That is an app on this computer.</strong> Any program on it could be the one asking, whatever name it gives. Go on only if you just started connecting an agent here.</p>`
          : ''}
        <div class="facts">
          <p><strong>It can</strong> read and change everything you keep in Handroll, and build apps.</p>
          <p><strong>It asks you first before:</strong></p>
          <ul id="asks">
            ${form.asks.map((ask) => html`<li>${ask}</li>`)}
          </ul>
          <p>
            You can revoke its access anytime in Settings, under <strong>Who builds your apps</strong>. You choose what it asks about in Settings, under
            <strong>For builders</strong>.
          </p>
        </div>
        <form method="post" action="/oauth/authorize" id="form">
          <input type="hidden" name="handle" value="${form.handle}" />
          <input type="hidden" name="csrf" value="${form.csrf}" />
          <input type="hidden" name="challenge_id" value="" />
          <input type="hidden" name="assertion" value="" />
          <label>Name this agent <input type="text" name="name" maxlength="60" enterkeyhint="done" value="${details.clientName}" /></label>
          <div class="actions">
            <button type="button" id="allow">Allow</button>
            <button name="decision" value="deny" id="deny">Deny</button>
          </div>
        </form>
        <p class="note">Allow asks for your passkey again.</p>
        <p id="out" role="alert"></p>
        <script nonce="${nonce}" src="/oauth/webauthn.js"></script>
        <script nonce="${nonce}">
          ${raw(SAY + ALLOW)}
        </script>`
    : html`<h1>Sign in to connect ${who}</h1>
        <p>An agent is asking to connect to your Handroll. Sign in with your passkey to decide.</p>
        <div class="actions">
          <button type="button" id="signin">Sign in with passkey</button>
        </div>
        <p id="out" role="alert"></p>
        <script nonce="${nonce}" src="/oauth/webauthn.js"></script>
        <script nonce="${nonce}">
          ${raw(SAY + SIGN_IN)}
        </script>`;
  return respond(headers, nonce, 'Connect an agent to Handroll', body);
}

consentRoutes.get('/oauth/authorize', async (c) => {
  const api = oauthApi(c.env);
  const request = await api.parseAuthRequest(c.req.raw);
  const details = await api.describeConsent(request);
  const session = await auth.session(c.env, c.req.raw);
  if (!session) return page(details, new Headers(), null);
  const consent = await api.beginConsent(request);
  // What waits is the owner's own approval rules; a script gaining anything always waits, whatever they say.
  const gates = await approvals.gates(c.env, session.owner);
  const asks = [...GATE_LABELS.filter(([gate]) => gates[gate]).map(([, label]) => label), SCRIPT_ASKS];
  return page(details, consent.headers, { handle: consent.handle, csrf: await csrfToken(c, consent.handle), asks });
});

// The challenge for the passkey touch behind Allow, bound to this consent request and this session's form.
consentRoutes.post('/oauth/consent/options', async (c) => {
  if (c.req.header('origin') !== requestOrigin(c.req.raw)) return c.text('Handroll refused a request from another site. Start again from the agent.', 403);
  const session = await auth.session(c.env, c.req.raw);
  if (!session) return c.text('You were signed out. Reload this page to sign in again.', 401);
  const body = await c.req.json<{ handle?: unknown; csrf?: unknown }>().catch(() => ({}) as { handle?: unknown; csrf?: unknown });
  const handle = String(body.handle ?? '');
  if (!handle || body.csrf !== (await csrfToken(c, handle))) return c.text('This form is not from your session. Start again from the agent.', 403);
  const { challengeId, options } = await auth.assertionOptions(c.env, consentPurpose(handle), session.owner);
  return c.json({ challenge_id: challengeId, options });
});

const consentPurpose = (handle: string) => `consent:${handle}`;

consentRoutes.post('/oauth/authorize', async (c) => {
  if (c.req.header('origin') !== requestOrigin(c.req.raw)) return problem(403, 'Handroll refused an answer sent from another site. Start again from the agent.');
  const session = await auth.session(c.env, c.req.raw);
  if (!session) return problem(401, 'You were signed out before you answered. Start again from the agent.');
  const form = await c.req.formData();
  const handle = String(form.get('handle') ?? '');
  if (form.get('csrf') !== (await csrfToken(c, handle))) return problem(403, 'This form is not from your session. Start again from the agent.');

  const api = oauthApi(c.env);
  if (form.get('decision') !== 'allow') {
    const denied = await api.denyConsent(c.req.raw, handle);
    return leave(denied.headers, denied.headers.get('Location')!);
  }
  // A fresh passkey touch, for this request, by the owner whose session this is.
  let assertion: unknown = null;
  try {
    assertion = JSON.parse(String(form.get('assertion') ?? 'null'));
  } catch {}
  const proof = await auth.verifyAssertion(c.env, String(form.get('challenge_id') ?? ''), consentPurpose(handle), assertion, requestOrigin(c.req.raw)).catch(() => null);
  if (!proof) return problem(401, 'Allow needs a fresh touch of your passkey. Go back and try again.');
  if (proof.owner !== session.owner) return problem(403, 'That passkey is not yours. Start again from the agent.');
  const approved = await api.approveConsent(c.req.raw, handle, { scope: ['mcp'] });
  const { clientName, redirectHost } = await api.describeConsent(approved.request);
  const agentName = (String(form.get('name') ?? '').trim() || clientName).slice(0, 60);
  // The web app that opens with a first message typed, known by where the browser goes back: never by a name, which
  // the client picks and the owner can change.
  const opens = redirectHost === 'claude.ai' ? 'claude' : redirectHost === 'chatgpt.com' ? 'chatgpt' : null;
  // The agents row, and with it `agentId` in the props, is created when the client redeems the code (routes.ts).
  const { redirectTo } = await api.completeAuthorization({
    request: approved.request,
    userId: session.owner,
    metadata: { agentName },
    scope: ['mcp'],
    props: { owner: session.owner, agentName, opens, redirectUri: approved.request.redirectUri } satisfies AgentProps,
  });
  return leave(approved.headers, redirectTo);
});

/**
 * Sends the browser back to the agent with a page that navigates, not a redirect. Chromium applies the consent
 * page's form-action to every redirect that follows the form, so a redirect would be blocked as soon as the
 * agent's callback forwards to another origin of its own. It is the same Handroll page as the others, for the
 * moment it shows, or for good where the script does not run and the link is the way on.
 */
function leave(headers: Headers, to: string) {
  const nonce = crypto.randomUUID();
  headers.delete('Location');
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`);
  const main = html`<h1>Returning to your agent</h1>
    <p><a id="continue" href="${to}">Continue to your agent</a></p>
    <script nonce="${nonce}">
      location.replace(document.getElementById('continue').href);
    </script>`;
  return new Response(shell(nonce, 'Returning to your agent', main).toString(), { headers });
}
