import { CoreError, type Actor, type ApprovalsCore, type Gates } from '../contract';
import { approvalView, apps, commit, gatesOf, guard, plan, type ApprovalRow, type Author } from './apps';
import { DEFAULT_GATES } from './auth';
import { users } from './users';

/** The rows an actor may see: the owner's session all of them, an agent only what it asked for. */
function mine(actor: Actor) {
  if (actor.type !== 'session' && actor.type !== 'agent') throw new CoreError(403, 'forbidden', 'App tokens cannot see approvals');
  return { owner: actor.owner, agent: actor.type === 'agent' ? actor.id : null };
}

async function load(env: Env, actor: Actor, id: string) {
  const { owner, agent } = mine(actor);
  const row = await env.DB.prepare('SELECT * FROM approvals WHERE id = ?1 AND owner = ?2 AND (?3 IS NULL OR agent_id = ?3)').bind(id, owner, agent).first<ApprovalRow>();
  if (!row) throw new CoreError(404, 'not_found', `No approval "${id}"`);
  return row;
}

export const approvals: ApprovalsCore = {
  async get(env, actor, id) {
    return approvalView(env, await load(env, actor, id), await users.usernameOf(env, actor.owner));
  },

  async list(env, actor, status) {
    const { owner, agent } = mine(actor);
    const rows = await env.DB.prepare('SELECT * FROM approvals WHERE owner = ?1 AND (?2 IS NULL OR agent_id = ?2) AND (?3 IS NULL OR status = ?3) ORDER BY created DESC').bind(owner, agent, status ?? null).all<ApprovalRow>();
    const username = await users.usernameOf(env, owner);
    return rows.results.map((row) => approvalView(env, row, username));
  },

  async decide(env, actor, id, approve) {
    if (actor.type !== 'session') throw new CoreError(403, 'forbidden', 'Only the owner, signed in with a passkey, can decide an approval');
    const row = await load(env, actor, id);
    const decided = async () => {
      const now = await load(env, actor, id);
      return now.status === 'pending' ? null : new CoreError(409, 'conflict', `This approval was already ${now.status}`);
    };
    if (row.status !== 'pending') throw (await decided())!;
    // Settling comes first in each batch, guarded on 'pending': of two decisions racing, exactly one commits, so the change applies at most once.
    const settle = (status: 'approved' | 'denied', result: unknown, appId: string | null) => [
      env.DB.prepare("UPDATE approvals SET status = ?, result = ?, app_id = COALESCE(app_id, ?), decided = ? WHERE id = ? AND status = 'pending'").bind(status, result === null ? null : JSON.stringify(result), appId, Date.now(), id),
      guard(env, 'changes() = 1'),
    ];
    const deny = async (result: unknown) => {
      try {
        await commit(env, settle('denied', result, null));
      } catch (error) {
        throw (await decided()) ?? error;
      }
    };

    if (!approve) {
      await deny(null);
      return approvals.get(env, actor, id);
    }
    // The change is the agent's: its events carry the agent who asked, not the session that said yes.
    const agent: Author = { type: 'agent', owner: row.owner, id: row.agent_id, name: row.agent_name };
    const payload = JSON.parse(row.payload);
    let appId: string;
    try {
      const change = await plan(env, agent, payload, row.app_id); // validated again: the world may have moved since it was asked
      try {
        await commit(env, [...settle('approved', null, change.appId), ...change.statements]);
      } catch (error) {
        const lost = await decided();
        if (lost) throw lost;
        // Something moved between planning and the batch: planning again says what, if it can.
        throw await plan(env, agent, payload, row.app_id).then(() => error, (why) => why);
      }
      appId = change.appId;
      await change.after?.(); // what the change does outside D1: the repo of a copy. It never rejects.
    } catch (error) {
      if (!(error instanceof CoreError)) throw error;
      await deny(error.toJSON()); // throws "already decided" instead when another decision won
      throw error;
    }
    await env.DB.prepare('UPDATE approvals SET result = ? WHERE id = ?').bind(JSON.stringify(await apps.get(env, actor, appId)), id).run();
    return approvals.get(env, actor, id);
  },

  gates: gatesOf,

  async setGates(env, actor, gates) {
    if (actor.type !== 'session') throw new CoreError(403, 'forbidden', 'Only the owner can change what needs approval');
    const next = {} as Gates;
    for (const key of Object.keys(DEFAULT_GATES) as (keyof Gates)[]) {
      if (typeof gates?.[key] !== 'boolean') throw new CoreError(422, 'invalid', `${key} must be true or false`, { field: key });
      next[key] = gates[key];
    }
    await env.DB.prepare('INSERT INTO settings (owner, gates) VALUES (?, ?) ON CONFLICT (owner) DO UPDATE SET gates = excluded.gates').bind(actor.owner, JSON.stringify(next)).run();
    return next;
  },
};
