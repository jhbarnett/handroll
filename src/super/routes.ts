import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { SESSION_COOKIE } from '../core/auth';
import { api } from './api';
import { authRoutes } from './auth';
import { grantRoutes } from './grant';
import { landingRequest, landingRoutes } from './landing';
import { superHost } from '../host';

// The super host (SUPER_HOST): super app API and the built super app's static files.
export const superRoutes = new Hono<{ Bindings: Env }>();

superRoutes.get('/healthz', (c) => c.json({ ok: true, env: superHost(c.env), commit: c.env.COMMIT }));

superRoutes.route('/auth', authRoutes);
superRoutes.route('/s', api);
superRoutes.route('/', grantRoutes);
superRoutes.route('/', landingRoutes);
// An unknown API path is a 404, never the app's page.
const noPage = (c: Context) => c.json({ error: { code: 'not_found', message: 'No such page' } }, 404);
// Every /auth route is a POST, so any other method there is a 405, never the app's page.
superRoutes.all('/auth/*', (c) => (c.req.method === 'POST' ? noPage(c) : c.json({ error: { code: 'method_not_allowed', message: 'Use POST' } }, 405, { Allow: 'POST' })));
superRoutes.all('/s/*', noPage);

// Paths the Android app must never take over: the passkey and OAuth consent pages, the agent endpoints, sign-in, and
// these well-known files themselves. They stay in the browser, where the passkey and the agent's redirect work.
const NOT_IN_APP = ['/grant', '/grant/*', '/oauth/*', '/mcp', '/mcp/*', '/auth/*', '/.well-known/*'];

// Digital Asset Links for the Android (Trusted Web Activity) build of the super app. With no package or fingerprint
// configured, a self-hosted Handroll has no Android app, so there is nothing to claim.
superRoutes.get('/.well-known/assetlinks.json', (c) => {
  const fingerprints = c.env.TWA_SHA256_FINGERPRINTS.split(',').map((f) => f.trim()).filter(Boolean);
  if (!c.env.TWA_PACKAGE || !fingerprints.length) return c.notFound();
  const handleAll = 'delegate_permission/common.handle_all_urls';
  const statement = {
    relation: [handleAll, 'delegate_permission/common.get_login_creds'],
    target: { namespace: 'android_app', package_name: c.env.TWA_PACKAGE, sha256_cert_fingerprints: fingerprints },
    // Android 15+ reads these rules in order, first match wins; anything left over must be allowed by the last one.
    relation_extensions: { [handleAll]: { dynamic_app_link_components: [...NOT_IN_APP.map((path) => ({ '/': path, exclude: true })), { '/': '*' }] } },
  };
  return new Response(JSON.stringify([statement]), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
  });
});

// The built manifest, plus the Play listing once there is an Android app, so a browser can offer it instead.
superRoutes.get('/manifest.webmanifest', async (c) => {
  // A plain GET for the file, whatever was asked: a HEAD or a conditional request would bring back no body to read.
  const manifest = await (await c.env.ASSETS.fetch(new Request(c.req.url))).json<Record<string, unknown>>();
  const pkg = c.env.TWA_PACKAGE;
  if (pkg) {
    manifest.related_applications = [{ platform: 'play', url: `https://play.google.com/store/apps/details?id=${pkg}`, id: pkg }];
    if (c.env.TWA_PREFER_PLAY === 'true') manifest.prefer_related_applications = true;
  }
  return new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' } });
});

// Self only, nothing inline. Icons arrive through <img> from our own origin, so img-src needs no more.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

// The landing page uses none of these, so it asks for none of them.
const LANDING_PERMISSIONS = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

superRoutes.all('*', async (c) => {
  // Whether the cookie is still a live session doesn't matter here: a stale one gets the super app's sign-in screen.
  const landing = landingRequest(c.req.raw, Boolean(getCookie(c, SESSION_COOKIE)));
  const res = await c.env.ASSETS.fetch(landing ?? c.req.raw);
  const out = new Response(res.body, res);
  out.headers.set('X-Content-Type-Options', 'nosniff'); // every file, not only pages: a stylesheet or image is never sniffed into a script
  if (out.headers.get('content-type')?.startsWith('text/html')) {
    out.headers.set('Content-Security-Policy', CSP);
    // The page names hashed files, so it must be fresh. Not no-cache: Chrome on Android shows a stored copy unchecked
    // when it brings an installed app back, which kept "Update ready" coming back after the tap reloaded.
    out.headers.set('Cache-Control', 'no-store');
    out.headers.set('Referrer-Policy', 'no-referrer');
    // The landing page keeps no window it did not open, and no other site's window keeps it. The super app's own pages
    // go without this: an agent's OAuth popup passes through /signin, and it would cut the popup off from the agent.
    if (landing) {
      out.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      out.headers.set('Permissions-Policy', LANDING_PERMISSIONS);
    }
  } else if (new URL(c.req.url).pathname === '/sw.js') {
    // The service worker: scope `/` comes from its path, and a changed one must reach every browser at once.
    out.headers.set('Cache-Control', 'no-cache');
    // connect-src lets it fetch and cache our own files; nothing else.
    out.headers.set('Content-Security-Policy', "default-src 'none'; connect-src 'self'");
  } else if (new URL(c.req.url).pathname.startsWith('/assets/')) {
    out.headers.set('Cache-Control', 'public, max-age=31536000, immutable'); // file names carry a content hash
  }
  return out;
});
