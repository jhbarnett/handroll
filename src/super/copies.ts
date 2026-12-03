import { Hono } from 'hono';
import type { Actor } from '../contract';

// Copy links: `POST /s/apps/:id/copies`, `GET /s/copies/:code`, `POST /s/copies/:code/accept`. Not written yet.
// Mounted at /s by src/super/api.ts, after its session check: `c.var.me` is the signed-in session. Paths here are written in full.
export const copies = new Hono<{ Bindings: Env; Variables: { me: Extract<Actor, { type: 'session' }> } }>();
