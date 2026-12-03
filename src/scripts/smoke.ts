// A check of the sandbox from outside: `POST /_scripts/smoke {case}` on the super host runs one built-in
// script through `runtime.run` and returns its outcome. Limits are enforced only on Cloudflare, so this is how
// a deployed Worker proves them. It never runs source a caller sends, needs the setup secret, and does not
// exist on a Handroll with no env suffix. Every case is a dry run for an app that does not exist, with no grants: nothing is read
// that matters and nothing can be written or sent.
import type { ScriptJob } from '../contract';
import { sha256Hex } from '../core/auth';
import { runtime } from './runtime';

export const SMOKE_PATH = '/_scripts/smoke';

interface Case { source: string; /** Needs enforced limits: refused locally, where it would freeze the runtime. */ limit?: true }

const CONCURRENT = 5;

export const CASES: Record<string, Case> = {
  hello: { source: `export async function scheduled(ctx) { ctx.log('hello from', 'the script'); console.log('console line'); return 42; }` },
  // What can the script reach besides its one binding?
  sandbox: {
    source: `
      import { env } from 'cloudflare:workers';
      export async function scheduled(ctx) {
        const tried = async (fn) => { try { return await fn(); } catch (e) { return String(e); } };
        return {
          envKeys: Object.keys(env),
          globals: ['DB', 'FILES', 'OAUTH_KV', 'LOADER', 'SETUP_SECRET', 'VAPID_PRIVATE_KEY'].filter((k) => k in globalThis || k in env),
          processEnv: typeof process === 'undefined' ? [] : Object.keys(process.env ?? {}),
          fetch: await tried(async () => 'fetched ' + (await fetch('https://example.com/')).status),
          stubCtx: await tried(async () => JSON.stringify(await env.HANDROLL.ctx)),
          stubEnv: await tried(async () => JSON.stringify(await env.HANDROLL.env)),
        };
      }`,
  },
  connect: {
    source: `
      import { connect } from 'cloudflare:sockets';
      export async function scheduled() { try { const s = connect({ hostname: 'example.com', port: 443 }); await s.opened; return 'connected'; } catch (e) { return String(e); } }`,
  },
  // No grants: each call comes back as a refusal the script can catch, with its code.
  refusals: {
    source: `
      export async function scheduled(ctx) {
        const code = async (fn) => { try { await fn(); return 'allowed'; } catch (e) { return e.code + ': ' + e.message; } };
        return {
          read: await code(() => ctx.records.list({ kind: 'note' })),
          write: await code(() => ctx.records.put({ records: [{ kind: 'note', data: {} }] })),
          notify: await code(() => ctx.notify({ title: 't', body: 'b' })),
        };
      }`,
  },
  throws: { source: `export async function scheduled(ctx) { ctx.log('about to throw'); throw new Error('boom'); }` },
  loadThrow: { source: `throw new Error('broken at load'); export async function scheduled() { return 1; }` },
  syntax: { source: `export async function scheduled( { return 1; }` },
  unhandled: { source: `export async function scheduled() { Promise.reject(new Error('nobody awaits me')); return 'returned normally'; }` },

  spin: { limit: true, source: `export async function scheduled() { let i = 0; while (true) { i++; } }` },
  spinCaught: { limit: true, source: `export async function scheduled() { try { while (true) {} } catch (e) { return 'caught inside: ' + e; } }` },
  // Every capability call is a subrequest, refused or not.
  subrequests: {
    limit: true,
    source: `
      export async function scheduled(ctx) {
        let made = 0;
        for (; made < 100; made++) {
          try { await ctx.records.list({ kind: 'note' }); } catch (e) { if (e.name !== 'HandrollError') return { made, stopped: String(e) }; }
        }
        return { made, stopped: null };
      }`,
  },
  memory: { limit: true, source: `export async function scheduled() { const keep = []; while (true) keep.push(new Uint8Array(1 << 20).fill(1)); }` },
  hang: { limit: true, source: `export async function scheduled() { await new Promise(() => {}); }` },
  hangTimer: { limit: true, source: `export async function scheduled() { await new Promise((r) => setTimeout(r, 3_600_000)); }` },
};

const job = (name: string, source: string): ScriptJob => ({
  actor: { type: 'script', owner: 'smoke', id: `smoke-${name}`, name: 'Smoke script', appId: `smoke-${name}`, version: 1, run: crypto.randomUUID() },
  source,
  grants: {},
  trigger: { type: 'manual', handler: 'scheduled' },
  dryRun: true,
});

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function smoke(req: Request, env: Env): Promise<Response> {
  // A second environment carries an env suffix; local dev is a *.localhost host. Anything else is the real thing: no such page.
  const deployed = env.ENV_SUFFIX !== '';
  const local = /(^|\.)localhost(:\d+)?$/.test(env.BASE_HOST);
  if (!deployed && !local) return json(404, { error: { code: 'not_found', message: 'No such page' } });
  if (req.method !== 'POST') return json(405, { error: { code: 'method_not_allowed', message: 'Use POST' } });
  const given = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
  // Compared as hashes, so the comparison's timing says nothing about the secret.
  if (!given || !env.SETUP_SECRET || (await sha256Hex(given)) !== (await sha256Hex(env.SETUP_SECRET))) return json(401, { error: { code: 'unauthenticated', message: 'The setup secret is required' } });

  const name = ((await req.json().catch(() => null)) as { case?: unknown } | null)?.case;
  // More scripts at once than one request may have in flight, each waiting half a second: the last is refused.
  if (name === 'concurrent') {
    if (!deployed) return json(409, { error: { code: 'conflict', message: 'Limits are enforced only on Cloudflare; this case runs only on a deployed Worker' } });
    const source = (i: number) => `// ${i}\nexport async function scheduled() { await new Promise((r) => setTimeout(r, 500)); return ${i}; }`;
    return json(200, { runs: await Promise.all(Array.from({ length: CONCURRENT }, (_, i) => runtime.run(env, job(`concurrent-${i}`, source(i))))) });
  }
  const found = typeof name === 'string' && Object.hasOwn(CASES, name) ? CASES[name] : null;
  if (!found) return json(404, { error: { code: 'not_found', message: `No such case. There are: ${[...Object.keys(CASES), 'concurrent'].join(', ')}` } });
  if (found.limit && !deployed) return json(409, { error: { code: 'conflict', message: 'Limits are enforced only on Cloudflare; this case runs only on a deployed Worker' } });
  return json(200, await runtime.run(env, job(name as string, found.source)));
}
