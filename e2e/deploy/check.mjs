#!/usr/bin/env node
// Is a freshly deployed Handroll whole? Run it once against a new deploy on its own domain:
//
//   SETUP_SECRET=<the one you gave the deploy> node e2e/deploy/check.mjs https://example.com [--cron]
//
// It goes the way an owner and an agent go, with headless Chromium standing in for the owner's phone:
//   1. the smoke check (scripts/smoke.mjs): health, landing page, super app, MCP, OAuth metadata, an unknown app host;
//   2. the first passkey is enrolled with the setup secret (a virtual passkey, kept in .deploy-passkey.json);
//   3. an agent connects over MCP with OAuth and the passkey (the KV namespace), creates an app (D1), uploads a
//      page, an image and a script (R2), opens the preview on <slug>--<user>--preview.<domain> (the wildcard route) and gets
//      the image back byte for byte;
//   4. the script runs once as a dry run (the Dynamic Worker loader, LOADER);
//   5. the script asks the model one question (Workers AI through the AI Gateway). Skipped on a local server,
//      where Workers AI does not exist;
//   6. with --cron: the script gets an hourly schedule, the app is published, and the check waits for the cron
//      trigger to run it at the top of the hour (up to 66 minutes).
// Prints PASS or FAIL per check and exits non-zero on any FAIL.
//
// It leaves behind one app named "Deploy check (test)" and one passkey. While that passkey exists nobody else can
// enrol one with the setup secret: docs/deploy.md says how to remove it and enrol your own.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { deflateSync, crc32 } from 'node:zlib';
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const cron = args.includes('--cron');
let SUPER;
try {
  SUPER = new URL(args.find((a) => !a.startsWith('--'))).origin;
} catch {
  console.error('usage: SETUP_SECRET=... node e2e/deploy/check.mjs https://<your domain> [--cron]');
  process.exit(2);
}
const local = /(^|\.)localhost$/.test(new URL(SUPER).hostname);
const secret = process.env.SETUP_SECRET;
const PASSKEY_FILE = '.deploy-passkey.json';
const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const slug = `check${Date.now().toString(36)}`;

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`);
}
const brief = (value, max = 240) => (JSON.stringify(value) ?? 'undefined').slice(0, max);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A real 16x16 PNG of one colour, different on every run, so its bytes are in no cache anywhere. */
function png() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(16, 0);
  head.writeUInt32BE(16, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rgb = Buffer.from([Date.now() & 255, (Date.now() >> 8) & 255, (Date.now() >> 16) & 255]);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: 16 }, () => rgb)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 16 }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const IMAGE = png();
const PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Deploy check</title></head><body><h1>Deploy check</h1><img src="img/dot.png" alt=""></body></html>';
// One handler for every check: it always answers, asks the model when it may, and reports a refusal instead of failing.
const SCRIPT = `// Deploy check (test).
export async function scheduled(ctx) {
  ctx.log('deploy check ran');
  let ai;
  try {
    const answer = await ctx.ai.run(${JSON.stringify(MODEL)}, { messages: [{ role: 'user', content: 'Answer with the one word: ready' }], max_tokens: 10, temperature: 0 });
    ai = { response: answer.response };
  } catch (e) {
    ai = { refused: { code: e.code, message: e.message } };
  }
  return { ran: true, ai };
}
`;

// ---- 1. smoke ----

try {
  execFileSync(process.execPath, ['scripts/smoke.mjs', SUPER], { stdio: 'inherit' });
  check('smoke check', true);
} catch {
  check('smoke check', false, 'see the line above');
}

const callback = createServer((_, res) => res.setHeader('content-type', 'text/plain').end('back at the agent'));
await new Promise((resolve) => callback.listen(0, '127.0.0.1', resolve));
const REDIRECT = `http://127.0.0.1:${callback.address().port}/callback`;
const browser = await chromium.launch();

try {
  // ---- 2. the first passkey ----
  const context = await browser.newContext();
  const owner = await context.newPage();
  const cdp = await context.newCDPSession(owner);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await owner.goto(`${SUPER}/healthz`);
  /** A passkey ceremony in the page, with the browser's own WebAuthn; resolves to the last HTTP status. */
  const ceremony = (kind, body = {}) =>
    owner.evaluate(
      async ({ kind, body }) => {
        const post = (path, json) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) });
        const res = await post(`/auth/${kind}/options`, body);
        if (!res.ok) return res.status;
        const { challenge_id, options } = await res.json();
        const credential = await (kind === 'enroll'
          ? navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) })
          : navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) }));
        return (await post(`/auth/${kind}/verify`, { ...body, challenge_id, response: credential.toJSON(), ...(kind === 'enroll' && { name: 'Deploy check (virtual)' }) })).status;
      },
      { kind, body },
    );
  if (existsSync(PASSKEY_FILE)) {
    // A second run: the passkey this check enrolled last time signs in.
    const saved = JSON.parse(readFileSync(PASSKEY_FILE, 'utf8'));
    await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: { ...saved, isResidentCredential: true, signCount: Math.floor(Date.now() / 1000) } });
    const status = await ceremony('login');
    check(`sign-in with the passkey in ${PASSKEY_FILE} (enrolled by an earlier run)`, status === 200, `status ${status}`);
  } else {
    if (!secret) throw new Error('Set SETUP_SECRET to the setup secret you gave the deploy.');
    const wrong = await ceremony('enroll', { setup_secret: `${secret}-wrong` });
    check('a wrong setup secret enrols nothing', wrong === 403, `status ${wrong}`);
    const status = await ceremony('enroll', { setup_secret: secret, username: 'owner' });
    check('the first passkey enrols with the setup secret', status === 200, status === 403 ? 'status 403: the secret is wrong, or a passkey already exists on this Handroll' : `status ${status}`);
    if (status === 200) {
      const [c] = (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
      writeFileSync(PASSKEY_FILE, JSON.stringify({ credentialId: c.credentialId, privateKey: c.privateKey, rpId: c.rpId, userHandle: c.userHandle }));
      chmodSync(PASSKEY_FILE, 0o600);
    }
  }
  const session = (path, method = 'GET', body) =>
    owner.evaluate(async ([path, method, body]) => {
      const res = await fetch(path, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: await res.json().catch(() => null) };
    }, [path, method, body]);
  const me = await session('/s/me');
  check('the owner is signed in', me.body?.signed_in === true, brief(me.body));
  if (me.body?.signed_in !== true) throw new Error('Not signed in, so the rest cannot run.');
  check('the super app names its MCP server on this domain', me.body.mcp_url === `${SUPER}/mcp`, me.body.mcp_url);

  // ---- 3. an agent connects, makes an app and uploads files ----
  const store = {};
  const provider = {
    redirectUrl: REDIRECT,
    clientMetadata: { client_name: 'Deploy check', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] },
    clientInformation: () => store.client,
    saveClientInformation: (client) => void (store.client = client),
    tokens: () => store.tokens,
    saveTokens: (tokens) => void (store.tokens = tokens),
    redirectToAuthorization: (url) => void (store.authorizeUrl = url),
    saveCodeVerifier: (verifier) => void (store.verifier = verifier),
    codeVerifier: () => store.verifier,
  };
  const mcpUrl = new URL('/mcp', SUPER);
  const transport = new StreamableHTTPClientTransport(mcpUrl, { authProvider: provider });
  const refused = await new Client({ name: 'deploy-check', version: '0.0.0' }).connect(transport).then(() => null, (e) => e);
  check('MCP without a token is refused and starts OAuth', refused instanceof UnauthorizedError && store.authorizeUrl?.pathname === '/oauth/authorize', String(refused));
  await owner.goto(store.authorizeUrl.href);
  await owner.getByLabel('Name this agent').fill(`Deploy check ${slug}`);
  await owner.getByRole('button', { name: 'Allow' }).click();
  await owner.waitForURL(`${REDIRECT}*`);
  await transport.finishAuth(new URL(owner.url()).searchParams);
  const client = new Client({ name: 'deploy-check', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(mcpUrl, { authProvider: provider }));
  check('OAuth with the owner\'s consent gives the agent a connection (KV)', !!store.tokens?.access_token);
  await owner.goto(`${SUPER}/healthz`);

  const call = async (name, input) => {
    const result = await client.callTool({ name, arguments: input });
    const text = result.content[0]?.text ?? '';
    try {
      return { isError: !!result.isError, body: JSON.parse(text) };
    } catch {
      return { isError: !!result.isError, body: text };
    }
  };
  const approve = async (id) => {
    const decided = await session(`/s/approvals/${id}/decide`, 'POST', { approve: true });
    if (decided.status !== 200) throw new Error(`approving ${id} answered ${decided.status} ${brief(decided.body)}`);
  };
  /** A gated tool: when it comes back pending, the owner approves and the agent checks on it. */
  const gated = async (name, input) => {
    const first = await call(name, input);
    if (first.body?.status !== 'pending') return first;
    await approve(first.body.approval.id);
    return call('get_approval', { approval_id: first.body.approval.id });
  };

  const made = await gated('create_app', {
    slug,
    name: 'Deploy check (test)',
    icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" rx="20" fill="#2f6f5e"/></svg>',
    accent: '#2f6f5e',
    kinds: [{ name: 'note', schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false } }],
    grants: { records: { note: 'read' } },
    reason: 'Automated check of a new deploy (e2e/deploy/check.mjs). Test data.',
  });
  check('create_app, approved by the owner (D1)', !made.isError && made.body.status === 'applied', brief(made.body, 160));

  const up = await call('write_app_files', { app: slug, files: { 'index.html': PAGE, 'script.js': SCRIPT, 'img/dot.png': { base64: IMAGE.toString('base64') } } });
  check('write_app_files: a page, an image and a script are stored (R2)', !up.isError, brief(up.body));

  const pre = await call('preview_app', { app: slug });
  const link = new URL(pre.body.url ?? SUPER);
  const appHost = `${slug}--${me.body.username}--preview.${new URL(SUPER).host}`;
  check('preview_app gives a link on the app\'s own subdomain', !pre.isError && link.host === appHost, `${link.host}, expected ${appHost}`);
  const opened = await fetch(link, { redirect: 'manual' }).catch((e) => ({ status: 0, error: String(e.cause ?? e), headers: new Headers() }));
  const cookie = /__Host-app=([^;]+)/.exec(opened.headers.getSetCookie?.().join(';') ?? '')?.[1] ?? '';
  check('the preview host answers (the wildcard route and its DNS record)', opened.status === 302 && !!cookie, opened.error ?? `status ${opened.status}`);
  const image = cookie ? await fetch(new URL('/img/dot.png', link.origin), { headers: { cookie: `__Host-app=${cookie}` } }) : null;
  const served = image ? Buffer.from(await image.arrayBuffer()) : Buffer.alloc(0);
  check('the image comes back from R2 byte for byte', image?.status === 200 && sha(served) === sha(IMAGE), `status ${image?.status}, ${served.length} of ${IMAGE.length} bytes`);

  // ---- 4. the script runs in a Dynamic Worker ----
  const dry = await call('dry_run_script', { app: slug, handler: 'scheduled' });
  check('dry_run_script: the script runs in a Dynamic Worker (LOADER)', !dry.isError && dry.body.ok === true && dry.body.result?.ran === true, brief(dry.body.ok ? dry.body.result : dry.body));
  check('without the ai grant the script is refused the model', dry.body.result?.ai?.refused?.code === 'forbidden', brief(dry.body.result?.ai));

  // ---- 5. the model answers ----
  if (local) console.log('SKIP  Workers AI: a local server has none');
  else {
    const trial = await call('dry_run_script', { app: slug, handler: 'scheduled', script_grants: { ai: true } });
    const ai = trial.body.result?.ai;
    check('the model answers through the AI Gateway (AI)', typeof ai?.response === 'string', ai?.refused ? `${ai.refused.code}: ${ai.refused.message}. Is the AI Gateway named in the AI_GATEWAY var created? See docs/deploy.md, "After you deploy"` : brief(trial.body));
  }

  // ---- 6. the cron trigger ----
  if (cron) {
    await gated('change_script_grants', { app: slug, script_grants: { schedule: 'hourly' }, reason: 'Deploy check: run once at the top of the hour, to see the cron trigger work.' });
    const pub = await gated('publish_app', { app: slug, reason: 'Deploy check: the scheduled script has to be live to run.' });
    check('the script is live with an hourly schedule', !pub.isError && pub.body.status === 'applied', brief(pub.body, 160));
    const due = (Math.floor(Date.now() / 3_600_000) + 1) * 3_600_000;
    const until = due + 6 * 60_000; // the trigger fires every 5 minutes
    console.log(`WAIT  for the cron trigger: the schedule is due at ${new Date(due).toISOString()}; waiting until ${new Date(until).toISOString()} at the latest`);
    let run;
    while (!run && Date.now() < until) {
      await sleep(Math.max(1000, Math.min(60_000, due - Date.now() + 15_000)));
      if (Date.now() < due) continue;
      run = ((await call('get_app', { app: slug })).body.script?.last_runs ?? []).find((r) => r.trigger === 'scheduled');
    }
    check('the cron trigger ran the scheduled script', run?.ok === true, run ? brief(run) : 'no scheduled run appeared');
  } else console.log('SKIP  the cron trigger: pass --cron to wait for it (up to 66 minutes)');
} catch (e) {
  check('the check ran to the end', false, String(e?.message ?? e));
} finally {
  await browser.close();
  callback.close();
}

console.log(failed ? `\n${failed} FAILED` : '\nAll passed');
console.log(`Left behind on ${SUPER}: the app "${slug}" and the check's passkey (${PASSKEY_FILE}). docs/deploy.md says how to remove the passkey and enrol your own.`);
process.exit(failed ? 1 : 0);
