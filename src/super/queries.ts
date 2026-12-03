// The only SQL outside src/core: the few reads and one write the super app needs that core does not offer.
// Every query is scoped by owner.
import { CoreError, type EgressLogView } from '../contract';

export type AgentRow = { id: string; name: string; created: number; opens: 'claude' | 'chatgpt' | null };
export type PasskeyRow = { id: string; name: string; created: number; last_used: number | null };
export type FeedbackRow = { id: string; type: string; message: string; status: 'new' | 'triaged'; created: number; agent_name: string; app_id: string | null; app_name: string | null };

export const hasUser = async (env: Env) => !!(await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first());

export const isAdmin = async (env: Env, owner: string) => !!(await env.DB.prepare('SELECT 1 FROM users WHERE id = ? AND admin = 1').bind(owner).first());

export async function agents(env: Env, owner: string) {
  return (await env.DB.prepare('SELECT id, name, created, opens FROM agents WHERE owner = ? AND revoked IS NULL ORDER BY created DESC').bind(owner).all<AgentRow>()).results;
}

export async function agentExists(env: Env, owner: string, id: string) {
  if (!(await env.DB.prepare('SELECT 1 FROM agents WHERE id = ? AND owner = ? AND revoked IS NULL').bind(id, owner).first())) throw new CoreError(404, 'not_found', 'No such agent');
}

export async function passkeys(env: Env, owner: string) {
  return (await env.DB.prepare('SELECT id, name, created, last_used FROM passkeys WHERE owner = ? ORDER BY created').bind(owner).all<PasskeyRow>()).results;
}

export async function feedback(env: Env, owner: string) {
  return (
    await env.DB.prepare(
      `SELECT f.id, f.type, f.message, f.status, f.created, f.agent_name, f.app_id, a.name AS app_name
         FROM feedback f LEFT JOIN apps a ON a.id = f.app_id WHERE f.owner = ? ORDER BY f.status DESC, f.created DESC LIMIT 200`,
    ).bind(owner).all<FeedbackRow>()
  ).results;
}

export async function triage(env: Env, owner: string, id: string) {
  const done = await env.DB.prepare("UPDATE feedback SET status = 'triaged' WHERE id = ? AND owner = ?").bind(id, owner).run();
  if (!done.meta.changes) throw new CoreError(404, 'not_found', 'No such feedback');
}

/** For each trashed record, the delete event that "Restore" undoes. */
export async function deleteEvents(env: Env, owner: string, appId: string, recordIds: string[]) {
  if (!recordIds.length) return new Map<string, number>();
  const { results } = await env.DB.prepare(
    `SELECT record_id, MAX(id) AS id FROM events WHERE owner = ? AND app_id = ? AND action = 'record.delete' AND undone_by IS NULL AND record_id IN (${recordIds.map(() => '?').join(',')}) GROUP BY record_id`,
  ).bind(owner, appId, ...recordIds).all<{ record_id: string; id: number }>();
  return new Map(results.map((r) => [r.record_id, r.id]));
}

export async function icon(env: Env, owner: string, appId: string) {
  return env.DB.prepare('SELECT icon FROM apps WHERE id = ? AND owner = ? AND deleted IS NULL').bind(appId, owner).first<string>('icon');
}

/** The last 100 requests an app's script made or tried, newest first. `egress_log` is written by `Egress` and read only here. */
export async function egress(env: Env, owner: string, appId: string): Promise<EgressLogView[]> {
  const [app, log] = await env.DB.batch<Omit<EgressLogView, 'allowed'> & { allowed: number }>([
    env.DB.prepare('SELECT 1 FROM apps WHERE id = ? AND owner = ? AND deleted IS NULL').bind(appId, owner),
    env.DB.prepare('SELECT id, method, host, path, allowed, status, created FROM egress_log WHERE owner = ? AND app_id = ? ORDER BY created DESC, id DESC LIMIT 100').bind(owner, appId),
  ]);
  if (!app.results.length) throw new CoreError(404, 'not_found', 'No such app');
  return log.results.map((r) => ({ ...r, allowed: !!r.allowed }));
}

/** For each connector key name, the apps whose script grants name it. */
export async function keyUsers(env: Env, owner: string) {
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT json_extract(h.value, '$.secret') AS key, a.name AS app
       FROM scripts s JOIN apps a ON a.id = s.app_id AND a.deleted IS NULL, json_each(s.grants, '$.hosts') h
      WHERE s.owner = ? AND json_extract(h.value, '$.secret') IS NOT NULL ORDER BY a.name`,
  ).bind(owner).all<{ key: string; app: string }>();
  const users = new Map<string, string[]>();
  for (const r of results) users.set(r.key, [...(users.get(r.key) ?? []), r.app]);
  return users;
}
