#!/usr/bin/env node
// After a deploy: is the thing we just released answering?
// Usage: node scripts/smoke.mjs <super app origin> [an app origin that has no app]
//   node scripts/smoke.mjs https://example.com
// The second origin defaults to smoke--none.<super host>: give it when apps are on a domain of their own or app
// hosts carry a suffix (ENV_SUFFIX). It is an app host that parses and has no app behind it.
// Exits non-zero on the first check that still fails after a few tries, so a pipeline's build goes red.
const origin = (value) => {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
};
const base = origin(process.argv[2]);
if (!base) {
  console.error('usage: smoke.mjs <super app origin> [an app origin that has no app]');
  process.exit(2);
}
const superHost = new URL(base).host;
const noApp = origin(process.argv[3] ?? `${new URL(base).protocol}//smoke--none.${superHost}`);

const checks = [
  ['health check names this environment', `${base}/healthz`, async (r) => r.status === 200 && (await r.json()).env === superHost],
  ['landing page for a visitor', `${base}/`, async (r) => r.status === 200 && (await r.text()).includes('href="/signin"')],
  ['super app page', `${base}/signin`, async (r) => r.status === 200 && (await r.text()).includes('<div id="app">')],
  ['super app manifest', `${base}/manifest.webmanifest`, async (r) => r.status === 200 && (await r.json()).display === 'standalone'],
  ['super app service worker is JavaScript at the root, never cached', `${base}/sw.js`, async (r) => r.status === 200 && r.headers.get('content-type').includes('javascript') && r.headers.get('cache-control') === 'no-cache'],
  ['MCP refuses a call without a token', `${base}/mcp`, async (r) => r.status === 401],
  ['OAuth metadata', `${base}/.well-known/oauth-authorization-server`, async (r) => r.status === 200 && (await r.json()).issuer === base],
  ['an unknown app host is a 404', `${noApp}/`, async (r) => r.status === 404],
];

for (const [name, url, ok] of checks) {
  let last;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 3000)); // a new version takes a moment to reach every edge
    try {
      const res = await fetch(url, { redirect: 'manual' });
      last = `HTTP ${res.status}`;
      if (await ok(res)) { last = null; break; }
    } catch (e) {
      last = String(e);
    }
  }
  if (last) {
    console.error(`smoke FAILED: ${name} (${url}): ${last}`);
    process.exit(1);
  }
  console.log(`smoke ok: ${name}`);
}
