import type { CallToolResult } from '@modelcontextprotocol/server';
import { waitUntil } from 'cloudflare:workers';
import { CoreError, type AppDetail, type ApprovalView, type Gated } from '../contract';
import { apps } from '../core/apps';
import { push } from '../core/push';
import { appView, approvalBrief } from './schemas';
import { followsTasks, ok, type Agent, type Call } from './tool';

// A change that needs the owner's yes. Core leaves an approval and the owner decides on a passkey-protected page;
// this file is how the agent's client learns of it and of the outcome. Two ways, the better the request allows:
//
//  1. A task (the Tasks extension). The call is answered at once with a task; the client follows it with tasks/get
//     while the agent goes on working, and gets the tool's result when the owner has decided. Minutes or days.
//  2. The plain answer: pending, with the link for the agent to pass on and the id to ask about later (get_approval).
//
// In both the approval is the only state: it is in D1 before the call is answered, the owner's phone hears of it,
// and get_approval and list_approvals find it whatever became of the client's task.
//
// Neither way asks the client a question, so the link is never an elicitation and a task is never "input_required".
// A client says it can show a link on connections where nobody is there to see one (a scheduled run, a session
// watched from somewhere its dialogs do not reach): the call would then be held until it times out, with the
// approval's id lost to the agent, and a task that asks is cancelled outright. Waiting must never depend on a
// person being in front of the agent's client: the owner may be on their phone.

/**
 * One approval as the agent should read it. An approved one reads like a call that applied at once: the app as it is
 * now, as this agent sees it.
 */
export async function settled(env: Env, actor: Agent, a: ApprovalView) {
  if (a.status === 'approved') {
    const app = a.app_id ? await apps.get(env, actor, a.app_id).catch((error) => (error instanceof CoreError && error.code === 'not_found' ? null : Promise.reject(error))) : null;
    return app ? { status: 'applied' as const, value: appView(app) } : { status: 'applied' as const, message: 'The change was applied. The app has since been removed.' };
  }
  const message =
    a.status === 'pending'
      ? `Nothing has changed yet: this waits for the user's approval at ${a.url} . Only they can approve, on that page, with their passkey. Give them the link. To learn the outcome, call get_approval with approval_id "${a.id}".`
      : 'This request was not applied: the user denied it, or it could no longer be applied (see approval.result). Do not send it again unchanged; ask the user what they want.';
  return { status: a.status === 'pending' ? ('pending' as const) : ('denied' as const), approval: approvalBrief(a), message };
}

const outcome = async (env: Env, actor: Agent, g: Gated<AppDetail>) => (g.status === 'applied' ? { status: g.status, value: appView(g.value) } : settled(env, actor, g.approval));

// ---- the approval as a task ------------------------------------------------------------------------------------

const TASK_ID = /^apr-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const taskIdOf = (approvalId: string) => `apr-${approvalId}`;
/** The approval a task id names, or null for an id this server never gave out. */
export const approvalIdOf = (taskId: string) => TASK_ID.exec(taskId)?.[1] ?? null;

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The approval as the task that follows it: working while the owner has not decided, completed once they have, with
 * the result the tool would have given. An approval is kept for good, so the task never expires.
 */
export async function taskOf(env: Env, actor: Agent, a: ApprovalView) {
  const task = { taskId: taskIdOf(a.id), createdAt: iso(a.created), lastUpdatedAt: iso(a.decided ?? a.created), ttlMs: null };
  if (a.status !== 'pending') return { ...task, status: 'completed' as const, statusMessage: a.status === 'approved' ? 'The user approved it.' : 'The user did not approve it.', result: ok(await settled(env, actor, a)) };
  // People decide in seconds when they are there and in hours when they are not: ask often at first, then rarely.
  const age = Date.now() - a.created;
  return { ...task, status: 'working' as const, statusMessage: `Waiting for the user to approve at ${a.url}`, pollIntervalMs: age < 120_000 ? 3_000 : age < 600_000 ? 10_000 : 30_000 };
}

/**
 * The answer to a tools/call that became a task: the task, and with it the tool's own "pending" answer, as any
 * result of the tool carries one. A client that follows the task has no use for that answer; one that shows it to
 * its model has told it where the user approves; and the tool's result schema holds for every answer the tool gives.
 */
async function created(env: Env, actor: Agent, a: ApprovalView) {
  // The SDK's types know the result types of the core protocol; "task" is the extension's.
  return { ...ok(await settled(env, actor, a)), resultType: 'task', ...(await taskOf(env, actor, a)) } as unknown as CallToolResult;
}

// ---- the tool's side -----------------------------------------------------------------------------------------

/** Makes one gated change and answers in the better way this request's client can take. */
export async function gated({ env, actor, ctx }: Call, change: () => Promise<Gated<AppDetail>>): Promise<CallToolResult> {
  const result = await change();
  if (result.status !== 'pending') return ok(await outcome(env, actor, result));
  const { approval } = result;
  waitUntil(push.notifyApproval(env, actor.owner, approval)); // the owner's phone hears of it; the call does not wait
  return followsTasks(ctx) ? created(env, actor, approval) : ok(await settled(env, actor, approval));
}
