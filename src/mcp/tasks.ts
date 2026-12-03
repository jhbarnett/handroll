import { MissingRequiredClientCapabilityError, ProtocolError, ProtocolErrorCode, type McpServer, type ServerContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { CoreError } from '../contract';
import { approvals } from '../core/approvals';
import { approvalIdOf, taskOf } from './gated';
import { TASKS, agent, followsTasks } from './tool';

// The Tasks extension (io.modelcontextprotocol/tasks): a call that waits for the owner's approval is answered with a
// task, and these three methods are how the client follows it. A task here is nothing but an approval seen through
// the protocol's eyes: no table, no queue. Its id names the approval, every request is checked against the agent that
// asked (`approvals.get`), and what it reports is read from the approval's row on each request, on any instance.

/** The header that mirrors `params.taskId`, for anything in front of the Worker that routes by it. Hex and dashes, so never encoded. */
const HEADER_MISMATCH = -32020;

const taskParams = z.looseObject({ taskId: z.string() });

/** The approval behind a task request: the agent's own, or the protocol's "no such task". */
async function approvalOf(taskId: string, ctx: ServerContext, env: Env) {
  // A client that never said it follows tasks was never given one.
  if (!followsTasks(ctx)) throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { extensions: { [TASKS]: {} } } });
  const mirrored = ctx.http?.req?.headers.get('mcp-name');
  if (mirrored != null && mirrored !== taskId) throw new ProtocolError(HEADER_MISMATCH, `Header mismatch: Mcp-Name header value '${mirrored}' does not match body value '${taskId}'`);
  const id = approvalIdOf(taskId);
  const actor = agent();
  const approval = id && (await approvals.get(env, actor, id).catch((error) => (error instanceof CoreError && error.code === 'not_found' ? null : Promise.reject(error))));
  if (!approval) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Failed to retrieve task: Task not found');
  return { approval, actor };
}

/** Serves the task methods on `mcp` and says so in its capabilities. Before the server connects. */
export function attachTasks(mcp: McpServer, env: Env) {
  const { server } = mcp;
  server.registerCapabilities({ extensions: { [TASKS]: {} } });

  server.setRequestHandler('tasks/get', { params: taskParams }, async ({ taskId }, ctx) => {
    const { approval, actor } = await approvalOf(taskId, ctx, env);
    return taskOf(env, actor, approval);
  });

  // A task here never asks the client anything (see gated.ts), so there is no answer to take: acknowledged.
  server.setRequestHandler('tasks/update', { params: taskParams }, async ({ taskId }, ctx) => {
    await approvalOf(taskId, ctx, env);
    return {};
  });

  // Acknowledged, and nothing more. Stopping a task in the client ends the following, not the request: it is the
  // owner's to decide, they may be about to approve from their phone, and get_approval finds its outcome.
  server.setRequestHandler('tasks/cancel', { params: taskParams }, async ({ taskId }, ctx) => {
    await approvalOf(taskId, ctx, env);
    return {};
  });
}
