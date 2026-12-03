// The platform's main module inside the sandbox, as source text. It imports the agent's `script.js`, turns the one
// binding into `ctx`, and reports what the run did. It holds no privilege the script lacks: a script that tampers with
// it can only reach `Capabilities`, which checks everything in the parent. What it returns is therefore read as
// untrusted data (`clean` in runtime.ts).
export const BINDING = 'HANDROLL';
export const MAIN_MODULE = 'handroll-main.js';
export const SCRIPT_MODULE = 'script.js';
export const MAX_LOG_LINES = 100;
export const MAX_LOG_CHARS = 500;
export const MAX_RESULT_CHARS = 100_000;

export const WRAPPER = `
import { WorkerEntrypoint } from 'cloudflare:workers';
import { AsyncLocalStorage } from 'node:async_hooks';
import * as script from './${SCRIPT_MODULE}';

// One isolate can serve two runs at once, so console output finds its run through the async context.
const runs = new AsyncLocalStorage();
const text = (x) => {
  if (typeof x === 'string') return x;
  if (x instanceof Error) return String(x.stack || x);
  try { return JSON.stringify(x) ?? String(x); } catch { return String(x); }
};
const line = (...parts) => {
  const run = runs.getStore();
  if (run && run.logs.length < ${MAX_LOG_LINES}) run.logs.push(parts.map(text).join(' ').slice(0, ${MAX_LOG_CHARS}));
};
for (const level of ['log', 'info', 'warn', 'error', 'debug']) console[level] = line;

// A refusal crosses RPC as a value and becomes a throw here, inside the sandbox, where the script can catch it.
class HandrollError extends Error {
  constructor(error) { super(error.message); Object.assign(this, error); this.name = 'HandrollError'; }
}

export default class extends WorkerEntrypoint {
  async run({ runId, handler, trigger, now }) {
    const caps = this.env.${BINDING};
    const run = { logs: [], writes: [], notifications: [], usage: { calls: 0, writes: 0, notifications: 0 } };
    const call = (method) => async (input) => {
      run.usage.calls++;
      const reply = await caps[method](runId, input);
      if (reply.error) throw new HandrollError(reply.error);
      run.usage.writes += reply.wrote ?? 0;
      run.usage.notifications += reply.notified ?? 0;
      if (reply.write) run.writes.push(reply.write);
      if (reply.notification) run.notifications.push(reply.notification);
      return reply.value;
    };
    const ctx = {
      records: { list: call('list'), get: call('get'), search: call('search'), put: call('put'), remove: call('remove') },
      notify: call('notify'),
      ai: { run: (model, input) => call('ai')({ model, input }) },
      log: line,
      now,
      trigger,
    };
    return runs.run(run, async () => {
      const fn = script[handler];
      if (typeof fn !== 'function') return { ok: false, result: null, error: 'script.js does not export a function named ' + handler, ...run };
      let returned;
      try {
        returned = handler === 'onRecord' ? await fn(trigger.events, ctx) : await fn(ctx);
      } catch (e) {
        return { ok: false, result: null, error: text(e), ...run };
      }
      let result = null;
      try {
        const json = JSON.stringify(returned);
        if (json !== undefined && json.length <= ${MAX_RESULT_CHARS}) result = JSON.parse(json);
        else if (json !== undefined) line('The result was left out: it is over ${MAX_RESULT_CHARS} characters of JSON.');
      } catch {}
      return { ok: true, result, error: null, ...run };
    });
  }
}
`;
