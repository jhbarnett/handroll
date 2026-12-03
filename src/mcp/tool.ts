import { CLIENT_CAPABILITIES_META_KEY, type CallToolResult, type ClientCapabilities, type ServerContext, type ToolAnnotations } from '@modelcontextprotocol/server';
import { getMcpAuthContext } from 'agents/mcp/server';
import type { z } from 'zod';
import { CoreError, type Actor } from '../contract';
import { ownedAppBySlug } from '../core/apps';
import type { AgentProps } from './grants';

// What every tool is made of. A tool is a thin caller of core: it names itself for people (`title`), says what it
// does to the world (`annotations`), takes strict input and answers with a value that fits its `output` schema.

export type Agent = Extract<Actor, { type: 'agent' }>;

/** One call of one tool: who asks, the Worker's env, and the protocol's view of the request. */
export interface Call {
  actor: Agent;
  env: Env;
  ctx: ServerContext;
}

export interface Tool {
  name: string;
  /** What a person sees in a client's list of tools and on its permission prompt. */
  title: string;
  description: string;
  input: z.ZodObject;
  /** The shape of `structuredContent`. Left out only for a tool whose answer is prose. */
  output?: z.ZodType;
  /**
   * What the tool does to its world, for clients that decide by it whether to ask the person first, run calls side
   * by side, or send a call again after a dropped connection. Every tool states all four.
   */
  annotations: Required<Pick<ToolAnnotations, 'readOnlyHint' | 'destructiveHint' | 'idempotentHint' | 'openWorldHint'>>;
  meta?: Record<string, unknown>;
  run: (args: never, call: Call) => Promise<CallToolResult>;
}

export const tools: Tool[] = [];

/** Adds a tool to the server's list. The order of calls is the order of `tools/list`, the same on every request. */
export const tool = <S extends z.ZodObject>(t: Omit<Tool, 'input' | 'run'> & { input: S; run: (args: z.infer<S>, call: Call) => Promise<CallToolResult> }) => void tools.push(t as unknown as Tool);

// The four kinds of tool, by what they do. `openWorld` is set on the few that reach past Handroll.
/** Changes nothing: safe to run without asking, side by side, and again. */
export const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** Only adds: nothing that exists is replaced or removed. */
export const ADDS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
/** Replaces or removes something that exists. */
export const CHANGES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

/** The agent behind this call. routes.ts has already checked that its agents row is live. */
export function agent(): Agent {
  const props = getMcpAuthContext()?.props as unknown as AgentProps;
  return { type: 'agent', owner: props.owner, id: props.agentId!, name: props.agentName };
}

/** A slug the agent named → the app, if it is this owner's. */
export async function appOf(env: Env, actor: Agent, slug: string) {
  const app = await ownedAppBySlug(env, actor.owner, slug);
  if (!app) throw new CoreError(404, 'not_found', `No app "${slug}". Call list_apps to see the apps that exist.`);
  return app;
}

/** A tool's answer: the value as `structuredContent`, and the same JSON as text for clients that read only text. */
export const ok = (value: object): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value as Record<string, unknown> });

/** A refusal the agent can act on: the same JSON an HTTP caller gets, marked as the tool's error. */
export const refused = (error: CoreError): CallToolResult => ({ ...ok(error.toJSON()), isError: true });

// ---- what the client behind this request can do ----------------------------------------------------------------
//
// Since the 2026-07-28 revision every request says what its client supports, so the answer is read per call and never
// remembered. A request of an earlier revision carries no such envelope and reads as supporting none of it.

export const TASKS = 'io.modelcontextprotocol/tasks';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const capabilities = (ctx: ServerContext) => ((ctx.mcpReq.envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES_META_KEY] ?? {}) as ClientCapabilities;

/** The client follows a long job as a task (the Tasks extension), so the call may be answered with one. */
export const followsTasks = (ctx: ServerContext) => isObject(capabilities(ctx).extensions?.[TASKS]);
