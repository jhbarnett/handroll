import { z } from 'zod';
import { CoreError, LIMITS } from '../../contract';
import { apps } from '../../core/apps';
import { approvals } from '../../core/approvals';
import { auth, originOf } from '../../core/auth';
import { blobs } from '../../core/blobs';
import { users } from '../../core/users';
import { appHost } from '../../host';
import { gated, settled } from '../gated';
import { MB, appAccent, appBrief, appBriefView, appDetail, appGrants, appIcon, appName, appSummary, appView, approvalBrief, approvalList, fileEntry, gated as gatedOutput, gatedAsked, kindDef, reason, recordGrants, slug } from '../schemas';
import { GUIDE_SECTIONS, guideSection } from '../skills';
import { ADDS, CHANGES, READS, appOf, ok, tool } from '../tool';

// Apps: looking at them, creating them, writing their files, publishing, and the changes that wait for the owner.

const PREVIEW_TTL_MS = 3_600_000;
const NEEDS_APPROVAL = 'Needs the user\'s approval unless they turned that off: until they approve, the result is "pending" and nothing has changed.';

// A tool, because tools are the one MCP feature every client hands to its model. Clients that load skills get the same
// text as the skill, a file at a time.
tool({
  name: 'read_guide',
  title: 'Read the app authoring guide',
  description:
    'The authoring guide for Handroll apps: how to decide an app with the user, the work you keep doing with its records, the files an app is made of, the data client, the component library, the preview cycle and good practice. Without "section" it returns the core guide, which says when to read each other section. Read it before proposing an app or writing app files. The same text is the skill "build-a-handroll-app", for clients that load skills.',
  input: z.strictObject({ section: z.enum(GUIDE_SECTIONS).optional().describe('One part of the guide in full: "scripts" (an app\'s server-side script.js), "ai" (a script asking an AI model), "connectors" (a script reaching another service), "git" (working on an app with git). Leave it out for the core guide.') }),
  annotations: READS,
  // Prose that the agent is meant to read whole: let clients that cut long results keep it in the conversation.
  meta: { 'anthropic/maxResultSizeChars': 200_000 },
  run: async ({ section }) => ({ content: [{ type: 'text', text: guideSection(section) }] }),
});

tool({
  name: 'list_apps',
  title: 'List apps',
  description: 'List the user\'s Handroll apps: slug, name, URL, and which version is live or in draft.',
  input: z.strictObject({}),
  output: z.looseObject({ apps: z.array(appSummary).describe('By name.') }),
  annotations: READS,
  run: async (_, { env, actor }) => ok({ apps: await apps.list(env, actor) }),
});

tool({
  name: 'get_app',
  title: 'Get an app',
  description:
    'Everything about one app: its kinds with their JSON Schemas and record counts, what the installed app may do (grants), the version history, the files of the draft (or of the live version when there is no draft), its script\'s grants and last runs, its git state, and your requests for it that still wait for the user.',
  input: z.strictObject({ app: slug }),
  output: appDetail,
  annotations: READS,
  run: async ({ app }, { env, actor }) => ok(appView(await apps.get(env, actor, (await appOf(env, actor, app)).id))),
});

// ---- files -------------------------------------------------------------------

/** The most bytes get_app_file returns as base64: a larger binary costs the agent more context than it is worth. */
const BASE64_READ_BYTES = 1_000_000;

type FileInput = string | { base64: string } | null;

function fromBase64(path: string, base64: string) {
  try {
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    throw new CoreError(422, 'invalid', `files["${path}"].base64 is not valid base64. Send the file's bytes in standard base64 (A-Z, a-z, 0-9, +, /, = padding), with no data: URL prefix.`, { field: `files.${path}` });
  }
}

function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** What write_app_files' `files` hand to core: text as it is, base64 as bytes, null to delete. */
const decoded = (files: Record<string, FileInput> = {}) =>
  Object.fromEntries(Object.entries(files).map(([path, value]) => [path, value !== null && typeof value === 'object' ? fromBase64(path, value.base64) : value]));

/**
 * One file of the draft (else live) with its bytes, or null. `text` is set when the file is text: its content
 * type is a text one (core gives those a utf-8 charset) or unknown (octet-stream), and the bytes are valid UTF-8.
 */
async function readFile(env: Env, appId: string, path: string, maxBinary = Infinity) {
  const entry = await apps.entry(env, appId, path, true);
  if (!entry) return null;
  const textual = /charset=utf-8|^application\/octet-stream$/.test(entry.content_type);
  if (!textual && entry.size > maxBinary) return { entry };
  const body = await blobs.get(env, entry.blob);
  if (!body) throw new CoreError(404, 'not_found', `The content of "${path}" is missing from storage. Upload the file again with write_app_files.`);
  const bytes = new Uint8Array(await new Response(body).arrayBuffer());
  let text: string | undefined;
  if (textual) {
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      // not text after all
    }
  }
  return { entry, bytes, text };
}

/** The full new text of each file named in `edits`: every old_string must occur exactly once. */
async function edited(env: Env, appId: string, files: Record<string, FileInput> | undefined, edits: { path: string; old_string: string; new_string: string }[] = []) {
  const out: Record<string, string> = {};
  for (const [i, { path, old_string, new_string }] of edits.entries()) {
    if (files && path in files) throw new CoreError(400, 'bad_request', `"${path}" is in both files and edits. Send its full text in files, or edit it, not both.`);
    let text = out[path];
    if (text === undefined) {
      const found = await readFile(env, appId, path);
      if (!found) throw new CoreError(404, 'not_found', `edits[${i}]: no file "${path}" to edit. get_app lists the files.`);
      if (found.text === undefined) throw new CoreError(422, 'invalid', `edits[${i}]: "${path}" (${found.entry.content_type}) is not UTF-8 text, so it cannot be edited. Replace the whole file with files: {"${path}": {"base64": "..."}}.`, { field: `edits.${i}.path` });
      text = found.text;
    }
    const count = text.split(old_string).length - 1;
    if (count !== 1) throw new CoreError(409, 'conflict', `edits[${i}]: old_string occurs ${count} times in "${path}"; it must occur exactly once. ${count ? 'Include more surrounding text.' : 'Read the current text with get_app_file.'}`, { path, occurrences: count });
    out[path] = text.replace(old_string, () => new_string);
  }
  return out;
}

tool({
  name: 'get_app_file',
  title: 'Read an app file',
  description: `Read one file of an app: from the draft when there is one, otherwise from the live version. A text file comes back in "content"; any other file in "base64". A file that is not text and is larger than ${MB(BASE64_READ_BYTES)} is refused, with its blob, size and content type in the error.`,
  input: z.strictObject({ app: slug, path: z.string().describe('A path from get_app\'s "files", for example "app.js".') }),
  output: z.looseObject({ ...fileEntry.shape, content: z.string().optional().describe('The text of a text file.'), base64: z.string().optional().describe('The bytes of any other file, in standard base64.') }),
  annotations: READS,
  // A source file is read to be edited: let clients that cut long results keep one whole.
  meta: { 'anthropic/maxResultSizeChars': 500_000 },
  run: async ({ app: appSlug, path }, { env, actor }) => {
    const app = await appOf(env, actor, appSlug);
    const found = await readFile(env, app.id, path, BASE64_READ_BYTES);
    if (!found) throw new CoreError(404, 'not_found', `No file "${path}" in this app. get_app lists its files.`);
    const { entry, bytes, text } = found;
    if (!bytes) throw new CoreError(422, 'invalid', `"${path}" is ${entry.size} bytes of ${entry.content_type}; get_app_file returns a file that is not text only up to ${MB(BASE64_READ_BYTES)}. Its blob (sha-256) is ${entry.blob}, which tells you whether it is the file you expect; to see it, open the preview_app URL and load /${path} there.`, { field: 'path', ...entry });
    return ok({ path, ...(text === undefined ? { base64: toBase64(bytes) } : { content: text }), blob: entry.blob, size: entry.size, content_type: entry.content_type });
  },
});

tool({
  name: 'write_app_files',
  title: 'Write app files',
  description:
    'Write files to an app\'s draft: upload whole files, delete files, or change part of a text file with "edits". A draft is started from the live version if there is none. Applies at once and needs no approval: nobody sees a draft until publish_app. Nothing is written if any file or edit is refused. The file "script.js" at the root is the app\'s server script and is never served to the browser.',
  input: z.strictObject({
    app: slug,
    files: z
      .record(z.string(), z.union([z.string(), z.strictObject({ base64: z.string().describe('The file\'s bytes in standard base64, with no data: URL prefix.') }), z.null()]))
      .optional()
      .describe(`Draft files by path (for example "index.html", "img/logo.png"): the file's full text as a string, {"base64": "..."} for a file that is not text (an image, a font, wasm), or null to delete it. Paths you do not name are kept. Any file type; the content type comes from the extension. At most ${MB(LIMITS.file_bytes)} per file, and ${MB(LIMITS.version_bytes)} and ${LIMITS.version_files} files for a version; one call's whole request is at most 4 MB, which is about 3 MB of bytes once they are base64, so send large files one to a call. A path is letters, digits, ".", "_", "-", "@" and "+" in segments joined by "/".`),
    edits: z
      .array(z.strictObject({ path: z.string().describe('The file to edit.'), old_string: z.string().min(1).describe('Text that occurs exactly once in the file.'), new_string: z.string().describe('What replaces it; empty deletes it.') }))
      .optional()
      .describe('Small changes to text files already in the draft (or live version): in "path", replace "old_string" with "new_string". old_string must occur exactly once, so include enough surrounding text; get_app_file returns the current text. Edits to one path apply in order. A path may not appear in both "files" and "edits".'),
    note: z.string().max(200).optional().describe('A short note on this draft, shown in the version history.'),
  }),
  output: z.looseObject({ app: appBrief }),
  // Sending the same files again leaves the same draft, and the same edit a second time changes nothing (it no longer matches).
  annotations: { ...CHANGES, idempotentHint: true },
  run: async ({ app: appSlug, files, edits, note }, { env, actor }) => {
    if (!files && !edits) throw new CoreError(400, 'bad_request', 'write_app_files needs "files" or "edits".');
    const app = await appOf(env, actor, appSlug);
    return ok({ app: appBriefView(await apps.writeFiles(env, actor, app.id, { ...decoded(files), ...(await edited(env, app.id, files, edits)) }, note)) });
  },
});

tool({
  name: 'preview_app',
  title: 'Preview a draft',
  description: 'Get a private link to an app\'s draft, to look at before publishing. The link opens once, in one browser, which then keeps the preview for an hour; it acts as you: it reads and writes the app\'s real records. Refused when the app has no draft.',
  input: z.strictObject({ app: slug }),
  output: z.looseObject({ url: z.string().describe('Open it in a browser you control. It carries the access, so it is not for the user.'), expires_in_seconds: z.number().int(), message: z.string() }),
  // It mints an access link each time, and changes nothing else.
  annotations: { ...ADDS, idempotentHint: true },
  run: async ({ app: appSlug }, { env, actor }) => {
    const app = await appOf(env, actor, appSlug);
    if (app.draft_version === null) throw new CoreError(409, 'conflict', 'This app has no draft to preview. Upload files with write_app_files first; that starts a draft.');
    const token = await auth.issueAppToken(env, { owner: actor.owner, appId: app.id, type: 'preview', actorId: actor.id, actorName: actor.name, ttlMs: PREVIEW_TTL_MS });
    return ok({
      url: `${originOf(appHost(env, app.slug, await users.usernameOf(env, actor.owner), true))}/?t=${token}`,
      expires_in_seconds: PREVIEW_TTL_MS / 1000,
      message: 'Open this URL in your own browser (a browser tool or headless browser you control; do not send it to the user). It opens once: that browser keeps the preview for an hour, and another browser needs a new link. Look at the page, try the app, and check the console for errors. Then fix what you find with write_app_files and call preview_app again. Publish only once you have seen it work.',
    });
  },
});

// ---- changes that wait for the owner ---------------------------------------------------

tool({
  name: 'create_app',
  title: 'Create an app',
  description: `Create a new app: its name, icon, colour, the kinds of record it stores and what the installed app may do with them (grants). No files yet: write_app_files uploads them afterwards. Settle these with the user first, as the guide's "Deciding the app with the user" says: a kind only grows, each later change to the name, icon or colour is another approval, and the slug never changes. ${NEEDS_APPROVAL}`,
  input: z.strictObject({
    slug: z.string().describe('Lowercase letters and digits, starting with a letter, 2 to 31 characters. Becomes the app\'s hostname, so it cannot change later.'),
    name: appName,
    icon: appIcon,
    accent: appAccent,
    kinds: z.array(kindDef).describe('The kinds of record this app stores. At least one.'),
    grants: appGrants,
    reason,
  }),
  output: gatedOutput,
  annotations: ADDS,
  run: async ({ reason, ...input }, call) => gated(call, () => apps.create(call.env, call.actor, input, reason)),
});

tool({
  name: 'publish_app',
  title: 'Publish an app',
  description: `Make the draft the live version the installed app serves, or with "version" make an earlier version live again. ${NEEDS_APPROVAL} The user is shown what changes file by file, and the request holds to those exact files: change the draft before they decide and you ask again. Commits pushed with git are not in the draft until git_sync, and publishing a draft with an unsynced push is refused.`,
  input: z.strictObject({
    app: slug,
    version: z.number().int().optional().describe('An earlier version number from get_app\'s "versions" to make live again (rollback). Leave it out to publish the current draft.'),
    reason,
  }),
  output: gatedOutput,
  annotations: CHANGES,
  run: async ({ app, version, reason }, call) => gated(call, async () => apps.publish(call.env, call.actor, (await appOf(call.env, call.actor, app)).id, version, reason)),
});

tool({
  name: 'change_app_kinds',
  title: 'Change what an app stores',
  description: `Add kinds of record to an app, or add optional fields to a kind it has. A change must be additive: one that would invalidate existing records is refused, with the reason. ${NEEDS_APPROVAL}`,
  input: z.strictObject({
    app: slug,
    kinds: z.array(kindDef).min(1).describe('The full new definition of each kind you are adding or changing. Kinds you do not name are kept.'),
    grants: z
      .strictObject({ records: recordGrants })
      .optional()
      .describe('For kinds this call adds only: what the installed app may do with each, {"records": {"<kind>": "read" or "write"}}. It is approved together with the kinds. Access to kinds that already exist is changed with change_app_grants.'),
    reason,
  }),
  output: gatedOutput,
  annotations: ADDS,
  run: async ({ app, kinds, grants, reason }, call) => gated(call, async () => apps.changeKinds(call.env, call.actor, (await appOf(call.env, call.actor, app)).id, kinds, reason, grants?.records)),
});

tool({
  name: 'change_app_grants',
  title: 'Change what the installed app may do',
  description:
    'Set what the installed app (the app\'s own pages) may do: its access to each kind of record, and whether it appears in the device\'s share sheet. The set is whole: a kind you leave out loses its access, and share_target left out is false, so start from the "grants" get_app returns. Adding anything (access to a kind, "write" where it had "read", share_target) needs the user\'s approval by default: until they approve, the result is "pending" and nothing has changed. A change that only removes applies at once.',
  input: z.strictObject({ app: slug, grants: appGrants, reason }),
  output: gatedOutput,
  annotations: CHANGES,
  run: async ({ app, grants, reason }, call) => gated(call, async () => apps.changeGrants(call.env, call.actor, (await appOf(call.env, call.actor, app)).id, grants, reason)),
});

tool({
  name: 'change_app_identity',
  title: 'Rename or restyle an app',
  description: `Change an app's name, icon or accent colour: what it is called and how it looks. The slug and address never change. ${NEEDS_APPROVAL}`,
  input: z.strictObject({ app: slug, name: appName.optional(), icon: appIcon.optional(), accent: appAccent.optional(), reason }),
  output: gatedOutput,
  annotations: CHANGES,
  run: async ({ app, name, icon, accent, reason }, call) => {
    if (name === undefined && icon === undefined && accent === undefined) throw new CoreError(400, 'bad_request', 'change_app_identity needs "name", "icon" or "accent".');
    return gated(call, async () => apps.changeIdentity(call.env, call.actor, (await appOf(call.env, call.actor, app)).id, { name, icon, accent }, reason));
  },
});

// ---- approvals -------------------------------------------------------------------

tool({
  name: 'get_approval',
  title: 'Check an approval',
  description: 'Check one of your requests for the user\'s approval: still pending, denied, or applied, with the app as it is now. Changes nothing.',
  input: z.strictObject({ approval_id: z.string().describe('The approval.id from a "pending" result, or from list_approvals.') }),
  output: gatedAsked,
  annotations: READS,
  run: async ({ approval_id }, { env, actor }) => {
    const approval = await approvals.get(env, actor, approval_id);
    const result = await settled(env, actor, approval);
    // What was asked for is part of this answer, and of no other: here the agent has asked what the request was.
    return ok('approval' in result ? { ...result, approval: { ...result.approval, payload: approval.payload } } : result);
  },
});

tool({
  name: 'list_approvals',
  title: 'List approvals',
  description: 'List your requests for the user\'s approval, newest first: the ones still waiting unless you ask for another status. Changes nothing.',
  input: z.strictObject({
    status: z.enum(['pending', 'approved', 'denied']).optional().describe('Which requests to list. Default "pending".'),
    limit: z.number().int().min(1).max(100).optional().describe('Most requests to return. Default 20.'),
  }),
  output: approvalList,
  annotations: READS,
  run: async ({ status = 'pending', limit = 20 }, { env, actor }) => ok({ approvals: (await approvals.list(env, actor, status)).slice(0, limit).map(approvalBrief) }),
});
