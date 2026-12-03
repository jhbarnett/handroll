import { html, raw } from 'hono/html';

// The platform's own pages on an app host. Each gets the app CSP; `nonce` is that response's nonce.
type App = { name: string; accent: string };

/** `--accent` and `--on-accent`: black or white, whichever reads better on the accent (WCAG relative luminance). */
export function accentVars(accent: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return `--accent:${accent};--on-accent:${(l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000' : '#fff'}`;
}

// The folded-h mark, the same polygons as web/src/mark.tsx draws: a change to the mark is made in every copy.
const BRAND_FOOT = html`<footer class="brand-foot"><svg class="mark" viewBox="16 10 32 44" aria-hidden="true"><polygon class="crease" points="16,47 26,32.6 16,54"/><polygon class="crease" points="36.3,34 41,24 38,34"/><polygon class="crease" points="38,34 48,34 38,39"/><polygon class="paper" points="16,10 26,10 26,32.6 16,47"/><polygon class="paper" points="16,54 27,54 41,24 30,24"/><polygon class="paper" points="41,24 48,34 38,34"/><polygon class="paper" points="38,39 48,34 48,54 38,54"/></svg><span>Handroll</span></footer>`;

// Handroll's own 4px corners, and the app's icon drawn at 60% on its accent tile with the 14% corner, as the super app shows it.
const shell = (nonce: string, app: Pick<App, 'name' | 'accent'>, title: string, body: unknown, head: unknown = '', foot: unknown = '') => html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="${app.accent}">
<title>${title}</title>
<link rel="stylesheet" href="/_handroll/base.css">
<style nonce="${nonce}">
:root { ${raw(accentVars(app.accent))}; --radius: 4px; }
main { max-width: 26rem; margin: 2rem auto; text-align: center; }
main > img { width: 96px; height: 96px; padding: 19px; border-radius: 14%; background: var(--accent); display: block; margin: 0 auto 1.25rem; }
button.primary { min-height: 48px; padding: 0 20px; }
.status { min-height: 1.5em; }
.hint { font-size: 0.95rem; }
.brand-foot { max-width: 26rem; margin: 2.5rem auto 0; display: flex; align-items: center; justify-content: center; gap: 7px; color: var(--muted); font-size: 0.85rem; font-weight: 600; }
.brand-foot .mark { width: 13px; height: 18px; flex: none; }
.brand-foot .mark .paper { fill: var(--fg); }
.brand-foot .mark .crease { fill: #c23a2b; }
@media (prefers-color-scheme: dark) { .brand-foot .mark .crease { fill: #ec5a49; } }
</style>
${head}
</head>
<body><main>${body}</main>${foot}</body>
</html>`;

/**
 * The grant that could not finish: its code was used, expired, or is not for this browser. Anyone can load it, so it
 * says no more than the manifest and icon already do. Opening `/` again starts a fresh grant.
 */
export const grantExpiredPage = (nonce: string, app: App, text: string) =>
  shell(
    nonce,
    app,
    `Open ${app.name}`,
    html`<img src="/icon.svg" alt="">
<h1>Open ${app.name}</h1>
<p>${text}</p>
<p><a href="/">Open ${app.name}</a></p>`,
    '',
    BRAND_FOOT,
  );

// The pictures on /install: drawn, not photographed, so they follow the light and dark schemes and the app's accent.
// Each is a copy of what the browser shows, with the one thing to tap marked `hit`.
const SHARE_ICON = html`<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M6 11H5v9h14v-9h-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ADD_ICON = html`<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8.5v7M8.5 12h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
// The arrow that points at the browser's own menu button, outside the page.
const ARROW = html`<div id="point" class="point" aria-hidden="true" hidden><svg viewBox="0 0 48 64"><path d="M24 60V10M6 28 24 8l18 20" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`;

const ANDROID_STEPS = html`<ol id="android-steps" class="steps" data-os="android">
<li><p>Tap <strong>⋮</strong> at the top right of the screen.</p>
<div class="pic bar" aria-hidden="true"><span>✕</span><span class="grow">Install</span><span class="hit dots">⋮</span></div></li>
<li><p>Tap <strong>Install and create shortcut</strong>.</p>
<div class="pic menu" aria-hidden="true"><span>Open in Chrome browser</span><span>Share…</span><span>Find in page</span><span class="hit">Install and create shortcut</span><span>Translate…</span></div>
<p class="hint muted">An older Chrome calls it <strong>Install app</strong>.</p></li>
<li><p>Tap <strong>Install</strong>.</p>
<div class="pic menu" aria-hidden="true"><span class="hit">Install</span><span>Create shortcut</span></div></li>
</ol>`;

const IOS_STEPS = html`<ol class="steps" data-os="ios">
<li><p>Tap <strong>Share</strong> in Safari’s toolbar. If it is not there, tap <strong>⋯</strong> first.</p>
<div class="pic bar" aria-hidden="true"><span>‹</span><span>›</span><span class="hit">${SHARE_ICON}</span><span>⋯</span></div></li>
<li><p>Scroll down and tap <strong>Add to Home Screen</strong>.</p>
<div class="pic menu" aria-hidden="true"><span>Copy</span><span>Add Bookmark</span><span class="hit">Add to Home Screen${ADD_ICON}</span><span>Find on Page</span></div></li>
<li><p>Tap <strong>Add</strong>.</p></li>
</ol>`;

/** `/install`: Chrome's install prompt where it fires, and the steps by hand, in pictures, where it does not. */
export const installPage = (nonce: string, app: App) =>
  shell(
    nonce,
    app,
    `Install ${app.name}`,
    html`<img src="/icon.svg" alt="">
<h1>Install ${app.name}</h1>
<p>Put ${app.name} on your home screen. It opens on its own, full screen, and works without a signal.</p>
<button id="install" class="primary" type="button" hidden>Install ${app.name}</button>
<p id="status" class="status" role="status"></p>
${ANDROID_STEPS}
<p id="in-app" class="hint muted" data-os="android">No such entry in the menu? This page opened inside another app. <a id="chrome">Open it in Chrome</a>.</p>
${IOS_STEPS}
<p class="hint muted" data-os="ios">No <strong>Add to Home Screen</strong> in the list? This page opened inside another app: open it in Safari first.</p>
<p class="hint muted" data-os="other">On a computer, use the install icon in the address bar of Chrome or Edge. On a phone, open this page there.</p>
<p><a href="/">Open ${app.name} here instead</a></p>
${ARROW}`,
    html`<link rel="manifest" href="/manifest.webmanifest">
<style nonce="${nonce}">
.steps { list-style: none; margin: 1.5rem 0 0; padding: 0; counter-reset: step; text-align: left; }
.steps > li { counter-increment: step; position: relative; margin-bottom: 1.75rem; }
.steps > li > p:first-child { margin: 0 0 0.75rem; padding: 0.3rem 0 0 3rem; min-height: 2.25rem; font-size: 1.2rem; line-height: 1.3; }
.steps > li::before { content: counter(step); position: absolute; left: 0; top: 0; width: 2.25rem; height: 2.25rem; border-radius: 50%; background: var(--fg); color: var(--bg); font-size: 1.2rem; font-weight: 700; display: grid; place-items: center; }
.pic { border: 1px solid var(--line); border-radius: 16px; background: var(--surface); font-size: 1.1rem; overflow: hidden; }
.pic > span { color: var(--muted); }
.pic.bar { display: flex; align-items: center; gap: 0.5rem; padding: 0.5rem 0.75rem; }
.pic.bar > span { min-width: 2.75rem; height: 2.75rem; display: grid; place-items: center; font-size: 1.5rem; }
.pic.bar > .grow { flex: 1; justify-items: start; font-size: 1.1rem; }
.pic.bar:not(:has(.grow)) { justify-content: space-around; }
.pic.menu { display: grid; padding: 0.5rem; }
.pic.menu > span { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.7rem 0.9rem; }
.pic > .hit { background: var(--accent); color: var(--on-accent); font-weight: 700; border-radius: 10px; outline: 3px solid var(--fg); outline-offset: 2px; }
.pic.bar > .hit { border-radius: 50%; }
.glyph { width: 1.6rem; height: 1.6rem; flex: none; }
.point { position: fixed; top: 6px; right: 12px; width: 44px; height: 60px; color: var(--accent); filter: drop-shadow(0 0 2px var(--bg)) drop-shadow(0 0 2px var(--bg)); pointer-events: none; animation: point 1s ease-in-out infinite alternate; }
@keyframes point { to { transform: translateY(12px); } }
@media (prefers-reduced-motion: reduce) { .point { animation: none; } }
</style>
<script type="module" src="/_handroll/client.js" nonce="${nonce}"></script>
<script type="module" nonce="${nonce}">
const button = document.getElementById('install');
const status = document.getElementById('status');
let prompt;
// Only this device's steps are shown. An iPad says it is a Mac, so touch points tell them apart.
const os = /Android/.test(navigator.userAgent) ? 'android' : /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'ios' : 'other';
for (const el of document.querySelectorAll('[data-os]')) el.hidden = el.dataset.os !== os;
// On Android the steps by hand, and the arrow at the browser's ⋮ button, show whenever there is no prompt to offer:
// an in-app browser (a Chrome custom tab, as an installed app opens other sites) never fires one, though its menu installs.
const byHand = [document.getElementById('android-steps'), document.getElementById('in-app'), document.getElementById('point')];
let installed = matchMedia('(display-mode: standalone)').matches;
const show = () => {
  button.hidden = !prompt;
  for (const el of byHand) el.hidden = os !== 'android' || installed || !!prompt;
};
document.getElementById('chrome').href = 'intent://' + location.host + '/install#Intent;scheme=' + location.protocol.slice(0, -1) + ';package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(location.origin + '/install') + ';end';
show();
// The manifest names the app as its own related application, so Chrome can say whether it is installed already.
navigator.getInstalledRelatedApps?.().then((related) => {
  if (!related.length) return;
  installed = true;
  status.textContent = 'Already installed. Open it from your home screen.';
  show();
}).catch(() => {});
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; status.textContent = ''; show(); });
// Chrome's prompt can be shown once. After a choice the button goes until Chrome offers a new prompt, which it may never do;
// tapping a used prompt again throws and does nothing. A prompt turned down leaves the steps by hand.
button.addEventListener('click', async () => {
  const used = prompt;
  prompt = null;
  show();
  if (!used) return;
  used.prompt();
  const { outcome } = await used.userChoice;
  if (outcome !== 'accepted') status.textContent = os === 'android' ? 'Not installed. You can still install it from the menu:' : 'Not installed. You can still use the install icon in the address bar.';
});
addEventListener('appinstalled', () => { prompt = null; installed = true; status.textContent = 'Installed. Open it from your home screen.'; show(); });
</script>`,
    BRAND_FOOT,
  );

export const messagePage = (nonce: string, app: Pick<App, 'name' | 'accent'>, title: string, text: string) =>
  shell(nonce, app, title, html`<h1>${title}</h1><p>${text}</p>`, '', BRAND_FOOT);
