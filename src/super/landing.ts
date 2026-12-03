import { Hono } from 'hono';
import { TOO_MANY, overLimit, tooManyHeaders } from '../core/ratelimit';

// The public face of the super host: the landing page at `/` for anyone without a session, and its waitlist form.
// A browser holding a session cookie gets the super app at `/` as before; signing in lives at `/signin`.
// The page is static (web/public/landing.html). Its one script, for a Copy button and to keep the waitlist's
// confirmation in view, is a file from the same origin, so the super host's CSP holds unchanged.

// The email inputs carry the same rule as a `pattern`, so a browser stops an address this would refuse before sending it.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The asset request to answer `/` with when there is no session, or null when the super app should answer. */
export function landingRequest(req: Request, signedIn: boolean) {
  const url = new URL(req.url);
  if (url.pathname !== '/' || signedIn) return null;
  url.pathname = '/landing'; // the assets binding serves landing.html here (auto trailing slash drops `.html`)
  return new Request(url, req);
}

export const landingRoutes = new Hono<{ Bindings: Env }>();

// A plain form post, answered with a redirect back to the page, whose CSS shows the outcome from the fragment.
// The page has a form at the top and one at the end (`from=end`); each has its own outcome, so the browser comes back
// to the form that was used rather than jumping to the top.
landingRoutes.post('/waitlist', async (c) => {
  if (await overLimit(c.env, c.req.raw, 'signup')) return c.text(TOO_MANY, 429, tooManyHeaders);
  const form = await c.req.parseBody();
  const end = form.from === 'end' ? '-end' : '';
  // The hidden "fax_number" field is for bots: a person never sees or fills it, and its name avoids browser profile
  // autofill (which often populates fields named "website"). Answer as if it worked.
  if (typeof form.fax_number === 'string' && form.fax_number !== '') return c.redirect(`/#joined${end}`, 303);
  const email = typeof form.email === 'string' ? form.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL.test(email)) return c.redirect(`/#invalid${end}`, 303);
  await c.env.DB.prepare('INSERT OR IGNORE INTO waitlist (email, created) VALUES (?, ?)').bind(email, Date.now()).run();
  return c.redirect(`/#joined${end}`, 303);
});
