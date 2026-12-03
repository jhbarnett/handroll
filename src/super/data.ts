import { Hono } from 'hono';
import type { Actor } from '../contract';

// Export, account removal and feedback from people: `GET /s/export`, `POST /s/account/remove`, `POST /s/feedback`, and the admin's `GET /s/admin/feedback` and `POST /s/admin/users/:id/release-username`. Not written yet.
// Mounted at /s by src/super/api.ts, after its session check: `c.var.me` is the signed-in session. Paths here are written in full.
export const data = new Hono<{ Bindings: Env; Variables: { me: Extract<Actor, { type: 'session' }> } }>();
