import type { Actor } from '../contract';

export const FEEDBACK_TYPES = ['blocker', 'pitfall', 'dead_end', 'idea'] as const;

/** The one place outside core that runs SQL: an agent's note to the platform, read in the super app. */
export async function submitFeedback(env: Env, actor: Actor, f: { type: (typeof FEEDBACK_TYPES)[number]; message: string; appId: string | null }) {
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO feedback (id, owner, agent_id, agent_name, app_id, type, message, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, actor.owner, actor.id, actor.name, f.appId, f.type, f.message, Date.now())
    .run();
  return { id };
}
