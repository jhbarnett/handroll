// `ctx.ai.run(model, input)`: one Workers AI request for a script, through the AI Gateway named in `env.AI_GATEWAY`.
// One of the two SQL statements allowed outside src/core is here: the `ai` counter in `usage`.
import { z } from 'zod';
import { AI_MODELS, CoreError, LIMITS, type AiAnswer, type AiInput, type AiModel, type ScriptActor, type ScriptGrants } from '../contract';

/**
 * The one place that touches `env.AI`. Workers AI has no local simulator, so tests replace this method
 * (`vi.spyOn(model, 'run')`): the Worker under test and the test share one module graph, so `askAi` sees the fake.
 * Resolves to what Workers AI returned, `{ response, ... }`, and rejects with its error. `signal` gives the request up.
 */
export const model = {
  run: (env: Env, name: AiModel, input: AiInput, signal?: AbortSignal): Promise<unknown> => env.AI.run(name, input as never, { gateway: { id: env.AI_GATEWAY }, signal }),
};

/**
 * `model.run`, given up after `LIMITS.ai_call_ms`. The model writes an answer at a speed of its own (measured on
 * Nov 28, 2026: 26 to 32 tokens a second to a `response_format`, 35 to 75 as text), so a long answer on a slow day
 * would otherwise outlast the run, which then dies with nothing for the script to catch.
 */
async function inTime(env: Env, name: AiModel, input: AiInput) {
  const stop = new AbortController();
  const call = model.run(env, name, input, stop.signal);
  call.catch(() => {}); // a request given up on may still fail later; nobody is left to hear it
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new CoreError(502, 'upstream', `The AI model took longer than ${LIMITS.ai_call_ms / 1000} seconds and was given up on. Ask for a shorter answer: a lower max_tokens, a schema whose lists have a maxItems.`));
      stop.abort();
    }, LIMITS.ai_call_ms);
  });
  try {
    return await Promise.race([call, late]);
  } finally {
    clearTimeout(timer);
  }
}

const DAY = 86_400_000;
const MESSAGE_CHARS = 300;

// Strict everywhere: a field the contract does not name (tools, stream, raw, lora) is refused, not dropped.
const Request = z.strictObject({
  model: z.enum(AI_MODELS),
  input: z
    .strictObject({
      messages: z.array(z.strictObject({ role: z.enum(['system', 'user', 'assistant']), content: z.string() })).min(1).optional(),
      prompt: z.string().optional(),
      response_format: z.strictObject({ type: z.literal('json_schema'), json_schema: z.record(z.string(), z.unknown()) }).optional(),
      max_tokens: z.number().int().min(1).max(LIMITS.ai_max_tokens).optional(),
      temperature: z.number().min(0).max(5).optional(),
    })
    .refine((i) => (i.messages === undefined) !== (i.prompt === undefined), 'give exactly one of messages and prompt'),
});

/** One of today's requests for the app, taken in one statement so requests arriving together cannot pass the cap. */
async function spend(env: Env, appId: string, now: number) {
  const taken = await env.DB.prepare("INSERT INTO usage (app_id, day, counter, n) VALUES (?, ?, 'ai', 1) ON CONFLICT (app_id, day, counter) DO UPDATE SET n = n + 1 WHERE n < ?")
    .bind(appId, new Date(now).toISOString().slice(0, 10), LIMITS.ai_per_day).run();
  return taken.meta.changes > 0;
}

/**
 * A 502 for the script. The provider's own message is the useful part ("JSON Mode couldn't be met"), but it is written
 * for the account holder: the gateway's name and anything shaped like an account id are taken out before it is cut.
 */
function upstream(env: Env, e: unknown) {
  console.error('script AI request failed', e);
  const said = (e instanceof Error ? e.message : typeof e === 'string' ? e : '').replaceAll(env.AI_GATEWAY, '…').replace(/[0-9a-f]{32,}/gi, '…').trim();
  return new CoreError(502, 'upstream', `The AI model failed${said ? `: ${said.slice(0, MESSAGE_CHARS)}` : ''}`);
}

/**
 * What `Capabilities.ai` does once the run id is checked. `request` is whatever the script passed as `{ model, input }`:
 * untrusted, so it is validated here. Throws a `CoreError`, which the caller turns into a refusal value:
 * 403 `forbidden` without the `ai` grant; 400 `bad_request` for a model outside `AI_MODELS` or an input that is not an
 * `AiInput` within `LIMITS`; 409 `conflict` with `resets` (unix ms) once the app has made `LIMITS.ai_per_day` requests
 * this UTC day; 502 `upstream` when the model fails, cannot meet the `response_format`, or takes longer than
 * `LIMITS.ai_call_ms`.
 * The request is counted in `usage` (`ai`) before `model.run` is called, in a dry run and a trial too. A refused
 * request is not counted; one that reached the model is, whatever came back: the model was paid for either way, and a
 * count given back on failure would make a script that always fails free to retry without end.
 */
export async function askAi(env: Env, actor: ScriptActor, grants: ScriptGrants, request: unknown): Promise<AiAnswer> {
  if (!grants.ai) throw new CoreError(403, 'forbidden', 'this script may not use AI');
  if ((request as { model?: unknown } | null)?.model !== undefined && !AI_MODELS.includes((request as { model: never }).model)) {
    throw new CoreError(400, 'bad_request', `unknown model: ctx.ai.run takes one of ${AI_MODELS.join(', ')}`);
  }
  const parsed = Request.safeParse(request);
  if (!parsed.success) throw new CoreError(400, 'bad_request', z.prettifyError(parsed.error));
  const input: AiInput = parsed.data.input;
  const bytes = new TextEncoder().encode(JSON.stringify(input)).length;
  if (bytes > LIMITS.ai_input_bytes) throw new CoreError(400, 'bad_request', `the input is ${bytes} bytes as JSON; the most is ${LIMITS.ai_input_bytes}`);

  const now = Date.now();
  if (!(await spend(env, actor.appId, now))) {
    const resets = Math.floor(now / DAY) * DAY + DAY;
    throw new CoreError(409, 'conflict', `this app has used its ${LIMITS.ai_per_day} AI requests for today; the count starts again at 00:00 UTC`, { resets });
  }

  let response: unknown;
  try {
    response = ((await inTime(env, parsed.data.model, input)) as { response?: unknown } | null)?.response;
  } catch (e) {
    throw e instanceof CoreError ? e : upstream(env, e);
  }
  if (response === undefined || response === null || response === '') throw upstream(env, 'it answered nothing');
  if (!input.response_format) return { response: typeof response === 'string' ? response : JSON.stringify(response) };
  // With a schema Workers AI answers the parsed value; a model that answers its text instead is parsed here.
  if (typeof response !== 'string') return { response };
  try {
    return { response: JSON.parse(response) };
  } catch {
    throw upstream(env, 'its answer was not JSON');
  }
}
