// A seam between agent access and the super app. The super app's "revoke" calls this.
//
// The `agents` row is what Handroll trusts; the OAuth grant in KV is the library's. This file keeps the two in step.
// It imports routes.ts and routes.ts imports it: keep everything here inside functions.
import { auth } from '../core/auth';
import { oauthApi } from './routes';

/** What a grant carries to every MCP call. `agentId` is added when the client redeems its code. */
export interface AgentProps {
  owner: string;
  agentName: string;
  /** Where consent sent the browser back: what tells two installations of one client apart (see `registerGrant`). */
  redirectUri?: string;
  /** The web app that opens with a first message typed, from where consent sent the browser back. */
  opens?: 'claude' | 'chatgpt' | null;
  agentId?: string;
}

/** Mark the agent revoked and revoke its OAuth grant, so its tokens stop working. */
export async function revokeAgent(env: Env, owner: string, agentId: string): Promise<void> {
  // The row first: every MCP call checks it, so the agent is cut off even while KV still serves its token.
  const row = await env.DB.prepare('UPDATE agents SET revoked = COALESCE(revoked, ?) WHERE id = ? AND owner = ? RETURNING grant_id').bind(Date.now(), agentId, owner).first<{ grant_id: string }>();
  if (row) await oauthApi(env).revokeGrant(row.grant_id, owner);
}

/**
 * A client that names itself with a metadata document: its client_id is the https URL of that document, the same for
 * every installation of the client. A registered client's id is a random string of the library's own making.
 */
const isSharedClient = (clientId: string) => clientId.startsWith('https://');

/** At the code exchange, where the library first tells us the grant's id: create the agents row. */
export async function registerGrant(env: Env, props: AgentProps, clientId: string, grantId: string): Promise<AgentProps> {
  const redirectUri = props.redirectUri ?? null;
  const { id } = await auth.registerAgent(env, { owner: props.owner, name: props.agentName, clientId, grantId, redirectUri, opens: props.opens });
  // Authorizing again replaced the earlier grant, so its row is dead too. The library replaces the grants of the same
  // owner and client, and for a client whose id every installation shares only those made from the same redirect URI:
  // this owner's other installations of it stay connected, and so do their rows.
  await env.DB.prepare('UPDATE agents SET revoked = ?1 WHERE owner = ?2 AND client_id = ?3 AND id != ?4 AND revoked IS NULL AND (?5 = 0 OR redirect_uri = ?6)')
    .bind(Date.now(), props.owner, clientId, id, +isSharedClient(clientId), redirectUri)
    .run();
  return { ...props, agentId: id };
}

/** Whether this grant's agent may still call: not disconnected, and its owner not suspended. */
export async function agentActive(env: Env, props: AgentProps | undefined): Promise<boolean> {
  if (!props?.agentId) return false;
  return !!(await env.DB.prepare('SELECT 1 FROM agents g JOIN users u ON u.id = g.owner WHERE g.id = ? AND g.owner = ? AND g.revoked IS NULL AND u.suspended IS NULL').bind(props.agentId, props.owner).first());
}
