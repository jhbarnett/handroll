#!/usr/bin/env node
// Deploys a Handroll, and stops with the fix when it would not answer. `pnpm run deploy` runs this, on your computer
// and in Workers Builds alike, after `pnpm build`. In order:
//   1. checks that need no deploy: the domain is set, the resource ids are real, a new Worker has a setup secret, and
//      the domain's two DNS records exist. A deploy that passes none of these would succeed and answer nothing, so
//      each one stops here, before anything changes, and prints the command that fixes it;
//   2. the database migrations;
//   3. the deploy, with the secrets the Worker lacks;
//   4. the smoke check (scripts/smoke.mjs) against the domain, so a deploy that ends well is one that answers.
//
// GENERATED names the secrets nobody has to choose: the Web Push key pair and the key that saved connector keys are
// encrypted under. A Worker that has none gets fresh ones with its deploy; one that has them keeps them, so they are
// made once. They are kept on the Worker and nowhere else. To bring your own, or to give a new Worker its
// SETUP_SECRET from your computer, set the variable of that name when you run this.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { secrets } from './secrets.mjs';

export const GENERATED = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'SECRETS_KEY'];
const PAIR = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'];

/**
 * The secrets to send with this deploy, by name: each one the Worker lacks, from `given` (the environment) or else
 * from `made` (a fresh set). SETUP_SECRET is never made here. Throws when the result would split the key pair.
 */
export function toSend(onWorker, given, made) {
  const count = (from) => PAIR.filter((name) => from(name)).length;
  if (count((name) => onWorker.includes(name)) === 1) throw new Error(`the Worker has one of ${PAIR.join(' and ')} and not the other. Put the missing half back with \`wrangler secret put\`, or delete the one it has to get a new pair (which ends every phone's notifications)`);
  if (count((name) => given[name]) === 1) throw new Error(`set both ${PAIR.join(' and ')}, or neither: they are one key pair`);
  const send = {};
  for (const name of ['SETUP_SECRET', ...GENERATED]) {
    if (onWorker.includes(name)) continue;
    const value = given[name] || (GENERATED.includes(name) ? made[name] : undefined);
    if (value) send[name] = value;
  }
  return send;
}

/** The domain a new copy's wrangler.jsonc starts with. Nobody deploys on it: vite.config.ts makes it no routes. */
export const NO_DOMAIN = 'example.com';

/**
 * Where a built config puts this Handroll: the super app's host, the DNS name every app host is under, and an app
 * host that has no app, which the checks ask for. The rules are those of src/host.ts.
 */
export function hosts({ BASE_HOST, SUPER_HOST = '', ENV_SUFFIX = '' }) {
  return { superHost: SUPER_HOST || BASE_HOST, wildcard: `*.${BASE_HOST}`, noApp: `smoke--none${ENV_SUFFIX}.${BASE_HOST}` };
}

/**
 * What is wrong with a built config before any deploy, as a list of { title, fix } where `fix` is lines to print.
 * Empty when the config names a real domain and real resources.
 */
export function configProblems(config) {
  const problems = [];
  const host = config.vars?.BASE_HOST;
  if (!host || host === NO_DOMAIN || !config.routes?.length) {
    problems.push({
      title: `no domain is set: BASE_HOST is ${JSON.stringify(host ?? '')}`,
      fix: ['In wrangler.jsonc, put your domain in place of example.com in "vars": { "BASE_HOST": ... }.', 'Then build and deploy again (with the Deploy to Cloudflare button: commit and push).'],
    });
  }
  const placeholder = (id) => typeof id !== 'string' || /^0+(-0+)*$/.test(id);
  if ((config.d1_databases ?? []).some((db) => placeholder(db.database_id))) {
    problems.push({ title: 'the D1 database id in wrangler.jsonc is still the placeholder', fix: ['pnpm exec wrangler d1 create handroll-db', 'Put the database_id it prints in "d1_databases" in wrangler.jsonc.'] });
  }
  if ((config.kv_namespaces ?? []).some((kv) => placeholder(kv.id))) {
    problems.push({ title: 'the KV namespace id in wrangler.jsonc is still the placeholder', fix: ['pnpm exec wrangler kv namespace create OAUTH_KV', 'Put the id it prints in "kv_namespaces" in wrangler.jsonc.'] });
  }
  return problems;
}

/** The command that makes the proxied record `name` needs. Its content, 100::, points nowhere: the route answers. */
export const dnsCommand = (name, zone) => `cf dns records create --zone ${zone} --body '${JSON.stringify({ type: 'AAAA', name, content: '100::', proxied: true })}'`;

/**
 * What is wrong with the DNS of one name, given the addresses it resolves to: null, or { title, fix }. `record` is
 * the record that covers the name (the name itself, or the wildcard) and `zone` the domain it belongs to.
 * A record that is not proxied answers with its own content, and a route only sees requests through the proxy.
 */
export function dnsProblem(name, addresses, record, zone) {
  if (addresses.length && !addresses.every((address) => address === '100::')) return null;
  const subdomain = ['If your domain is a subdomain (apps.example.com), give --zone the domain it is under (example.com).'];
  if (addresses.length) {
    return { title: `the DNS record for ${record} is not proxied, so requests never reach the Worker`, fix: [`Turn the proxy on for it (the orange cloud): Cloudflare dashboard, ${zone}, DNS. Or delete it and run:`, dnsCommand(record, zone), ...subdomain] };
  }
  return { title: `${name} does not resolve: the DNS record for ${record} is missing`, fix: ['Add it (once: npm install --global cf && cf auth login):', dnsCommand(record, zone), ...subdomain, `Or in the dashboard: ${zone}, DNS, add a record of type AAAA, name ${record}, content 100::, proxied.`] };
}

/** The addresses a name resolves to in public DNS, asked over HTTPS so that no local cache answers. */
async function resolve(name) {
  const addresses = [];
  for (const type of ['A', 'AAAA']) {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' } });
    if (!res.ok) throw new Error(`the DNS lookup of ${name} answered HTTP ${res.status}`);
    for (const answer of (await res.json()).Answer ?? []) if (answer.type === 1 || answer.type === 28) addresses.push(answer.data);
  }
  return addresses;
}

if (import.meta.filename === process.argv[1]) {
  const RULE = '='.repeat(78);
  // Every stop looks the same and is hard to miss in a build log: what is wrong, then what to run.
  const fail = (problems) => {
    for (const { title, fix } of [problems].flat()) console.error(['', RULE, `DEPLOY FAILED: ${title}`, RULE, ...fix.map((line) => `  ${line}`)].join('\n'));
    console.error(`\nEvery step is in docs/deploy.md.\n`);
    process.exit(1);
  };
  const wrangler = (args, options) => execFileSync('wrangler', args, { stdio: 'inherit', ...options });

  // The build writes the Worker's config into web/dist/<Worker name>/, and a deployer may have renamed the Worker.
  const dist = 'web/dist';
  const configs = (existsSync(dist) ? readdirSync(dist) : []).map((dir) => join(dist, dir, 'wrangler.json')).filter((path) => existsSync(path));
  if (configs.length !== 1) fail({ title: `expected one built Worker config in ${dist}/*/wrangler.json and found ${configs.length}`, fix: ['pnpm build'] });
  const [config] = configs;
  const built = JSON.parse(readFileSync(config, 'utf8'));

  const wrong = configProblems(built);
  if (wrong.length) fail(wrong);
  const { superHost, wildcard, noApp } = hosts(built.vars);
  const domain = built.vars.BASE_HOST;

  // The names of the secrets on the Worker. Only "there is no such Worker yet" counts as none: any other failure
  // stops the deploy, so that a Worker's keys are never replaced because a request failed.
  let onWorker;
  try {
    onWorker = JSON.parse(wrangler(['secret', 'list', '--config', config, '--format', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).map((secret) => secret.name);
  } catch (e) {
    const output = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    if (!/Worker "[^"]*" not found/.test(output)) fail({ title: 'could not read which secrets the Worker has, so nothing was deployed', fix: [...(output || e.message).trim().split('\n'), 'If you are not signed in: pnpm exec wrangler login'] });
    onWorker = [];
  }
  if (!onWorker.includes('SETUP_SECRET') && !process.env.SETUP_SECRET) {
    fail({ title: 'the Worker has no SETUP_SECRET, and without one nobody can create the first passkey', fix: ["SETUP_SECRET='<a long random string you keep>' pnpm run deploy", 'To make one: openssl rand -base64 32'] });
  }

  let send;
  try {
    send = toSend(onWorker, process.env, secrets());
  } catch (e) {
    fail({ title: e.message, fix: [] });
  }

  // A route only fires for a name with a proxied DNS record, and a deploy cannot make one: without the two records
  // it would succeed and the domain would not even resolve.
  const missing = [];
  try {
    for (const [name, record, zone] of [[superHost, superHost, superHost], [noApp, wildcard, domain]]) {
      const problem = dnsProblem(name, await resolve(name), record, zone);
      if (problem) missing.push(problem);
    }
  } catch (e) {
    fail({ title: `could not check the domain's DNS records, so nothing was deployed: ${e.message}`, fix: ['Run the deploy again.'] });
  }
  if (missing.length) fail(missing);

  try {
    wrangler(['d1', 'migrations', 'apply', 'DB', '--env=', '--remote']);
  } catch {
    fail({ title: 'the database migrations did not apply, so nothing was deployed', fix: ['Wrangler says why, above. To run this step alone:', 'pnpm exec wrangler d1 migrations apply DB --env="" --remote'] });
  }

  const names = Object.keys(send);
  const made = names.filter((name) => GENERATED.includes(name) && !process.env[name]);
  if (made.length) console.log(`deploy: made ${made.join(', ')} for this Worker. They are kept on the Worker and nowhere else.`);
  const dir = mkdtempSync(join(tmpdir(), 'handroll-deploy-'));
  let deployed = true;
  try {
    const file = join(dir, 'secrets.json');
    if (names.length) writeFileSync(file, JSON.stringify(send), { mode: 0o600 });
    wrangler(['deploy', '--config', config, ...(names.length ? ['--secrets-file', file] : [])]);
  } catch {
    deployed = false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!deployed) {
    fail({
      title: 'wrangler deploy failed, and the Worker was not changed',
      fix: [
        'Wrangler says why, above. What a new Handroll most often lacks:',
        `- The Workers Paid plan, which app scripts need: https://dash.cloudflare.com/?to=/:account/workers/plans`,
        `- ${domain} on this Cloudflare account. To see the account's domains: cf zones list`,
        '- R2 turned on for the account: https://dash.cloudflare.com/?to=/:account/r2',
      ],
    });
  }

  const origin = `https://${superHost}`;
  try {
    execFileSync(process.execPath, [join(import.meta.dirname, 'smoke.mjs'), origin, `https://${noApp}`], { stdio: 'inherit' });
  } catch {
    fail({
      title: `the Worker is deployed and ${origin} does not answer as a Handroll`,
      fix: [
        'The line above that starts "smoke FAILED" names the request that failed.',
        'If you added the DNS records in the last few minutes, wait a minute and check again:',
        `node scripts/smoke.mjs ${origin} https://${noApp}`,
        'To see what the Worker says while you load a page: pnpm exec wrangler tail --config ' + config,
      ],
    });
  }

  console.log(
    [
      '',
      RULE,
      `DEPLOYED: ${origin} answers`,
      RULE,
      `  1. Create your passkey, if you have not: open ${origin}/signin and enter your setup secret.`,
      `  2. Connect your agent to ${origin}/mcp (README.md, "Connect your agent").`,
      `  Optional: AI in app scripts needs an AI Gateway named ${built.vars.AI_GATEWAY}. docs/deploy.md has the command.`,
      '',
    ].join('\n'),
  );
}
