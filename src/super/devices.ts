import { Hono } from 'hono';
import type { Actor } from '../contract';

// An app's signed-in devices: `GET /s/apps/:id/devices`, `DELETE /s/apps/:id/devices/:id`. Not written yet.
// Mounted at /s by src/super/api.ts, after its session check: `c.var.me` is the signed-in session. Paths here are written in full.
export const devices = new Hono<{ Bindings: Env; Variables: { me: Extract<Actor, { type: 'session' }> } }>();
