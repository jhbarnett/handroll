// Per-address limits on the unauthenticated endpoints that write: each passkey challenge, OAuth client and waitlist
// entry is a row someone could otherwise mint without end. Workers Rate Limiting counts per Cloudflare location and
// is eventually consistent, so this is a brake on floods, not an exact quota.

/** `auth`: passkey challenges (sign-in on the super host, the phone grant on app hosts). `signup`: OAuth client registration and the waitlist. */
export type LimitName = 'auth' | 'signup';

const binding = (env: Env, name: LimitName) => (name === 'auth' ? env.RATE_AUTH : env.RATE_SIGNUP);

export const TOO_MANY = 'Too many requests from this address. Try again in a minute.';

/**
 * True when this address has used up `name`'s allowance. The key is the address Cloudflare saw
 * (`CF-Connecting-IP`, which the edge sets on every request and a client cannot supply), so a request without it
 * never came through the edge: a local run, which is not limited.
 */
export async function overLimit(env: Env, req: Request, name: LimitName) {
  const ip = req.headers.get('cf-connecting-ip');
  if (!ip) return false;
  const { success } = await binding(env, name).limit({ key: `${name}:${ip}` });
  return !success;
}

/**
 * True when one connected agent has used up its allowance of MCP requests (RATE_MCP: every tool call, list and task
 * poll counts as one). Unlike the limits above this one is on a signed-in caller, so its key is the agent, wherever
 * its requests come from. As above, a request that never came through the edge is a local run and is not limited.
 */
export async function agentOverLimit(env: Env, req: Request, agentId: string) {
  if (!req.headers.get('cf-connecting-ip')) return false;
  const { success } = await env.RATE_MCP.limit({ key: `mcp:${agentId}` });
  return !success;
}

export const tooManyHeaders = { 'Retry-After': '60', 'Cache-Control': 'no-store' };

/** The 429 answer, in the shape CoreError gives every other refusal. */
export const tooMany = () => Response.json({ error: { code: 'rate_limited', message: TOO_MANY } }, { status: 429, headers: tooManyHeaders });
