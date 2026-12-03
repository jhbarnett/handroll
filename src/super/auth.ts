import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import { CoreError } from '../contract';
import { overLimit, tooMany } from '../core/ratelimit';
import { ENROLL_PURPOSE, SESSION_COOKIE, SESSION_TTL_MS, auth, createSession, endSession, enrollOptions, enrollVerify, requestOrigin } from '../core/auth';
import { joinVerify, recoverVerify, users } from '../core/users';

type C = Context<{ Bindings: Env }>;

// /auth/* on the super host: passkey enrollment, sign-up with an invite, recovery, sign-in and sign-out.
export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.onError((error, c) => {
  if (error instanceof CoreError) return c.json(error.toJSON(), error.status);
  throw error;
});

// Every route here changes state, so a request from another site is refused.
authRoutes.post('*', async (c, next) => {
  if (c.req.header('origin') !== requestOrigin(c.req.raw)) throw new CoreError(403, 'forbidden', 'Cross-site request refused');
  await next();
});

/** The JSON object body; an empty body is `{}`, anything else that is not an object is a 400. */
async function body(c: C): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new CoreError(400, 'bad_request', 'The body is not valid JSON');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new CoreError(400, 'bad_request', 'The body must be a JSON object');
  return value as Record<string, unknown>;
}

async function signIn(c: C, owner: string, passkeyId: string) {
  setCookie(c, SESSION_COOKIE, await createSession(c.env, owner, passkeyId), { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: SESSION_TTL_MS / 1000 });
}

/**
 * RATE_JOIN, per address, on what an invite or a recovery code opens. As with `overLimit`, a request without
 * `cf-connecting-ip` never came through the edge: a local run, which is not limited.
 */
async function joinLimited(c: C) {
  const ip = c.req.header('cf-connecting-ip');
  return !!ip && !(await c.env.RATE_JOIN.limit({ key: `join:${ip}` })).success;
}

// Adding a passkey while signed in starts with a touch of one the owner already has.
authRoutes.post('/enroll/step-up', async (c) => {
  const session = await auth.session(c.env, c.req.raw);
  if (!session) throw new CoreError(401, 'unauthenticated', 'Sign in first');
  const { challengeId, options } = await auth.assertionOptions(c.env, ENROLL_PURPOSE, session.owner);
  return c.json({ challenge_id: challengeId, options });
});

authRoutes.post('/enroll/options', async (c) => c.json(await enrollOptions(c.env, c.req.raw, await body(c))));

authRoutes.post('/enroll/verify', async (c) => {
  const { owner, signedIn, passkeyId } = await enrollVerify(c.env, c.req.raw, await body(c));
  if (!signedIn) await signIn(c, owner, passkeyId);
  return c.json({ ok: true });
});

authRoutes.post('/join/options', async (c) => {
  if (await joinLimited(c)) return tooMany();
  const { code, username } = await body(c);
  return c.json(await users.joinOptions(c.env, c.req.raw, { code, username }));
});

authRoutes.post('/join/verify', async (c) => {
  if (await joinLimited(c)) return tooMany();
  const { owner, recovery_code, passkeyId } = await joinVerify(c.env, c.req.raw, await body(c));
  await signIn(c, owner, passkeyId);
  return c.json({ recovery_code });
});

authRoutes.post('/recover/options', async (c) => {
  if (await joinLimited(c)) return tooMany();
  const { username, code, invite } = await body(c);
  return c.json(await users.recoverOptions(c.env, c.req.raw, { username, code, invite }));
});

authRoutes.post('/recover/verify', async (c) => {
  if (await joinLimited(c)) return tooMany();
  const { owner, recovery_code, passkeyId } = await recoverVerify(c.env, c.req.raw, await body(c));
  await signIn(c, owner, passkeyId);
  return c.json({ recovery_code });
});

authRoutes.post('/login/options', async (c) => {
  if (await overLimit(c.env, c.req.raw, 'auth')) return tooMany();
  const { challengeId, options } = await auth.assertionOptions(c.env, 'login');
  return c.json({ challenge_id: challengeId, options });
});

authRoutes.post('/login/verify', async (c) => {
  const { challenge_id, response } = await body(c);
  const { owner, passkeyId } = await auth.verifyAssertion(c.env, String(challenge_id), 'login', response, requestOrigin(c.req.raw));
  await signIn(c, owner, passkeyId);
  return c.json({ ok: true });
});

authRoutes.post('/logout', async (c) => {
  await endSession(c.env, c.req.raw);
  deleteCookie(c, SESSION_COOKIE, { secure: true, path: '/' });
  return c.json({ ok: true });
});
