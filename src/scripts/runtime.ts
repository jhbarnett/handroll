// The sandbox: one run of one script in a Dynamic Worker. It knows nothing of triggers, schedules, quotas or MCP
// and runs no SQL. Facts it rests on, each measured on Cloudflare in Nov 2026:
// - `get(id)` caches the code together with its env, so the id hashes everything in props and nothing per run is in them.
// - CPU, subrequest and memory limits, a hang and a failed load all reach the parent as an exception from the call.
// - Locally the limits are not enforced, and a spinning script freezes the runtime.
import { exports } from 'cloudflare:workers';
import { LIMITS, type EgressProps, type ScriptOutcome, type ScriptRuntime, type ScriptTrigger, type ScriptWrite } from '../contract';
import { sha256Hex } from '../core/auth';
import { checkNotification } from '../core/push';
import type { CapabilityProps } from './capabilities';
import { BINDING, MAIN_MODULE, MAX_LOG_CHARS, MAX_LOG_LINES, MAX_RESULT_CHARS, SCRIPT_MODULE, WRAPPER } from './wrapper';

const MAX_ERROR_CHARS = 4000;
// Everything the wrapper returns, as JSON. Far above an honest run (100 puts of 100 records are refused by the
// subrequest limit long before); it only bounds what a script that rewrites its own report can hand the parent.
const MAX_REPORT_CHARS = 2_000_000;

type Handler = 'scheduled' | 'onRecord';
/** What `ctx.trigger` holds. A manual run looks to the script like the trigger it stands in for. */
type SeenTrigger = Exclude<ScriptTrigger, { type: 'manual' }>;
interface Entry { run(call: { runId: string; handler: Handler; trigger: SeenTrigger; now: number }): Promise<unknown> }

const NO_USAGE = { calls: 0, writes: 0, notifications: 0 };
const count = (n: unknown) => (typeof n === 'number' && n > 0 ? Math.trunc(n) : 0);
const list = (x: unknown, max: number): unknown[] => (Array.isArray(x) ? x.slice(0, max) : []);

/** The wrapper runs beside the script, so its report is untrusted: keep the contract's shape and bounds whatever came back. */
function clean(raw: unknown): Omit<ScriptOutcome, 'ms'> {
  const json = JSON.stringify(raw); // throws on a cycle or a BigInt: the caller reports it
  if (json === undefined || json.length > MAX_REPORT_CHARS) throw new Error('the run reported more than the platform accepts');
  const r = (JSON.parse(json) ?? {}) as Record<string, unknown>;
  const ok = r.ok === true;
  const usage = (r.usage ?? {}) as Record<string, unknown>;
  return {
    ok,
    result: ok && JSON.stringify(r.result ?? null).length <= MAX_RESULT_CHARS ? (r.result ?? null) : null,
    error: ok ? null : typeof r.error === 'string' && r.error ? r.error.slice(0, MAX_ERROR_CHARS) : 'the script failed without a message',
    logs: list(r.logs, MAX_LOG_LINES).map((l) => String(l).slice(0, MAX_LOG_CHARS)),
    writes: list(r.writes, LIMITS.script_subrequests) as ScriptWrite[],
    // Each one checked again here, as a real run would check it: what the script rewrote into something unsendable is left out.
    notifications: list(r.notifications, LIMITS.script_subrequests).flatMap((n) => {
      try {
        return [checkNotification(n)];
      } catch {
        return [];
      }
    }),
    usage: { calls: count(usage.calls), writes: count(usage.writes), notifications: count(usage.notifications) },
  };
}

const message = (e: unknown) => {
  const { name, message } = e instanceof Error ? e : { name: '', message: String(e) };
  return (name && name !== 'Error' ? `${name}: ${message}` : message).slice(0, MAX_ERROR_CHARS);
};

export const runtime: ScriptRuntime = {
  async run(env, job) {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { run: runId, ...actor } = job.actor;
      const props: CapabilityProps = { actor, grants: job.grants, dryRun: job.dryRun };
      // Outbound requests go to `Egress` when the grants name hosts, and nowhere otherwise. Its props repeat what `props` holds, so the id covers them.
      const hosts = job.grants.hosts ?? [];
      const egress: EgressProps = { appId: actor.appId, owner: actor.owner, hosts, dryRun: job.dryRun, trial: actor.trial !== undefined };
      const worker = env.LOADER.get(`${actor.appId}:${actor.version}:${await sha256Hex(JSON.stringify([job.source, props]))}`, () => ({
        compatibilityDate: '2026-11-01',
        compatibilityFlags: ['nodejs_als'], // the wrapper's AsyncLocalStorage, nothing else of Node
        mainModule: MAIN_MODULE,
        modules: { [MAIN_MODULE]: WRAPPER, [SCRIPT_MODULE]: job.source },
        env: { [BINDING]: exports.Capabilities({ props }) },
        globalOutbound: hosts.length ? exports.Egress({ props: egress }) : null,
      }));
      const entry = worker.getEntrypoint(undefined, { limits: { cpuMs: LIMITS.script_cpu_ms, subRequests: LIMITS.script_subrequests } }) as unknown as Entry;

      const t = job.trigger;
      const handler: Handler = t.type === 'manual' ? t.handler : t.type === 'scheduled' ? 'scheduled' : 'onRecord';
      const trigger: SeenTrigger = handler === 'scheduled' ? { type: 'scheduled', at: t.type === 'scheduled' ? t.at : started } : { type: 'records', events: (t.type !== 'scheduled' && t.events) || [] };

      const call = entry.run({ runId, handler, trigger, now: started });
      call.catch(() => {}); // an abandoned run may still fail later; nobody is left to hear it
      const wall = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${LIMITS.script_wall_ms / 1000} s`)), LIMITS.script_wall_ms);
      });
      return { ...clean(await Promise.race([call, wall])), ms: Date.now() - started };
    } catch (e) {
      return { ok: false, result: null, error: message(e), logs: [], writes: [], notifications: [], usage: { ...NO_USAGE }, ms: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  },
};
