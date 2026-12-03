// A seam between agent access and the super app. Pure TypeScript with no Worker imports,
// because the super app imports it too.

/** The authoring guide's name as an MCP skill. Every client can also get it from the read_guide tool. */
export const GUIDE_SKILL = 'build-a-handroll-app';

const INTRO = 'Handroll is my personal app platform. Each app is a small web app installed on my phone or computer plus the records it keeps, and you build and maintain those apps for me over MCP.';

const STEPS = `1. Call list_apps to see what already exists.
2. Read the authoring guide before you propose or build anything: load the skill "${GUIDE_SKILL}", or call read_guide (the same text).
3. Before you call create_app, settle the app with me: what it is for, what it stores, its name and look, and anything you would keep doing with its records once it is live. Offer me choices where my taste matters. If I say to just build it, decide yourself and tell me what you chose.
4. Creating an app, publishing, and changing what an app stores or adding to what it may do need my approval, on a Handroll page with my passkey. If a call comes back "pending", give me its link and wait; get_approval tells you what I decided.
5. Upload files with write_app_files, then call preview_app, open the URL in your own browser, look at the result and iterate. Publish only after you have seen it work.
6. If Handroll blocks you, trips you up or sends you down a dead end, or you have an idea to make it better, tell its builders with submit_feedback.`;

/**
 * The starter message on the "Connect an agent" card, pasted into a chat once Handroll is connected. It has no
 * connect line: Claude, ChatGPT and Gemini only connect to a server added in their settings, never from a message.
 * The card reads it from /s/me rather than importing it, which keeps about half a kilobyte (gzipped) of text out of the
 * super app's JavaScript.
 */
export function starterPrompt(): string {
  return `${INTRO}

${STEPS}`;
}

/**
 * The git commands for one app's repo, with the token in a header for that one command: it never lands in a remote
 * URL, in `.git/config` or in a file. The same text for an agent (git_token) and for the owner ("Clone with git").
 */
export function gitCommands(access: { remote: string; token: string }, dir: string) {
  const git = `git -c http.extraHeader="Authorization: Bearer ${access.token}"`;
  return { clone: `${git} clone ${access.remote} ${dir}`, push: `${git} push origin HEAD:main`, pull: `${git} pull origin main` };
}

type AskedApp = { name: string; slug: string } | null | undefined;
const askFor = (app: AskedApp) => (app ? `In Handroll, change my app ${app.name} (${app.slug})` : 'In Handroll, make me a new app');

/** What an ask box hands to the agent: the owner's words as typed, after one line that says what they are for. */
export function askPrompt(text: string, app?: AskedApp): string {
  return `${askFor(app)}: ${text}`;
}

/** The same ask for a link too long to carry the words: it names the saved request, for the agent to read them. */
export function askPointer(requestId: string, app?: AskedApp): string {
  return `${askFor(app)}. My words are saved there as request ${requestId}: read them with list_user_requests.`;
}

/** The most a client is sure to show its model of a server's instructions: the lowest cut-off among the clients Handroll is used from. */
export const INSTRUCTIONS_MAX = 4096;

/**
 * What the MCP server sends as `instructions`: what Handroll is, when its tools apply and how they fit together, in
 * under `INSTRUCTIONS_MAX` characters with what matters most first. How to build an app well is the guide's to say.
 */
export const SERVER_INSTRUCTIONS = `Handroll is the user's personal app platform. Each app is a small web app installed on their phone or computer, plus the records it keeps. Use these tools to build, change and publish those apps for the user, and to read and write an app's records.

Building an app:
- list_apps shows what exists; get_app shows one app whole; get_app_file reads one file.
- Before proposing or building an app, load the skill "${GUIDE_SKILL}" or call read_guide: the same authoring guide.
- Before create_app, settle the app with the user: what it is for, what it stores, its name and look, and whether you will keep reading or writing its records once it is live. Offer choices where taste matters; when they just want it made, decide yourself and say what you chose. The guide says how.
- write_app_files writes to a draft and applies at once. preview_app gives a private link to the draft for a browser you control: look at it and fix what you find. publish_app makes the draft live.

Approval: create_app, publish_app, duplicate_app, change_app_kinds, change_app_identity, and change_app_grants and change_script_grants when they add anything, wait for the user, who decides on a Handroll page with their passkey. The change is applied the moment they approve. Such a call returns "pending" with approval.url: give the user that link. Some clients follow the call as a background task instead and hand you its result once the user has decided: until then tell the user a request waits for them, and get its link from list_approvals. get_approval and list_approvals report on a request at any time.

Records: list_app_records, search_app_records, get_app_record, put_app_records (create or edit, up to 100 a call, all or nothing), delete_app_record (to the trash) and undo. Every record tool names one app by its slug, and data never crosses apps. A refusal comes back as JSON: "invalid" names the failing field and the kind's schema; "stale" carries the current record.

Scripts: an app may have one server-side script, script.js, that runs on a schedule or after record changes. Upload it with write_app_files, ask for what it may do with change_script_grants, try it with dry_run_script, run it once with run_script, then publish: the triggers run only the published script. A script reaches another service only through a "hosts" grant, with a key or connection the user saves in Handroll's settings; list_connector_keys shows those by name, never a key.

Git: when get_app shows "git" (not null), every version is also a commit. git_token gives the clone and push commands, and git_sync makes a push the draft. duplicate_app starts a new app from a copy of another.

Also: send_notification pushes to the devices where the user turned notifications on in that app. list_user_requests returns what the user typed into Handroll's "ask" boxes; a message from them that starts "In Handroll" came from one. If it names a saved request, find that id in list_user_requests. submit_feedback sends a note about Handroll itself to the people who build it. The resources handroll://examples/{name} are working apps to start from.`;
