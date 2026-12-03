import type { AppDetail, AppListItem, ApprovalView, ConnectorKeyView, EgressLogView, EventView, Gates, PushDevice, RecordView, ScriptRunView, VersionDiff } from '../../src/contract';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any) {
    super(message);
  }
}

/** `username` is '' for an account that has yet to pick one. `first_run`: there is no user yet. */
export interface Me { signed_in: true; name: string; username: string; admin: boolean; first_run: boolean; approval_view: 'simple' | 'technical'; mcp_url: string; starter: string }
export type TrashedRecord = RecordView & { delete_event: number | null };
/** `opens`: the web app that takes a first message in its address, by where the agent was connected from. */
export interface Agent { id: string; name: string; created: number; opens: 'claude' | 'chatgpt' | null }
/** `current`: this browser signed in with it. */
export interface Passkey { id: string; name: string; created: number; last_used: number | null; current: boolean }
/** A saved key for another service, or a connection to one, and the apps allowed to use it. Never the key itself. */
export type SavedKey = ConnectorKeyView & { used_by: string[] };
export interface Feedback { id: string; type: string; message: string; status: 'new' | 'triaged'; created: number; agent_name: string; app_id: string | null; app_name: string | null }

/** Fired when the server says the session is gone, so the shell can show the sign-in screen. */
export const SIGNED_OUT = 'handroll:signed-out';

export async function call<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: body === undefined ? undefined : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => {
    // It never reached the server (no connection, say): the browser's own words, like "Failed to fetch", are not for a screen.
    throw new ApiError(0, 'Could not reach Handroll. Check your connection and try again.', null);
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(res.status, json?.error?.message ?? 'Something went wrong. Try again.', json);
  }
  return json as T;
}

export const get = {
  me: () => call<Me | { signed_in: false; first_run: boolean }>('/s/me'),
  apps: () => call<{ apps: AppListItem[] }>('/s/apps').then((r) => r.apps),
  app: (ref: string) => call<AppDetail>(`/s/apps/${ref}`),
  /** What making version `to` live would change. */
  diff: (app: string, to: number) => call<VersionDiff>(`/s/apps/${app}/diff?to=${to}`),
  run: (app: string, run: string) => call<ScriptRunView>(`/s/apps/${app}/runs/${run}`),
  pending: () => call<{ approvals: ApprovalView[] }>('/s/approvals?status=pending').then((r) => r.approvals),
  approval: (id: string) => call<ApprovalView>(`/s/approvals/${id}`),
  events: (app?: string | null, cursor?: number | null) => call<{ events: EventView[]; cursor: number | null }>(`/s/events?limit=50${app ? `&app=${app}` : ''}${cursor ? `&cursor=${cursor}` : ''}`),
  trash: (id: string) => call<{ records: TrashedRecord[] }>(`/s/apps/${id}/trash`).then((r) => r.records),
  gates: () => call<Gates>('/s/settings/gates'),
  agents: () => call<{ agents: Agent[] }>('/s/agents').then((r) => r.agents),
  push: () => call<{ public_key: string; devices: PushDevice[] }>('/s/push'),
  passkeys: () => call<{ passkeys: Passkey[] }>('/s/passkeys').then((r) => r.passkeys),
  /** `redirect_url` is the address a service sends the owner back to when they connect it. */
  services: () => call<{ keys: SavedKey[]; redirect_url: string }>('/s/secrets'),
  keys: () => get.services().then((r) => r.keys),
  requests: (id: string) => call<{ requests: EgressLogView[] }>(`/s/apps/${id}/egress`).then((r) => r.requests),
  feedback: () => call<{ feedback: Feedback[] }>('/s/feedback').then((r) => r.feedback),
};
