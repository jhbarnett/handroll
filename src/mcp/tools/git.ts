import { z } from 'zod';
import { LIMITS } from '../../contract';
import { apps } from '../../core/apps';
import { gated } from '../gated';
import { gitCommands } from '../instructions';
import { MB, appAccent, appBrief, appBriefView, appIcon, appName, gated as gatedOutput, reason, slug } from '../schemas';
import { ADDS, CHANGES, appOf, ok, tool } from '../tool';

// Versions in git: with it on, every version of an app is also a commit in the app's own repo, and an agent can clone,
// work with real tools and push. All three tools are refused when this Handroll keeps no git (get_app: "git": null).

const TOKEN_RULES = 'The token is a credential for this one repo: pass it only in the http.extraHeader of a git command, as the commands in "message" do. Never put it in a remote URL, in .git/config, in a file or a record, and never show it to the user.';
const TREE_RULES = `The repo holds the app's files and nothing else, at the paths they are served from: no .gitignore, no README for yourself, no dot files or dot directories, no node_modules, no symlinks or submodules, none of the paths the platform owns, and the same limits as write_app_files (${MB(LIMITS.file_bytes)} a file, ${MB(LIMITS.version_bytes)} for all of them). Keep anything else outside the clone (use .git/info/exclude, not .gitignore).`;
const GIT_OFF = 'Refused as "conflict" when this Handroll does not keep versions in git (get_app shows "git": null).';

tool({
  name: 'git_token',
  title: 'Get git access to an app',
  description: `Get what a git client needs to reach one app's repo: the remote, a token good for ${LIMITS.git_token_seconds / 60} minutes, and the exact clone and push commands. Use git when an app has many files or large ones, or when you build with tooling on your own machine; for a small change write_app_files is quicker. A clone holds the draft's files when there is a draft, else the live version's. A push to "main" changes nothing in Handroll until git_sync. ${GIT_OFF}`,
  input: z.strictObject({ app: slug, write: z.boolean().optional().describe('true: a token that can also push. Default false: clone and fetch only.') }),
  output: z.looseObject({
    remote: z.string().describe('The https remote, with no credential in it.'),
    token: z.string().describe('A credential for this one repo. Pass it only in the http.extraHeader of a git command.'),
    scope: z.enum(['read', 'write']),
    expires: z.number().describe('Unix milliseconds.'),
    branch: z.string().describe('The only branch Handroll reads and writes.'),
    head: z.string().nullable().describe('The commit a clone made now checks out.'),
    message: z.string().describe('The clone, fetch and push commands, and the rules of the repo.'),
  }),
  // It mints a credential each time, first making sure the newest version is a commit, and changes nothing of the app.
  annotations: { ...ADDS, idempotentHint: true },
  run: async ({ app, write = false }, { env, actor }) => {
    const { id, slug: dir } = await appOf(env, actor, app);
    const access = await apps.gitAccess(env, actor, id, write ? 'write' : 'read');
    const run = gitCommands(access, dir);
    const until = new Date(access.expires).toISOString();
    const message = write
      ? `Clone: ${run.clone} . Work in that folder, commit, then push to main from inside it: ${run.push} . A push changes nothing in Handroll by itself: call git_sync next, which makes the pushed files the app's draft (and tells you if a file breaks a rule), then preview_app, then publish_app. ${TREE_RULES} The token works until ${until}. ${TOKEN_RULES}`
      : `Clone: ${run.clone} . Later, to fetch newer versions from inside that folder: ${run.pull} . This token can only read; call git_token with write true to push. The token works until ${until}. ${TOKEN_RULES}`;
    return ok({ ...access, message });
  },
});

tool({
  name: 'git_sync',
  title: 'Take a git push as the draft',
  description: `After you pushed to "main" with git: make the pushed commit the app's draft. Handroll does not see a push by itself. The files of the head commit become the draft's whole file list (a file deleted in git is deleted from the draft), exactly as if you had sent them all with write_app_files, and nothing is published. A commit that breaks a rule of the repo (git_token's "message" lists them) is refused as "invalid" with "field": "files.<path>" naming the file, and nothing is written: push a fix and sync again. At most ${LIMITS.sync_files} added or changed files in one sync. "upstream" means the git service did not answer: wait and call again. ${GIT_OFF}`,
  input: z.strictObject({ app: slug, note: z.string().max(200).optional().describe('A short note on this draft, shown in the version history. Default: the first line of the pushed commit\'s message.') }),
  output: z.looseObject({
    status: z.enum(['synced', 'unchanged']).describe('"unchanged": "main" is already the app\'s newest version, so there was nothing to take.'),
    commit: z.string().nullable().describe('The commit that is now the draft.'),
    app: appBrief,
    message: z.string(),
  }),
  // The draft's file list is replaced by the commit's; a second call finds nothing new to take.
  annotations: { ...CHANGES, idempotentHint: true },
  run: async ({ app, note }, { env, actor }) => {
    const { status, commit, app: now } = await apps.syncPush(env, actor, (await appOf(env, actor, app)).id, note);
    const message =
      status === 'synced'
        ? `The pushed commit${commit ? ` ${commit.slice(0, 7)}` : ''} is now the draft (version ${now.draft_version}). Nothing is live yet: check "app.files", call preview_app and look, then publish_app.`
        : 'Nothing to take: "main" is already the app\'s newest version. If you expected a change, check that your push went to the branch "main" of the remote from git_token and that it succeeded.';
    return ok({ status, commit, app: appBriefView(now), message });
  },
});

tool({
  name: 'duplicate_app',
  title: 'Copy an app',
  description: `Make a new app that starts as a copy of another: the files of the source's live version become the new app's first draft, and its kinds and grants are copied. Not copied: the records (the copy starts empty), what its script may do (a copied script.js runs nothing until the user approves its own grants), the devices it is installed on, and the version history. The source must have been published at least once. Needs the user's approval like create_app: until they approve, the result is "pending" and nothing exists. ${GIT_OFF}`,
  input: z.strictObject({
    app: z.string().describe('The slug of the app to copy, as list_apps returns it.'),
    slug: z.string().describe('The new app\'s slug: lowercase letters and digits, starting with a letter, 2 to 31 characters. It becomes the copy\'s hostname and cannot change later.'),
    name: appName,
    icon: appIcon.optional().describe('The copy\'s icon as SVG source. Leave it out to keep the source app\'s icon.'),
    accent: appAccent.optional().describe('The copy\'s accent colour as #rrggbb. Leave it out to keep the source app\'s.'),
    reason,
  }),
  output: gatedOutput,
  annotations: ADDS,
  run: async ({ app, reason, ...input }, call) => gated(call, async () => apps.duplicate(call.env, call.actor, (await appOf(call.env, call.actor, app)).id, input, reason)),
});
