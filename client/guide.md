# Building a Handroll app

A Handroll app is a few HTML, CSS and JavaScript files you upload with `write_app_files`. It runs on its own origin, `{{APP_HOST}}`, installs to the phone's home screen and works offline. The platform owns everything around your files: sign-in, the records API, the offline write queue, updates, the manifest, the install page and the share target. You write the app; the design is yours.

The example further down is a complete, working app. Start from it, once you and the user know what you are building.

## Deciding the app with the user

The app is for one person. Most of what makes it right for them is not in their request: which features they will use, what they call things, the look they like. Your job before `create_app` is to find that out at the price they are willing to pay in questions. Some users enjoy choosing; some want the thing made and no questions. Both are right.

### How much to ask

Read the request before you decide.

- **Just build it** when they say so ("just", "quick", "don't ask"), when the request is already specific, when it is a small change to an app they have, or when they have stepped away and you are working alone.
- **Decide together** when the wish is open ("something to track my running"), when it can be read several ways, when they talk about how it should look or feel, when they ask for options, or when it is an app they will open every day.
- **When you cannot tell**, do both at once: make every choice yourself, show the proposal, and end with one question, such as "Build it like this, or change something?". A user in a hurry says yes; a user with opinions now has something to push against.

Then follow their lead. Short answers ("fine", "you pick") mean stop asking and decide the rest yourself. Long answers mean they care: offer the next choice. Never ask the same thing twice, and never ask what you can find out: `list_apps` and `get_app` show the names, icons and colours they approved before, and you may know more of them than this conversation holds.

### What to settle before `create_app`

Files are a draft, and changing a draft costs nothing: layout, wording and colours inside the pages can all move later, so do not hold the app up for them. What `create_app` fixes costs more to change. Settle these first:

| Settle | Because |
|---|---|
| What the app is for, and the few things its first version does | It decides everything else. A first version that does three things well is published sooner and corrected sooner |
| What it stores: the kinds and their fields | A kind only grows. A field can be added later (optional, with one approval); a field can never be removed, retyped or made required |
| Who writes the records: the user on the phone, a script, you, or a mix | It shapes the kinds and the pages. See "Your part after the app is live" |
| The name, the icon and the accent colour | They are on the home screen every day. Each later change is another approval |
| The slug | It is the app's address and never changes |

The user approves all of it once, on a page that shows the name, the icon and what the app will store. So the proposal you make in the conversation and the page they then see must say the same thing.

### How to ask

- **Offer choices, not open questions.** "What should it be called?" is work for the user. "Larder, Pantry or Stock? I would pick Larder: short, and it reads well under an icon" is a tap. Two to four options, your pick first, with the reason in a few words. If the app you run in has a way to ask a multiple-choice question, use it.
- **Offer the features as a list to pick from.** Name what the first version does whatever they answer, then three to five extras they can take or leave, each in one line, with the ones you would include marked. Say what you are leaving out for now: it tells them it can come later.
- **Show it.** Taste is hard to state and easy to recognise. An icon is SVG, so draw two or three and show them as pictures. For the look, show a mockup of the main screen at phone width, with entries that could be theirs ("Oat milk, 2 left"), not placeholder text. Use whatever the app you run in can show the user: a rendered page, an image, a picture you draw. Two directions that differ on purpose (dense and plain, or roomy and colourful) teach you more than three that are alike.
- **Ask everything in one go.** One message with the proposal and its choices, not a question a turn. Two rounds at the very most before something is built.
- **Then let the draft do the talking.** Once the app exists, the best mockup is the app. Build it, open the preview, and show the user a screenshot of it before you publish, with what you would still change. The preview link is for your browser, not theirs, so send the picture.
- **Expect a second pass.** People learn what they want by using the thing. When you publish, tell them that changes are cheap and how to ask: in this conversation, or in the "ask" box on the app's page in Handroll. When they come back, read what they kept (`list_app_records`) before you propose the change: how they use the app says more than the first request did.

### Designing the icon

The icon is the one part of the app the user sees every day without opening it, so give it as much care as the main screen. An icon that is a single white pictogram from an icon set looks like a settings toggle, not an app.

**What the platform does with it.** Your SVG is the glyph, not the tile. Handroll draws a tile of the accent colour with rounded corners and puts your SVG on it at 60% of the tile's width (56% on Android, whose launcher cuts the tile into its own shape). The same SVG becomes the notification badge, with every painted pixel turned white. So:

- **Leave the background transparent.** The accent is the background. A rectangle of your own shows up as a smaller tile inside the tile.
- **Fill the square viewBox.** The platform already leaves the margin. Let the subject reach the edges of the viewBox, or near them.
- **No text.** `<text>` draws nothing when the icon is drawn as a PNG for the home screen. A letter you need must be a path.
- **It must read at 48 pixels.** Look at it that small before you show it. Fine lines and small details turn to mush; a subject with a strong silhouette survives.

**What makes it look made, not generated.**

- **One subject, specific to this app.** Not "a list" for a list app: the thing the list is about. A reading log is an open book with a ribbon marker; a plant tracker is a leaf with a water drop on it; a pantry app is a jar with a lid, not a generic box. Think about what object in the user's life the app stands in for.
- **Paper, lit from the top left.** Build the subject from flat shapes with crisp edges, as if cut and folded from paper, and light every one of them from the same place: above and to the left. Faces turned toward the light are lighter, faces turned away and undersides are darker, and shadows fall down and to the right. One light for the whole icon is what makes the shapes read as one object rather than stickers.
- **Depth through colour, not outline.** Draw the subject in three to five related tones: a base colour, a lighter face toward the light, a darker side or underside, and one small highlight. A `linearGradient` across the main shape, from light at the top to slightly darker at the bottom, does most of the work. A soft shadow under the subject (a dark ellipse at low opacity) lifts it off the tile. Keep edges hard: no blur filters or feathered shapes, which go muddy when small.
- **Contrast with the accent.** The tile is the accent, so the subject needs colours that stand off it: near-white and warm creams on a saturated accent, a deep shade of the accent for the shadows, and one complementary colour for a small detail (an orange spark on a blue tile, a red ribbon on a green one). Avoid painting the subject in the accent itself; it disappears into the tile.
- **Overlap and angle.** Two shapes overlapping (a card behind a card, a cup on a saucer) or the subject tilted a few degrees reads as an object with weight. A subject square to the frame and perfectly centred reads as a symbol.
- **Rounded, consistent geometry.** Round the corners of shapes (`rx`, `stroke-linejoin="round"`) by the same radius throughout. Mixed sharp and soft corners look unfinished.
- **Set the mood for the kind of app.** The subject says what the app is for; the drawing says how it should feel:

  | The app | The drawing |
  |---|---|
  | Money, records, anything kept exact | Calm and precise: geometric shapes, straight edges, few tones, no ornament |
  | Health, habits, routines | Soft: rounded, organic shapes and gentle tones |
  | Hobbies and collections (books, plants, recipes, trips) | Warm and illustrative: the most detail and personality the size allows |
  | Tools and quick utilities | Bold: one strong silhouette in two or three tones |

  These are moods, not colours. Do not reach for blue because the app is about money.
- **Stand apart from the user's other apps.** The icon lives on a home screen beside the user's other Handroll apps, so the risk is not looking like a competitor but looking like a sibling: five blue tiles with a white shape each. Before you propose, call `list_apps` for the accents already taken and `get_app` for the icons, and choose an accent and a subject that differ from them. Match their care, not their look.
- **Check the badge.** Every painted pixel goes white for the badge, so the subject's silhouette alone must still say what it is. Highlights and shading drawn as separate shapes inside the silhouette vanish there, which is fine; a shadow outside it keeps its opacity but turns white, so keep it faint.

An icon of this kind is a few hundred bytes to a few kilobytes of SVG, well under the 20 kB limit. Sketch three or four before you pick any: the first idea is usually the obvious one. When you offer the user choices, make them differ on purpose (a different subject, or the same subject flat and in depth) and show each on its accent at home-screen size, next to the user's other app icons, so they judge it where it will live.

### When they just want it made

Decide everything, and tell them what you decided in a few lines beside the approval link: the name, what it does, what it stores, and anything you chose to leave out. Do not stop to ask. The approval page is the checkpoint, and it shows them the name, the icon and the kinds before anything exists. Take care with the choices they cannot see there: a sensible first version, fields you will not regret, and a look you would defend.

## Your part after the app is live

Three things can write an app's records, and a good app often uses more than one. Decide which when you design the app, and say it in the proposal: "you add meals on the phone; every Sunday I read the week and write a shopping list".

| Who | Runs | Can reach | Good for |
|---|---|---|---|
| The pages | while the user has the app open | the app's own records | entering and looking |
| The script | on a schedule or after a record changes, on Handroll's servers, with nobody there | the app's records, a notification, a small AI model and the hosts the user granted | what must happen on time, cheaply and every time: a reminder, a total, a fetch from one service |
| You | when the user talks to you, or when the app you run in starts you on a schedule | everything you can reach: the user's mail, calendar and files, the web, their other apps, and your own judgement | what needs the user's other things or real thought |

The user rarely asks for the third, because they do not know it is possible. Offer it when the app would be better for it:

- **Filling.** The records come from somewhere the phone and a script cannot reach: receipts in the mail become expenses, a booking becomes a trip.
- **Finishing.** The user jots two words on the phone and you complete the record later: a book title gets its author, length and a line on why a friend recommended it.
- **Reviewing.** You read a week or a month of records and write back what they add up to, as a record the app shows.
- **Doing what the app asks.** The user leaves a request in the app ("plan next week's dinners"), and you carry it out the next time you run.
- **Importing.** A one-off: years of entries from a spreadsheet or an export, 100 records a call. Give each call an `idempotency_key`, so a retry does not write twice.

### Designing for it

- **Give your work a place in the kinds.** A field that says where a record stands (`"status": "new"`, then `"done"`) lets you find what is yours with one `list_app_records`. What you write for the user to read can be a kind of its own that the installed app only reads (`"read"` in its `grants.records`).
- **Make a run safe to repeat.** Look before you write, and key what you create on something stable (the message id, the date), so that running twice changes nothing. Edit with the `version` you read; on `stale`, read again and decide again.
- **Let the page be honest about it.** Show when the list was last filled. Give an empty screen words that say what fills it ("Ask your agent to plan the week"). Mark an entry that waits for you as waiting.
- **Stay undoable.** Each write of yours is in the app's Activity under your name, and the user can undo it there. Prefer editing to deleting, and many small writes they can follow to one sweeping change.
- **Tell them when it matters.** `send_notification` after a run that changed something they would want to know now; not after every run.
- A script's `onRecord` runs after your writes as it does after the phone's, so a total the script keeps stays right.

### Making it happen

A routine needs something to start you.

- **If the app you run in can run you on a schedule** (a scheduled task, a routine, an automation), offer to set one up, say when it will run, and set it up once the user agrees. Write its instructions for a session that has never seen this conversation: the app's slug, the kinds, what to read and where, what to write, when to notify.
- **If it cannot, say so**, and give the user the sentence that starts the work ("Update my Reading app"). Put the same words in the app where they will look for them.
- **Never promise what you cannot keep.** An app that says "updated every morning" must have something that runs every morning. If only a script can be relied on to run, make it a script and do less.
- **Script or you?** A script when it must happen on time with nobody there and needs only the app's records, a granted host or a small model. You when it needs the user's other accounts or judgement. They combine well: the script reminds and keeps the totals; you do the reading and the thinking.

## Files

- **No build step.** Upload browser-ready files: plain ES modules, CSS, HTML. No npm, no bundler, no TypeScript.
- **Any file type:** HTML, CSS and JavaScript, and also images, fonts, wasm, audio, PDFs. The content type comes from the extension; an unknown extension is served as `application/octet-stream`. At most 10 MB per file, and 25 MB and 2,000 files for one version. One `write_app_files` call carries at most 4 MB of request, which is about 3 MB of bytes once they are base64: send large files one to a call, and keep a binary file under 3 MB.
- **Text and bytes.** In `write_app_files` `files`, a text file is a string: `"app.js": "…"`. A file that is not text is its bytes in standard base64, with no `data:` prefix: `"img/logo.png": {"base64": "iVBORw0…"}`. `null` deletes a path. `edits` work on UTF-8 text files only; replace a binary file whole.
- **Reading back.** `get_app` lists each file as `path`, `blob` (the sha-256 of its bytes), `size` and `content_type`; compare `blob` and `size` to check an upload without downloading it. `get_app_file` returns a text file as `content` and any other file as `base64`, and refuses a file that is not text above 1 MB: look at that one in the preview.
- **Paths** are relative, like `index.html` or `js/list.js`: letters, digits, `.`, `_`, `-`, `@` and `+`, so `img/logo@2x.png` and `fonts/inter+latin.woff2` are fine. `/` serves `index.html`; `/about/` serves `about/index.html`. A path with no extension that no file has, like `/quests/42`, serves `quests/42.html` if there is one, else `index.html`, so an app that routes in the browser opens at any of its addresses, offline too. A missing path with an extension is a 404.
- **`script.js` at the root is reserved** for the app's server script: it is stored with the app's files and never served to the browser, so name browser code something else (`app.js`). See Scripts below.
- **Reserved** (the platform's, you cannot upload them): `api/`, `auth/`, `_handroll/`, `install`, `share`, `sw.js`, `manifest.webmanifest`, `icon.svg`, and the PNG icons the platform draws from it (`icon-192.png`, `icon-512.png`, `icon-maskable-192.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `badge-96.png`). The app's name, icon and accent come from `create_app`, not from files; change them later with `change_app_identity`, which asks the user once. The slug cannot change.
- **Content security policy.** Scripts, styles and requests go to the app's own origin only. Images may load from any `https:` address or `data:`. So:
  - no CDNs: use the platform files below instead;
  - no inline event handlers (`onclick="…"`) and no `style="…"` attributes in HTML; attach handlers and set `el.style` from JavaScript;
  - `fetch` only the app's own `/api`; it cannot call other sites;
  - inline `<script>` and `<style>` tags in the files you upload work (the platform allows each inline script by the hash of its text and adds a nonce to styles), but a script cannot add inline scripts or import code from other hosts at run time; separate files are easier to read and cache.

The platform adds a few tags to the `<head>` of every page it serves: the manifest link, the `--accent` colour and the data client, and, unless the page has its own, a `theme-color` (the app's accent, which colours the phone's status bar) and the home-screen icons made from the app's icon. Give every page a `<head>`. Write your own `<meta name="theme-color">` or icon links only to override them.

## The example app

Bookmarks with add, edit, delete with undo, and search. It needs one kind; this is the `kinds` and `grants` you would pass to `create_app` (with `share_target: true` to receive Android shares):

```json create_app
{
  "kinds": [
    {
      "name": "bookmark",
      "schema": {
        "type": "object",
        "properties": { "title": { "type": "string" }, "url": { "type": "string" } },
        "required": ["title", "url"],
        "additionalProperties": false
      }
    }
  ],
  "grants": { "records": { "bookmark": "write" }, "share_target": true }
}
```

```html index.html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Bookmarks</title>
  <link rel="stylesheet" href="/_handroll/base.css">
  <link rel="stylesheet" href="app.css">
  <script type="module" src="app.js"></script>
</head>
<body>
  <h1>Bookmarks</h1>
  <p id="update" hidden><button id="reload" type="button">Update ready, tap to reload</button></p>

  <form id="add">
    <label for="title">Title</label>
    <input id="title" name="title" required>
    <label for="url">Address</label>
    <input id="url" name="url" type="url" required>
    <button type="submit">Add</button>
  </form>

  <label for="search">Search</label>
  <input id="search" type="search">
  <ul id="list" class="list"></ul>

  <ui-dialog id="editor">
    <ui-dialog-backdrop hidden></ui-dialog-backdrop>
    <ui-dialog-content hidden>
      <ui-dialog-title>Edit bookmark</ui-dialog-title>
      <form id="edit-form" method="dialog">
        <label for="edit-title">Title</label>
        <input id="edit-title" name="title" required>
        <label for="edit-url">Address</label>
        <input id="edit-url" name="url" type="url" required>
        <ui-dialog-close><button type="button">Cancel</button></ui-dialog-close>
        <button type="submit" value="save">Save</button>
      </form>
    </ui-dialog-content>
  </ui-dialog>

  <ui-toast-region>
    <template>
      <ui-toast>
        <ui-toast-title></ui-toast-title>
        <ui-toast-action><button type="button"></button></ui-toast-action>
      </ui-toast>
    </template>
  </ui-toast-region>
</body>
</html>
```

```css app.css
/* The editor as a bottom sheet. ui-dialog-content is a top-layer popover: reset the popover's inset, margin and width to place it. */
ui-dialog-content { inset: auto 0 0 0; margin: 0 auto; width: 100%; max-width: 32rem; border-radius: var(--radius) var(--radius) 0 0; }
/* A part that wraps a native element puts its data-slot on that element: this is the toast's <button>. */
[data-slot='toast-action'] { font-weight: 600; }
```

```js app.js
import { handroll } from '/_handroll/client.js';
import { toast } from '/_handroll/ui.js';

const list = document.querySelector('#list');
const search = document.querySelector('#search');
const dialog = document.querySelector('#editor');
const editForm = document.querySelector('#edit-form');

async function load() {
  const text = search.value.trim();
  const { records } = text
    ? await handroll.records.search(text, { kind: 'bookmark' })
    : await handroll.records.list({ kind: 'bookmark' });
  list.replaceChildren(...records.map(row));
  if (!records.length) list.innerHTML = '<li class="muted">Nothing here yet.</li>';
}

function row(record) {
  const li = document.createElement('li');
  const link = document.createElement('a');
  link.href = record.data.url;
  link.textContent = record.data.title; // textContent, never innerHTML, for record data
  const edit = button('Edit', `Edit ${record.data.title}`, () => editBookmark(record));
  const remove = button('Delete', `Delete ${record.data.title}`, () => deleteBookmark(record));
  li.append(link);
  if (record.pending) li.append(' (not synced yet)');
  li.append(edit, remove);
  return li;
}

function button(text, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

document.querySelector('#add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  await handroll.records.create('bookmark', { title: form.elements.title.value, url: form.elements.url.value });
  form.reset();
  load();
});

async function editBookmark(record) {
  editForm.elements.title.value = record.data.title;
  editForm.elements.url.value = record.data.url;
  const { returnValue } = await dialog.api.open();
  if (returnValue !== 'save') return;
  try {
    await handroll.records.update(record.id, { title: editForm.elements.title.value, url: editForm.elements.url.value }, record.version);
  } catch (error) {
    if (error.status !== 409) throw error;
    toast('Changed somewhere else. Showing the latest.'); // error.current is the record as it is now
  }
  load();
}

async function deleteBookmark(record) {
  const { event_id, queued } = await handroll.records.remove(record.id, record.version);
  load();
  toast(`Deleted ${record.data.title}`, queued ? {} : { action: { label: 'Undo', onAction: () => handroll.undo(event_id).then(load) } });
}

search.addEventListener('input', load);

// The events every app should handle, plus the share target.
handroll.on('change', load);
handroll.on('update-ready', () => { document.querySelector('#update').hidden = false; });
document.querySelector('#reload').addEventListener('click', () => handroll.applyUpdate());
handroll.on('write-failed', (error) => toast(`Not saved: ${error.message}`));
handroll.on('auth-required', () => toast('Sign in again to save your changes.', { action: { label: 'Sign in', onAction: () => location.assign('/install') } }));
handroll.on('shared', async ({ title, url }) => {
  if (!url) return;
  await handroll.records.create('bookmark', { title: title || url, url });
  load();
});

load();
```

## The data client

`import { handroll } from '/_handroll/client.js'`. It is the whole API; you never call `/api` yourself.

| Call | Returns |
|---|---|
| `handroll.me()` | `{name, slug, accent, kinds: [{name, schema, access}]}`; `access` is `"read"` or `"write"` |
| `handroll.records.list({kind, cursor, limit})` | `{records, cursor}`, most recently changed first, without the trash; pass `cursor` back for the next page (`null` at the end) |
| `handroll.records.search(text, {kind, limit})` | `{records}`, full-text over the kind's top-level string and string-array fields |
| `handroll.records.get(id)` | the record |
| `handroll.records.create(kind, data)` | `{record, event_id}` |
| `handroll.records.update(id, data, version)` | `{record, event_id}`; `data` replaces the whole record's data |
| `handroll.records.remove(id, version)` | `{record, event_id}`; a soft delete |
| `handroll.undo(event_id)` | reverses that write; needs a connection |
| `handroll.push.status()` / `.enable()` / `.disable()` | notifications on this device: each resolves to `'on'`, `'off'`, `'blocked'` or `'unsupported'`; see Notifications |
| `handroll.on(event, fn)` | a function that removes the handler |
| `handroll.applyUpdate()` | switches to the waiting version and reloads |

A record is `{id, kind, data, version, created, updated, deleted}`. `created` and `updated` are times in unix milliseconds (numbers, like `Date.now()`); `updated` equals `created` until the record is first changed. `deleted` is `null` for a record that is not in the trash, and the time it was deleted otherwise. Pass the `version` you read to `update` and `remove`. Record ids are UUIDs the platform assigns.

Search reads only top-level strings and arrays of strings. Text inside an array of objects (`ingredients: [{name, amount}]`) is not searchable, so keep a list you want found as strings (`ingredients: ["2 eggs", "1 cup flour"]`).

Failures throw a `HandrollError` with `status`, `code` and `message`:

- **403** `forbidden`: this kind is read-only for the installed app (`"read"` in the app's `grants.records`) or out of its reach (left out of them); `handroll.me()` lists the kinds it can reach, each with its `access`.
- **409** `stale`: someone changed the record since you read it. `error.current` is the record now; show it. There is no merge.
- **422** `invalid`: the data does not fit the kind's schema; `error.field` names the field.
- **401**: this device is no longer signed in to the app (the user removed it in Handroll, or a long time passed). `auth-required` fires as well; handle it there.
- **0** `offline`: no connection and no service worker yet (the very first load).

## Offline and updates, for free

- The app opens with no signal: its files are cached, and so are the last answers to `list`, `search`, `get` and `me`.
- Offline writes are queued on the device and sent in order, exactly once, when the phone is back online or the app is opened or shown again. A queued write returns `{record, queued: true}` at once; the record has `pending: true`, and `list` and `search` include queued writes until they land. Undo needs a connection, so do not offer it for a queued write.
- When a queued write is refused (a 409, or a 422 after a schema change), it is dropped and **`write-failed`** fires with the `HandrollError`; `error.request` is what was sent. Tell the user.
- When this device's sign-in has ended, **`auth-required`** fires. Nothing is lost: the write that met it and every write behind it stay queued, in order. Ask the user to sign in again with a link or button to `/install`, which shows the passkey screen while the device is signed out; the queue is sent as soon as the app is open again. Do not drop or resend anything yourself.
- A server that asks for a pause (a 429 or a 408) is not a refusal either: the write stays queued and is sent again later, by itself.
- **`change`** fires when data may have changed under you: queued writes were delivered, or the app came back to the front. Read again.
- A publish installs in the background. **`update-ready`** fires while the old version keeps running; show a "tap to reload" control that calls `handroll.applyUpdate()`. An app opened fresh gets the new version.

## Share target

With `share_target: true` in the app's `grants`, the installed app appears in Android's share sheet. A share opens the app, and `handroll.on('shared', ({title, text, url}) => …)` receives it (the link is in `url` even when the sending app put it in `text`). It works offline: create the record and the queue delivers it later.

## Notifications

Your agent can notify the user from the app: the `send_notification` tool takes `app`, `title` (80 characters at most), `body` (240) and an optional `url` (a path inside the app, default `/`, opened when they tap it), `ttl` and `urgency`. It reaches only devices where the user turned notifications on in this app, so the app must offer that switch. No device on is not an error: the tool says nothing was sent. An app may send 20 a day, so save it for what the user would want to know now (a timer done, a reminder due), not for every change.

By default the push service keeps a notification for a day if the phone is off or dozing. A nudge tied to an hour ("your appointment is at 3") is worth nothing at 4:30, so give it a short `ttl` (whole seconds, 0 to 86,400; say 900 for fifteen minutes) and `urgency: "high"` so the phone wakes for it. `urgency` is `"very-low"`, `"low"`, `"normal"` or `"high"`; left out, it is `"high"`.

```js
import { handroll } from '/_handroll/client.js';
const toggle = document.getElementById('notify'); // <button type="button" hidden>

let state = 'unsupported'; // 'on' | 'off' | 'blocked' | 'unsupported'
function render() {
  toggle.hidden = state === 'unsupported';
  toggle.disabled = state === 'blocked';
  toggle.textContent = state === 'on' ? 'Turn off notifications' : state === 'blocked' ? 'Notifications are blocked in this browser' : 'Notify me on this device';
}
toggle.addEventListener('click', async () => {
  state = await (state === 'on' ? handroll.push.disable() : handroll.push.enable());
  render();
});
handroll.push.status().then((s) => { state = s; render(); });
```

- **From a tap, always.** `enable()` asks the browser for permission, and browsers only show that question in answer to a user gesture. Call it from a click handler (as above), never on page load, or the browser stays silent and treats it as a refusal.
- **Per device.** Each phone or computer has its own switch. `status()` is `'on'` only when this device holds a subscription the server still has.
- **`'blocked'`** means the user said no in the browser, and only the browser's site settings can undo it; `enable()` cannot ask again. Say so in plain words rather than hiding the control.
- **`'unsupported'`** has no notifications to offer (a preview, or a browser with no push). On an **iPhone** push works only once the app is added to the Home Screen and opened from there; in a Safari tab the state is `'unsupported'`, so tell the user to install the app first (its `/install` page says how).
- `enable()` and `disable()` can throw a `HandrollError` (offline, or more than 10 devices) or the browser's own error if its push service is unreachable; show it.
- The notification shows the app's title and body, with its icon. A newer one from the app replaces the one still on screen. Tapping it focuses the open app or opens `url`; it never leaves the app's own address.
- **Make `url` a deep link that works offline**: the start page with a query or a hash, like `/?bookmark=<id>` or `/#bookmark=<id>`, read with `location.search` or `location.hash` when the page loads (and on `hashchange`). A tap can open the app with no signal, when only the app's own files are there, so a path that is not one of your files (`/bookmarks/42`) shows nothing.

## Scripts

An app can have one **script**: code that runs on Handroll's servers, without the app being open. Use one when something must happen while nobody is looking: a reminder at a set hour, a record that is worked out from other records (a count, a total, a "next due" date) and has to stay right whoever changes them, tidying up every hour. Do not use one for what the page can do while it is open, or for a one-off change you can make yourself with `put_app_records`.

By default a script can do nothing. Everything it does is a **grant** the user approves: reading and writing the app's own records, sending the user a notification, asking an AI model (the `ai` grant), and reaching another service with `fetch` (only the hosts in the `hosts` grant). It never reaches another app, the app's files, or a host that was not granted.

### The file

- **`script.js` at the root**, uploaded through `write_app_files` `files` like any other file. It is versioned with the app and never served to the browser.
- **One plain JavaScript ES module.** No `import` (not even of your other files), no npm, no timers worth waiting on. `fetch` reaches only the hosts the user granted (see Connectors); without a `hosts` grant it throws. Standard JavaScript is there: `JSON`, `Date`, `Intl`, `Math`, `crypto.randomUUID()`.
- **Two optional named exports**, both `async`:

```js
export async function scheduled(ctx) {}         // on the schedule
export async function onRecord(events, ctx) {}  // after records change
```

Export only what you use. What a handler returns is kept as the run's `result` if it is JSON (up to 100,000 characters); return something short that says what happened.

### `ctx`

Every method takes **one object** and returns a promise (`ctx.ai.run` alone takes two arguments). The shapes are those of the MCP record tools (`list_app_records`, `put_app_records` and the rest), without `app`.

| Call | Returns |
|---|---|
| `ctx.records.list({kind?, cursor?, limit?})` | `{records, cursor}`, most recently changed first (by `updated`), without the trash; `limit` is 1 to 200 (default 50); pass `cursor` back for the next page, and stop when it is `null`. Without `kind` it lists every kind the script may read |
| `ctx.records.search({query, kind?, limit?})` | `{records}`, best match first, without the trash; `limit` is 1 to 200 (default 50) |
| `ctx.records.get({id})` | the record, also when it is in the trash (`deleted` is then a time) |
| `ctx.records.put({records: [{kind, data, id?, version?}], idempotency_key?})` | `{records, event_ids}`: the records as written, in the order given, and one event id for each; 1 to 100 records, all or nothing. With `id` and `version` it edits that record (`data` replaces the whole data); without them it creates one |
| `ctx.records.remove({id, version, idempotency_key?})` | `{record, event_id}`: the record as it now is, with `deleted` set; a soft delete, to the app's trash |
| `ctx.notify({title, body, url?, ttl?, urgency?})` | `{devices, sent, failed, removed}`, all counts: devices tried, taken by the push service, refused, and gone. `title` at most 80 characters, `body` at most 240. `url` is a path inside the app (default `/`) that a tap opens, so the nudge can land on the one thing it is about. `ttl` is whole seconds the push service may hold it for a device that is off or dozing (0 to 86,400, default 86,400); `urgency` is `"very-low"`, `"low"`, `"normal"` or `"high"` (default `"high"`). A bad value throws `invalid` with a `field`. `devices: 0` means the user has not turned notifications on in the app on any device: nothing was sent, nothing counts toward the daily limit, and it is not an error |
| `ctx.ai.run(model, input)` | `{response}`: a language model's answer. Needs the `ai` grant; see AI below |
| `ctx.log(...parts)` | nothing; one log line. `console.log` and the other `console` levels do the same. At most 100 lines of 500 characters a run |
| `ctx.now` | the run's start time in unix milliseconds, fixed for the run |
| `ctx.trigger` | `{type: 'scheduled', at}` (`at` is the time it was due) or `{type: 'records', events}` |

A record is `{id, kind, data, version, created, updated, deleted}`, as everywhere else: `created`, `updated` and `ctx.now` are unix milliseconds, and `deleted` is `null` unless the record is in the trash.

- **Paging is not a snapshot.** A record that is changed while you page moves to the front of the order, so a pass that is still running can miss it. It is never listed twice. The change itself brings a new `onRecord` run if you listen to that kind.
- **Keep nothing in module variables.** The module may be loaded once and used for many runs, or loaded afresh; constants are fine, state is not. What must last goes in a record.
- **`idempotency_key` is remembered for good**, for the app's script as a whole, not for one run. A `put` or `remove` whose key was used before writes nothing and returns the first call's result, in every later run too. So a key must name the one change it guards: build it from the event id (`'seen-' + event.id`), never from a constant like `'summary'`, which would write once and then never again. When in doubt leave it out and make the write idempotent instead (see "At least once" below).

**Refusals throw.** A call the platform refuses throws a `HandrollError` with `.code` and `.message` (and the same details the MCP tools give, such as `.current` on `stale`). You can `try`/`catch` it; uncaught, it fails the run.

- `forbidden`: outside the script's grants (below).
- `bad_request`: the input has the wrong shape, or names an AI model that is not on the list.
- `invalid`: a record does not fit its kind's schema.
- `stale`: the record changed since you read it; `.current` is the record now.
- `not_found`: no record with that id in this app.
- `conflict`: the record is in the trash (an edit or a second delete); an `id` you gave for a new record is already taken; the app has used its notifications for the last 24 hours (`ctx.notify`); or it has used its AI requests for today (`ctx.ai.run`).
- `upstream`: the AI model failed (`ctx.ai.run`).

`fetch` is different: a request Handroll refuses comes back as a 403 response, not a throw (see Connectors).

Catch what you can live with. A reminder that hits the notification limit should not fail the whole run: `try { await ctx.notify(…) } catch (e) { if (e.code !== 'conflict') throw e; }`.

### Grants

A script may do only what the user has granted it. You ask with `change_script_grants`, whose `script_grants` is:

```json
{
  "schedule": {"daily": 7, "tz": "Europe/London"},
  "on_record": ["recipe"],
  "records": {"recipe": "read", "summary": "write"},
  "notify": true
}
```

| Grant | Means |
|---|---|
| `schedule` | when `scheduled(ctx)` runs: `"hourly"` (the top of every hour), or `{"daily": <hour 0 to 23>, "tz": "<IANA time zone>"}` (once a day at that hour on the user's clock; ask them for the zone). Whole hours only: no minutes, no days of the week. For anything finer, run hourly and decide in the script |
| `on_record` | kinds whose changes call `onRecord`; each must also be in `records` |
| `records` | what it may do with each kind, by kind name: `"read"`, or `"write"` to also create, change and delete its records. A kind left out is out of reach |
| `notify` | it may call `ctx.notify` |
| `ai` | `true`: it may call `ctx.ai.run`, at most 50 requests a day. The user reads "It can use AI (at most 50 requests a day)". See AI below |
| `hosts` | the outside hosts `fetch` may reach: a list of `{host, methods?, secret?}`, at most 10. The user reads one sentence for each host, like "It can contact api.open-meteo.com (read only)". See Connectors below |

- **Always send the full set.** What you leave out is removed.
- **Adding anything needs the user's approval, once.** Adding means a kind newly read, written or listened to, `notify` or `ai` turned on, a schedule that is new or different, a host that is new, a method new to a host, or a key on a host that had none (or a different key). Always give `reason` then: one or two plain sentences (1,000 characters at most), shown to the user on the approval page as your words.
- **What the user reads.** The approval page lists the whole new set in plain sentences. For the set above, in an app called Recipes, exactly these:
  - "Recipes may run code each day at 7 AM (Europe/London time)"
  - "…and when recipes change"
  - "It can read recipes; it can add, change and delete summaries"
  - "It can send you notifications (at most 20 a day)"

  With `"hourly"` the first is "Recipes may run code every hour". With `on_record` and no schedule it is "Recipes may run code when recipes change"; with neither, "Recipes may run code only when you or an agent starts it". A script granted no kinds reads "It cannot read or change what Recipes keeps". The sentences for `ai` and `hosts` come last, as the table above words them. Tell the user the same thing in the same words before you send them the link.
- **Waiting for the approval.** Adding a grant is one of the changes that wait for the user (see "Changes that wait for the user" in the core guide): the result is `"pending"` with `approval.url` for them, and `get_approval {approval_id}` tells you what they decided. A denied request changes nothing: the grants are as they were before, and the `script.js` you uploaded stays in the draft.
- **Removing applies at once**, with no approval. `{}` removes everything.
- **Ask for the least that does the job.** The user reads the list; a script that asks to write every kind looks like one to refuse.
- **Kinds must exist first.** If the script needs a new kind (a `summary`), add the kind with `change_app_kinds`, wait for that approval, then send the grants with `change_script_grants`. `kinds` takes only the kinds you add or change, each in full; kinds you do not name are kept, so do not resend them. Grants that name a kind the user has not approved yet are refused, and nothing is asked for the script.
- Give the installed app access to what the script writes (`"summary": "read"`), or the app's pages cannot show it. An app has two sets of grants: `grants`, for its own pages, and `script_grants`, for its script. Neither limits the other, and both give access to records in the same `records` shape. When you add a kind, send the installed app's access with it: `change_app_kinds {app, kinds: [<the new kind>], grants: {"records": {"summary": "read"}}, reason}`. That `grants.records` names only the kinds the call adds, and the access is approved together with the kind, in one approval. Access to a kind the app already has is changed with `change_app_grants`, whose `grants` is always the **full set**, as `get_app` returns it: `{"records": {…}, "share_target": …}` with `"read"` or `"write"` for every kind the pages use. A kind you leave out loses its access, and `share_target` left out is false. Like script grants, a change that adds anything waits for the user, and one that only removes applies at once.

**Only the published `script.js` runs on triggers.** A draft's script runs only when you run it yourself, with `dry_run_script` or `run_script`. Grants without a published script do nothing, and nothing is caught up later: record changes made before the grants were approved and the script published are never handed to `onRecord`, and a scheduled hour that passed is not run late. So after the first publish, build what the script keeps with one real `run_script`.

**The schedule.** `"hourly"` runs at the top of the hour; `daily` runs once per local day. A run can start a few minutes late (the platform looks every five minutes); `ctx.trigger.at` is when it was due.

- **The first run** is the next time the hour comes round after the user approves: approved at 6:58 with `daily: 7`, it runs at 7:00 today; approved at 7:02, tomorrow. The same holds after the user resumes a paused script.
- **Daylight saving.** `daily` follows the clock on the user's wall all year: 7 stays 7. On the day the clocks skip the hour, it runs at the moment they jump; on the day the hour comes twice, it runs once.
- **Missed hours are not made up.** If several were missed, the script runs once.
- The time zone is checked when you send the grants; a name that is not an IANA zone is refused there.

**Record changes.** After any record of an `on_record` kind is created, edited, deleted, restored or undone, by the phone, by you or by the user, `onRecord(events, ctx)` is called shortly afterwards. An undo is a change like any other, made by whoever undid it: undoing a write to a kind in `on_record` calls `onRecord`, also when the write undone was the script's own. The write itself has already succeeded and does not wait for the script.

- Each event is `{id, action, record_id, kind, before, after, created}`. `action` is `record.create`, `record.update`, `record.delete` or `record.restore`; `before` and `after` are the whole record on either side of the change (`before` is `null` for a create; after a delete, `after.deleted` is a time in unix milliseconds). `id` is the event's number, rising and unique; `created` is when the change happened, in unix milliseconds.
- **Batched.** Several changes close together arrive as one call with several events, up to 100, oldest first.
- **At least once.** After a crash a batch can be handed over a second time. So make every write **idempotent**: work the answer out from the records as they are now, not from the events (count the recipes; do not add one per `record.create`), and keep a derived record as **one** record that you look up and then update, creating it only when it is not there. Do not invent a fixed id for it: record ids are unique across all of Handroll.
- **Runs can overlap.** Two `onRecord` runs of one app never run at the same time, but a scheduled run, or one you start yourself, can run beside an `onRecord` run. Two runs that both find no derived record will each create one, and nothing in the platform forbids two. So when you look it up, expect that there may be more than one: keep the oldest (smallest `created`) and remove the rest, as the worked example does. Two runs that edit the same record at once: one gets `stale`. Let that run fail or catch it; the other run wrote the answer.
- **A script's own writes never trigger it**, so writing a kind you also listen to cannot loop.
- A run that fails is not retried with the same events; the next change brings a new run.
- **So a derived record can be out of date** after a failed run, or once the day's 200 runs are used up (see Limits). The cure is a schedule: have `scheduled` work the record out again too, as the worked example does, and an hourly or daily run puts right whatever was missed.

### Limits

| Limit | |
|---|---|
| Calls and requests | 50 a run, all together: every call on `ctx.records`, `ctx.notify` and `ctx.ai.run`, and every `fetch`, also one that Handroll refuses with a 403. `ctx.log` does not count. Read in pages of 200 and write in batches of up to 100 records. (`usage.calls` in a run's result counts the `ctx` calls only; the limit counts the `fetch` requests as well) |
| Time | about 25 seconds a run, waiting on AI and `fetch` included, and little computing time: a script is for a few reads and writes, not for crunching |
| Runs from record changes | 200 a day per app; the day is the UTC date, whatever the schedule's time zone. Past that, changes are skipped until the next UTC day, not queued. Scheduled runs and the runs you start yourself do not count |
| Notifications | 20 in any 24 hours per app (a rolling window, not a calendar day), shared with `send_notification` and counted for a `run_script` run too. Past that, `ctx.notify` throws `conflict` |
| AI requests | 50 a day per app, by UTC date, dry runs and trials included. Past that, `ctx.ai.run` throws `conflict` |
| One AI request | the `input` is at most 32,000 bytes as JSON; the answer is at most 400 tokens (`max_tokens`), and 256 when you leave `max_tokens` out. Handroll gives up after 20 seconds and `ctx.ai.run` throws `upstream` |
| Hosts | at most 10 in a script's grants |
| One `fetch` request | a body of at most 1,000,000 bytes. The answer's size is not limited |
| Failures | after 5 failed runs in a row the triggers are **paused** and the user is told. Scheduled and record runs share the one count, and any of them succeeding sets it back to zero; the runs you start yourself neither count nor reset it. A run fails when the handler throws, an uncaught refusal included, or a limit cuts it off. Only the user resumes the triggers, on the app's page; `get_app` shows `script.paused` and `script.paused_reason` (`"failures"` or `"owner"`). Fix the script, publish, and ask them to resume |

A run that goes over the call or time limit is cut off: `ok` is false, `error` names the limit, and its logs are lost. A handler that throws keeps the log lines written before the throw.

### AI

With the `ai` grant (`script_grants: {"ai": true}`, which the user approves as "It can use AI (at most 50 requests a day)") a script can ask a language model a question: to sort, label, summarise or pull fields out of text that code cannot parse. There is no AI in the page; a page that wants an answer reads a record the script wrote.

```js
const { response } = await ctx.ai.run(model, input);
```

Unlike the other calls it takes **two arguments**.

- **`model`**: `"@cf/meta/llama-3.3-70b-instruct-fp8-fast"`. It is the only one; any other name is a `bad_request`.
- **`input`**: an object with exactly these fields, and nothing else (no tools, no streaming; an unknown field is a `bad_request`):

| Field | |
|---|---|
| `messages` | `[{role, content}]`, at least one; `role` is `"system"`, `"user"` or `"assistant"` and `content` is a string. Give **either** `messages` or `prompt`, never both |
| `prompt` | a string: the whole question as one text |
| `response_format` | optional: `{type: "json_schema", json_schema: <a JSON Schema>}` to get a JSON value back instead of text |
| `max_tokens` | optional: a whole number from 1 to 400, the most the answer may hold (a token is about four characters of English). Left out, the model's own default applies, which is 256 tokens. An answer that reaches the number is cut off there, so allow room, but no more than you need: see How long it takes |
| `temperature` | optional: 0 to 5 (the model's default is 0.6). Use 0 when you want the same answer for the same question |

The whole `input` is at most 32,000 bytes as JSON. Cut long text down before you send it.

**It returns `{response}`** and nothing else. Without `response_format`, `response` is the model's text. With it, `response` is the JSON value already parsed: do not `JSON.parse` it. The platform does not check the value against your schema, and a model can leave a field out, so check what you depend on before you write it to a record.

```js ai-example.js
const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const AISLES = ['produce', 'bakery', 'dairy', 'other'];
const schema = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, aisle: { type: 'string', enum: AISLES } },
        required: ['name', 'aisle'],
      },
    },
  },
  required: ['items'],
};

export async function scheduled(ctx) {
  try {
    const { response } = await ctx.ai.run(MODEL, {
      messages: [
        { role: 'system', content: 'You sort shopping items into supermarket aisles. Answer with JSON only.' },
        { role: 'user', content: 'oat milk, rye bread, leeks' },
      ],
      response_format: { type: 'json_schema', json_schema: schema },
      max_tokens: 200,
      temperature: 0,
    });
    const items = Array.isArray(response?.items) ? response.items.filter((i) => typeof i?.name === 'string' && AISLES.includes(i.aisle)) : [];
    return { items };
  } catch (e) {
    // Out of requests for today, or the model failed: skip this time instead of failing the run.
    if (e.code === 'conflict' || e.code === 'upstream') return { skipped: e.message };
    throw e;
  }
}
```

**Refusals** throw a `HandrollError`, like every other call:

- `forbidden`: the script has no `ai` grant.
- `bad_request`: a model that is not on the list, or an `input` that is not as above (a field too many, both `messages` and `prompt` or neither, `max_tokens` over 400, more than 32,000 bytes).
- `conflict`: the app has used its 50 requests for today. `.message` is "this app has used its 50 AI requests for today; the count starts again at 00:00 UTC" and `.resets` is that midnight in unix milliseconds.
- `upstream`: the model failed, answered nothing, or could not give JSON for your schema (`.message` starts "The AI model failed", for example "The AI model failed: … JSON Mode couldn't be met" or "The AI model failed: its answer was not JSON", which is what a JSON answer cut off by `max_tokens` gives). Asking again may work, but each try is a request; a simpler schema or a clearer instruction works better.
- `upstream`, too slow: `.message` is "The AI model took longer than 20 seconds and was given up on. Ask for a shorter answer: a lower max_tokens, a schema whose lists have a maxItems." The request still counts. Do not ask again in the same run: there is no time left for a second try.

**How long it takes.** The model writes at a speed of its own, and the time goes with the length of the **answer**, not of the question. Measured in November 2026:

| Answer | About |
|---|---|
| JSON (`response_format`), 100 tokens | 3 seconds |
| JSON, 250 tokens | 8 to 10 seconds |
| JSON, 400 tokens (the most) | 12 to 16 seconds |
| Text, 400 tokens | 6 to 8 seconds |

- **JSON is about half as fast as text**: 26 to 32 tokens a second against 35 to 75.
- **Bound every list in the schema** with `maxItems`, and say the number in the question too ("the 5 most urgent"). A list without a bound is written until `max_tokens` cuts it off, and a JSON answer that is cut off is not JSON: `upstream`, and the request is spent.
- **Set `max_tokens`** to a little more than the longest good answer, so a model that runs on stops early.
- **A run has about 25 seconds in all**, so one request of any size per run, or two or three small ones. A run that is cut off for time has `ok` false, the error "timed out after 25 s" and no logs.

**What it costs.**

- **50 requests a day per app**, by UTC date. A request counts once it is sent to the model, also when the model then fails. One that is refused as `forbidden`, `bad_request` or `conflict` does not count.
- **Dry runs and trials spend from the same 50.** `dry_run_script` (with `script_grants` too) makes the real request and gets a real answer, because asking changes nothing. So do not loop over dry runs to tune a prompt, and never call the model once per record: put the records into one question.
- **One request is one of the run's 50 calls**, and its time is part of the run's 25 seconds, together with everything else the run does (see How long it takes). A request that was given up on, and a run that is cut off for time, still spent their requests.
- Nothing the model says is kept for you. Write what you need to a record.

### Testing a script

Two tools run one handler once, now: `dry_run_script` writes and sends nothing, and `run_script` is a real run. Both return `{ok, result, error, logs, writes, notifications, usage, ms, run_id, message}`. A script that throws is a normal result with `ok: false`.

| Argument | |
|---|---|
| `app` | the app's slug, as in every tool: the short lowercase name in its address (`recipes`), not its display name or id |
| `handler` | `"scheduled"` or `"onRecord"`. Always required, also when the script exports only one |
| `events` | for `onRecord`: up to 100 events to pretend happened. Default: an empty list |
| `draft` | `true` (the default): the draft's `script.js`, or the live one when there is no draft. `false`: the published one |
| `script_grants` | `dry_run_script` only: a grant set to try in place of the approved one |

1. **Dry run with the grants you mean to ask for**: `dry_run_script {app, handler: "scheduled", script_grants: {…}}`. This works before the user has approved anything: the script runs once as if it had that set, nothing is stored, and the user is not asked. The set is checked as `change_script_grants` checks it (the kinds must exist). Without `script_grants` a run is held to the approved grants, and before any are approved every `ctx` call throws `forbidden`.
2. **What a dry run does.** Reads are real. Writes and notifications are checked and listed in `writes` and `notifications` (each notification with its `url`, `ttl` and `urgency` as a real run would send them), but nothing is written or sent:
   - `ctx.records.put` checks the grant, the kind, the schema and, for an edit, the version and the trash. It returns `{records, event_ids: []}` with the records as they would be: an edit has its next `version`; a new record has `version: 1` and a made-up `id` that no real record will have, so do not keep it. It does not look up `idempotency_key`.
   - `ctx.records.remove` returns `{record, event_id: null}`, the record as it would be in the trash.
   - `ctx.notify` checks `title`, `body`, `url`, `ttl` and `urgency`, then returns `{devices: 0, sent: 0, failed: 0, removed: 0}` whatever devices exist, and is not checked against the daily limit. A script that branches on `devices` takes its "nobody is listening" path in a dry run.
   - A later read in the same run does not see the writes that were only checked.
   - `ctx.ai.run` is real: it asks the model and spends one of the day's 50 requests (see AI).
   - `fetch` sends `GET` only, and with `script_grants` it never uses a key (see Connectors).
3. **Pretend events for `onRecord`**: `events: [{"action": "record.create", "kind": "recipe", "after": <a record from list_app_records>}]`. `action`, `kind` and `after` are required. What you leave out is filled in: `before` is `null`, `record_id` is `after.id`, `id` is the event's place in the list from 1, and `created` is now. A real event always has all seven, so give `before` yourself when the script reads it. For `scheduled`, `ctx.trigger.at` is the time of the run; you cannot set it.
4. **Ask for the grants**: once the dry run does what you want, send the same set with `change_script_grants {app, script_grants, reason}` and wait for the approval (above).
5. **A real run of the draft**: `run_script {app, handler}`, with the approved grants. It writes and sends for real, and a notification counts toward the 20. Check the records with `list_app_records`. `undo {app, run_id}` reverses everything the run wrote (`run_id` takes the place of `event_id`); a notification cannot be taken back.
6. **Publish** with `publish_app`. From then on the triggers run it. Either tool with `draft: false` runs the published script.
7. **Check on it later** with `get_app`: `script.last_runs` holds the last 10 runs with `ok`, `error` and the last 20 log lines of each.

Never upload a script that loops without end; a run that hangs is cut off and counts as a failure.

### What the user sees

Each run that wrote records, sent a notification or failed is one line in the app's Activity in Handroll ("Recipes' script ran at 7:00: 1 change, 1 notification"), with its logs. Writes are attributed to the script, not to you. The user can **undo a run** there, and can pause and resume the script on the app's page. So write log lines a person can read.

### A worked example

Recipes keeps one `summary` record up to date whenever a recipe changes, and reminds the user every morning at 7. The summary holds how many recipes there are and the title of the latest, meaning the one added last (the greatest `created`), not the one edited last. The app has two kinds:

```json script_kinds
[
  {"name": "recipe", "schema": {"type": "object", "properties": {"title": {"type": "string"}, "ingredients": {"type": "array", "items": {"type": "string"}}, "steps": {"type": "string"}}, "required": ["title"], "additionalProperties": false}},
  {"name": "summary", "schema": {"type": "object", "properties": {"count": {"type": "integer"}, "latest": {"type": "string"}}, "required": ["count", "latest"], "additionalProperties": false}}
]
```

`script.js`:

```js script.js
// Recipes: one `summary` record that always says how many recipes there are and which was added last,
// and a reminder each morning.

/** Work the summary out from the recipes as they are now, and save it if it differs. Safe to run twice, or beside another run. */
async function summarise(ctx) {
  let count = 0;
  let newest = null;
  let cursor;
  do {
    const page = await ctx.records.list({ kind: 'recipe', limit: 200, ...(cursor && { cursor }) });
    for (const recipe of page.records) if (!newest || recipe.created > newest.created) newest = recipe; // times are unix milliseconds
    count += page.records.length; // the trash is not listed
    cursor = page.cursor;
  } while (cursor);
  const data = { count, latest: newest ? newest.data.title : '' };

  // One summary: the oldest. Two runs at once can each have made one; the extra goes to the trash.
  const [found, ...extra] = (await ctx.records.list({ kind: 'summary' })).records.sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
  for (const record of extra) await ctx.records.remove({ id: record.id, version: record.version });
  if (found && found.data.count === data.count && found.data.latest === data.latest) return data; // nothing to write
  await ctx.records.put({ records: [{ kind: 'summary', data, ...(found && { id: found.id, version: found.version }) }] });
  return data;
}

export async function onRecord(events, ctx) {
  const summary = await summarise(ctx);
  ctx.log(`${events.length} recipe ${events.length === 1 ? 'change' : 'changes'}: now ${summary.count} recipes`);
  return summary;
}

// Works the summary out again as well, so a change that a failed or skipped run missed is put right by morning.
export async function scheduled(ctx) {
  const summary = await summarise(ctx);
  if (!summary.count) return 'no recipes yet, so no reminder';
  try {
    const sent = await ctx.notify({
      title: 'What are you cooking today?',
      body: `You have ${summary.count} ${summary.count === 1 ? 'recipe' : 'recipes'}. The latest is ${summary.latest.slice(0, 80)}.`,
    });
    ctx.log(`reminded on ${sent.sent} of ${sent.devices} devices`);
  } catch (error) {
    if (error.code !== 'conflict') throw error; // today's notifications are used up: not worth a failed run
    ctx.log('no reminder: the notification limit is reached');
    return 'not reminded';
  }
  return 'reminded';
}
```

Its grants, exactly what it uses and no more (with the user's own time zone):

```json script_grants
{
  "schedule": {"daily": 7, "tz": "Europe/London"},
  "on_record": ["recipe"],
  "records": {"recipe": "read", "summary": "write"},
  "notify": true
}
```

In order:

1. The kinds exist (from `create_app`, or `change_app_kinds {app, kinds: [<the summary kind>], grants: {"records": {"summary": "read"}}, reason}` and its one approval).
2. `write_app_files {app, files: {"script.js": "…"}}`. The file lands in the draft at once; uploading a script needs no approval, because without grants it can do nothing.
3. `dry_run_script {app, handler: "onRecord", script_grants: {…}}`: a dry run with the grants above, before anyone has approved them. `writes` shows the one `summary` it would put. Then `dry_run_script {app, handler: "scheduled", script_grants: {…}}` and read `notifications`.
4. `change_script_grants {app, script_grants: {…}, reason: "To keep the recipe count current and remind you each morning."}`. The result is `pending`: tell the user what the page will say, give them `approval.url`, wait, and check with `get_approval {approval_id}`.
5. `run_script {app, handler: "onRecord"}`, then `list_app_records {app, kind: "summary"}` to see it. This run also builds the summary for the recipes that were there before the script.
6. `publish_app`. Add a recipe and, a moment later, the summary has changed.
7. The reminder reaches only devices where the user turned notifications on in the app, so the app's page needs the switch from the Notifications section above.

### Connectors: reaching another service

A **connector** is a script's way to one outside service: a weather API, the user's fitness data, a webhook. Without a `hosts` grant a script has no network at all. Once the user grants it **hosts**, `fetch` in the script reaches those hosts and nothing else. A page of the app still cannot: a page that wants outside data reads a record the script wrote.

**Keys.** A service that needs an API key or token gets it from a **connector key**, which only the user can save, in Handroll under Settings, "Keys & connected services", confirmed with their passkey. You never see it, and neither does the script: Handroll adds it to each request on the way out.

- `list_connector_keys` shows what there is: `{"keys": [{name, host, header, scheme, created, last_used, connection?}], "redirect_url"}`. Never the key itself. An entry with `connection` is a connection (below).
- When the key you need is not there, ask the user to add it, and tell them exactly what to type: **what to call it** (a short name, like `Garmin`), **the service's address** (the host only, like `api.garmin.com`) and where on the service's site they get the key. Most services take it as `Authorization: Bearer <key>`, which is what Handroll sends by default. For any other form give them the two "Advanced" fields as well: the header name (`x-api-key`) and the word before the key (`Token`, or empty for the key alone). The header must be one a service takes a key in: Handroll refuses `host`, `cookie`, `content-type`, `user-agent` and other headers that shape the request itself, and any name that starts `cf-`, `x-forwarded-`, `sec-` or `proxy-`.
- A key is bound to the one address it was saved for and is never sent anywhere else. Saving the same name again replaces it. If the user removes it, the grants stay and every request that needs it is refused until they save a key with that name for that address again.
- **Never ask the user to paste a key to you, and never put one in `script.js`, another file, a record or a log.** Files and records are readable by the app's pages and by every agent.

**Connections.** Some services give no key to paste: the user signs in to the service and allows access (OAuth), and the service hands out a short-lived access token that has to be renewed. For those the user sets up a **connection**, in the same place, under "Connect a service". Handroll runs the sign-in, keeps the tokens, renews the access token before it runs out, and sends it as `Authorization: Bearer <token>`. **A script uses a connection exactly like a key:** `secret` names it, and the script sends its request without credentials.

- Only the user can connect a service, with their passkey and their own sign-in to the service. You cannot start it, and you never see a token, the client secret or the code.
- **What to tell the user.** They first register an app on the service's developer page (search for the service's "developer" or "API" settings), and give it this **redirect URL** (some call it a callback URL): the `redirect_url` that `list_connector_keys` returns, exactly as it is. Then, in Handroll, they type:
  - **what to call it** (a short name, like `Strava`) and **where your apps will reach it** (the API host your script will fetch, like `www.strava.com`);
  - from the developer page: the **authorization URL**, the **token URL**, the **client ID**, the **client secret** (left empty if the service gave none) and the **scopes** your script needs, separated by spaces. Give them the two URLs and the scopes yourself, from the service's API documentation; the client ID and secret only they can see. Both URLs must be `https://` addresses of the service.
  - Under "Advanced": how the client secret is sent to the token URL. Handroll sends it in the form by default (`client_secret_post`); pick "In a header" (`client_secret_basic`) only if the service's documentation says Basic authentication.
  - A service that needs something extra on the sign-in address (Google's `access_type=offline&prompt=consent`, to be given a token that can be renewed) takes it as a query on the authorization URL.
- An entry of `list_connector_keys` with `"connection": {scopes, connected, expires, refreshed}` is a connection. `"connected": false` means the service stopped accepting it (the user took access away, or it lapsed): requests that need it are refused, the user has been notified, and only they can fix it, with "Reconnect" in Settings. A grant that names a connection in that state is refused when you send it.
- The service must answer its token URL the standard way: JSON with `access_token` and `"token_type": "Bearer"`. A service that answers otherwise cannot be connected; say so to the user rather than work around it.

**A key traded for a token.** Some services take a pasted key only once: the key buys a token that lasts a while, and every other request carries that token. Their documentation says the key "is exchanged for" or "buys" an access token, or names an address to send the key to first. For those, the user saves the key as usual and the grant adds **`token_path`**: the path on the same host where the key is traded. Handroll then sends the key there and nowhere else (a `POST` with no body, the key in its header exactly as saved), keeps the token it gets back, and sends each of the script's requests with `Authorization: Bearer <token>` in place of any `Authorization` the script set. Neither you nor the script ever sees the key or the token.

- **Garmin's Personal API** works this way. The user saves the key with **what to call it** `Garmin`, **the service's address** `personal.connectapi.garmin.com`, and under "Advanced" the word `ApiKey` before the key (header `authorization`, as by default). The grant:

```json token_grant
{
  "schedule": {"daily": 6, "tz": "Europe/London"},
  "records": {"day": "write"},
  "hosts": [
    {"host": "personal.connectapi.garmin.com", "secret": "Garmin", "token_path": "/personalapitoken-service/personal-api/personal-api-key/token"}
  ]
}
```

  The approval page reads "It can contact personal.connectapi.garmin.com (read only), trading the Garmin key you saved for a short-lived token there".
- The token address may answer the token as JSON (`access_token`, `accessToken` or `token`, or a JSON string) or as plain text. Handroll keeps it until it runs out (the token's own `exp` when it is a JWT, else `expires_in` or `expiresIn`, else 15 minutes) and buys a new one a minute before. If the service answers **401** to a token Handroll kept, Handroll buys a new one and sends the request once more, once.
- **When the trade fails** the request is not sent, and the script gets Handroll's answer, not the service's: **403** "Handroll: the key "Garmin" was refused by "personal.connectapi.garmin.com" when Handroll traded it for a token, …" when the service turns the key down (the user should check the key and save it again), or **502** "Handroll: the address where the key "Garmin" is traded for a token on "personal.connectapi.garmin.com" could not be reached, or did not answer with a token, …" for anything else, a redirect included. No token is kept. For the next minute every request to that host gets the same answer without Handroll trying the key again; after that, the next request tries again. A key saved again is tried at once.
- **The token address is Handroll's.** A `fetch` to the `token_path` itself, in any spelling, or to a path under it, is refused with a 403: only Handroll sends the key there.
- `token_path` is only for a key the user pasted, never a connection (Handroll already renews those). Saving the key again, removing it, or changing `token_path` means the next request buys a new token.

**The grant.** `hosts` in `script_grants`, beside the other grants and under the same rules (the full set every time; adding needs approval; removing applies at once):

```json connector_grants
{
  "schedule": "hourly",
  "records": {"reading": "write"},
  "hosts": [
    {"host": "api.example.com", "methods": ["GET", "POST"], "secret": "Example"},
    {"host": "api.open-meteo.com"}
  ]
}
```

| Field | |
|---|---|
| `host` | the exact lowercase name, two labels or more: no `https://`, port, path, wildcard or IP address (however it is written: `127.1` and `0x7f.0.0.1` are addresses too); not `localhost` or a private name; not a Handroll address. A name with letters outside ASCII goes in its `xn--` form (`xn--mnchen-3ya.de`), and that is how the user is shown it. A subdomain is another host: `example.com` does not cover `api.example.com` |
| `methods` | a list from `GET`, `POST`, `PUT`, `PATCH`, `DELETE`. Left out, it is `GET` alone |
| `secret` | the `name` of a connector key or connection the user set up **for this same host**. A name with no key, a key saved for another host, or a connection the service has stopped accepting, is refused when you send the grants (`invalid`, field `script_grants.hosts`), so the key comes first. Leave it out for a service that needs no key |
| `token_path` | only with a `secret` that is a pasted key: the path on this same host where the key is traded for a token (above). It starts with `/` and has at most 200 characters, and no host, query, `#`, `%`, `\`, `//`, `.` or `..` part. Leave it out for a service that takes the key on every request |

At most 10 hosts, each named once. A host that is new, a method new to a host, a key on a host that had none (or a different key), and a `token_path` set, changed or taken away each need the user's approval. On the approval page the set above reads, after the sentences for the other grants:

- "It can contact api.example.com (read and send), using the Example key you saved"
- "It can contact api.open-meteo.com (read only)"

A host that uses a connection reads "…, using the Strava connection you set up".

`GET` is "read"; `POST`, `PUT` and `PATCH` are "send"; `DELETE` is "delete": "(send only)", "(read, send and delete)". Ask for the methods the script uses and no more.

**`fetch` in a script** is the standard one, and every request passes these checks in order. The first that fails answers **403** with a plain-text body that starts `Handroll: ` and says what was refused. It is an ordinary response, not a throw, so check `response.status` (or `response.ok`) every time and log `await response.text()` when it is not what you expect.

1. `https:` only, with no port. A user or password in the URL (`https://user:pw@…`) never leaves: it is dropped before the request is checked, so the request goes out without it and without any `Authorization` made from it (and is refused if one ever reaches the check). Do not put credentials in a URL; a service that needs them gets a connector key.
2. The hostname is exactly a granted `host`: "Handroll: this script is not allowed to contact "evil.example.net"".
3. The method is one that host was granted. `HEAD` and `OPTIONS` cannot be granted, so they are always refused. No websockets or other upgrades: a request with an `Upgrade` header is refused.
4. The body is at most 1,000,000 bytes.
5. When the host names a `secret`: the key is still saved for that host, and a connection is still accepted by its service and could be renewed when it needed to be.

- **The key is added for you.** With a `secret`, Handroll sets the key's header on each request and removes any `Authorization` header (and any header of the key's own name) that the script set. Send the request without credentials.
- **Some headers are never passed on:** `Host`, `Content-Length` (set again from the body), `Forwarded`, every `X-Forwarded-…`, `X-Real-IP`, `True-Client-IP`, `CF-Connecting-IP`, `CF-Worker`, and the method-override headers (`X-HTTP-Method-Override`, `X-HTTP-Method`, `X-Method-Override`). The rest go as you set them. A `#fragment` on the URL is dropped.
- **Redirects are not followed.** A redirect comes back as the 3xx it is, with its `Location`; following it is a new `fetch` through the same checks, so it works only when it stays on a granted host.
- A host that cannot be reached answers **502**, "Handroll: … could not be reached".
- The answer comes back as the service sent it: status, headers and body. There is no limit on its size, but the run still has its 25 seconds, so ask for little.
- With no `hosts` grant at all, `fetch` throws.
- `fetch` is the only way out: a script cannot open a raw socket, with or without hosts.

**Limits.** Each `fetch`, allowed or refused, is one of the run's 50 calls and requests (see Limits), and all of them share the run's 25 seconds: do not wait on a slow service in a loop. A trade of a key for a token is Handroll's own request, made for the script's `fetch`: it is not one of the 50, but its time is part of the 25 seconds.

**Testing.**

- **A dry run sends `GET` only.** `dry_run_script` refuses every other method with a 403 ("a dry run only sends GET"), because a `POST` would change something outside that no undo reaches. So test reads in a dry run, and writes to a service in a real run.
- **A trial never gets a key.** In a dry run with `script_grants` (a set the user has not approved), a request to a host that names a `secret` is refused with a 403 ("a trial run with grants the owner has not approved never uses a key"); hosts without a key work. To test with the key: get the grants approved, then dry-run without `script_grants`: that run sends the key, on `GET`. A trial never trades a key for a token either. A dry run with the approved grants does: the trade is Handroll's own `POST`, which changes nothing the user can see, so it is allowed while the script's own requests stay `GET` only.

**What the user sees.** Every request the script makes or tries is recorded (when, the method, the host and the path, whether it was allowed and the service's status; never the query string, headers or body) and listed on the app's page in Handroll under "What it contacted lately". A refused request is on that list too, and so is each trade of a key for a token, as a `POST` to its `token_path`.

```js connector-example.js
// Recipes-style sketch: once an hour, keep one `reading` record with the temperature outside.
export async function scheduled(ctx) {
  const response = await fetch('https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.1&current=temperature_2m');
  if (!response.ok) throw new Error(`weather: ${response.status} ${(await response.text()).slice(0, 200)}`); // a 403 from Handroll says why here
  const { current } = await response.json();
  const [found] = (await ctx.records.list({ kind: 'reading' })).records;
  await ctx.records.put({ records: [{ kind: 'reading', data: { celsius: current.temperature_2m }, ...(found && { id: found.id, version: found.version }) }] });
  return `${current.temperature_2m} °C`;
}
```

## Styling

- Design freely. `/_handroll/base.css` is an optional starting point: the system font, light and dark through `prefers-color-scheme`, form, button and list defaults (text fields, selects and textareas are full width; radio buttons and checkboxes keep their native size), safe-area padding, and defaults for the components below. All of it sits in `@layer handroll`, so any rule of yours wins.
- With `base.css` loaded, the `hidden` attribute always hides, even on an element your CSS gives a `display`. Without it, add `[hidden] { display: none !important; }` yourself, or a `display` rule will show your hidden banners and buttons.
- `var(--accent)` is the app's accent colour on every page, and `var(--on-accent)` is black or white, whichever reads on it. The platform sets both in a layer below your CSS, so a `--accent` of your own on `:root` wins, inside an `@layer` or not.
- Components are plain DOM with `data-slot="<component>-<part>"` and state attributes (`data-open`, `data-highlighted`, `data-selected`, `data-empty`). Style those. If your stylesheet uses its own `@layer`s, begin it with `@layer ui-sdk;`.
- **Where `data-slot` lands.** A part that wraps a native element puts the slot on that element, not on the wrapper: `dialog-trigger`, `dialog-close`, `menu-trigger`, `tabs-tab`, `toast-action`, `toast-close` and `input-clear` are on the `<button>`; `combobox-input` and `input` are on the `<input>`. Every other part carries its own slot (`dialog-content`, `menu-item`, `combobox-item`, `tabs-panel`, `field-label`, `toast-title`, …), and the toast's items sit in an `<ol data-slot="toast-list">`. The `ui-dialog` and `ui-menu` roots have none; select them by tag.
- **Placing a dialog.** `ui-dialog-content` opens as a top-layer popover, so the browser's popover styles (`inset: 0`, `margin: auto`, a fitted width) apply until you reset them. A bottom sheet is `ui-dialog-content { inset: auto 0 0 0; margin: 0 auto; width: 100%; }`, as in the example's `app.css`.
- **Moving the toasts.** `ui-toast-region` is the element that is positioned (`position: fixed`, at the bottom). To lift toasts above a fixed tab bar, set `bottom` on `ui-toast-region`; setting it on `[data-slot='toast-list']` does nothing.
- **`all: unset` undoes `box-sizing`.** A button reset with `all: unset` is back to `content-box`, so `width: 100%` plus padding overflows a phone-width page. Add `box-sizing: border-box` after it.

## Components

`/_handroll/ui.js` is UI SDK's Web Components (`@ui-sdk/web` 0.1.0-beta.17), served from your origin. Importing it once registers: **dialog** (`ui-dialog`), **menu** (`ui-menu`), **combobox** (`ui-combobox`), **tabs** (`ui-tabs`), **field** (`ui-field`), **input** (`ui-input`) and **toast** (`ui-toast-region`, plus `import { toast } from '/_handroll/ui.js'`). The example shows the dialog (`await dialog.api.open()` returns the submit button's `value` as `returnValue`) and the toast with an action. Parts get ids derived from the component's own (`editor-title` for `<ui-dialog id="editor">`), so do not give other elements those ids.

Read a component's Composition and Usage sections at https://ui-sdk.dev/docs/web-components, not whole pages (they are long), and never load its CDN files: the policy blocks them. Native elements are fine for anything simple (`<dialog>`, `popover`, radio buttons). Use the library for menus and comboboxes, where keyboard support is easy to get wrong.

## Expo apps

Choose Expo when the user's app already is an Expo project, or when the same code should also build for iOS and Android. For anything else, plain files are faster to write and to change. An Expo app is the one kind built before upload: build it with your own toolchain, on your own machine, and upload what the build writes.

- **Export one page.** Set `"web": { "output": "single" }` in `app.json`, then `npx expo export --platform web`. `static` output writes React Native Web's styles into `style="…"` attributes, which the content security policy blocks and the app never puts back, so its layout falls apart. `server` output needs a server of its own.
- **Push `dist/` with git.** An export is many files and its bundles are large, so send it with git (read Working with git first). Keep the Expo project outside the clone, export, copy `dist/` over the clone, then commit, push and `git_sync`:

  ```sh
  rsync -a --delete --exclude '.*' --exclude _headers --exclude script.js dist/ <clone>/
  ```

  `--exclude script.js` keeps `--delete` from removing the app's script, which the export does not hold.

- **Leave out** what an app cannot hold or the platform answers itself: dot paths (`_expo/.routes.json`; the `--exclude '.*'` above also keeps the clone's `.git`), `_headers`, and a service worker or manifest of the app's own.
- **No service worker or manifest of your own.** Handroll's service worker opens the app offline and installs updates, and its manifest names the app and draws its icons from `create_app`. Remove a Workbox or `expo-pwa` setup and every `navigator.serviceWorker.register` call, and drop the manifest link from `+html.tsx`.
- **Records through one adapter file.** The web build loads the data client at run time; no npm package stands in for it. In `handroll.ts`:

  ```ts
  // handroll.ts: the web build, served by Handroll.
  const CLIENT = '/_handroll/client.js';
  export async function client() {
    const { handroll } = await import(/* webpackIgnore: true */ CLIENT);
    return handroll;
  }
  ```

  The URL is a variable and the comment is there so the bundler leaves the import alone instead of looking for the file. Beside it, `handroll.native.ts` exports the same functions for a native build, which Metro picks instead: a native build has no Handroll origin to import from, and Hermes cannot compile `import()` of a variable. Until the native build has its own way to your records, its `client()` throws. Every other file imports `./handroll` and never names the client's URL.
- **Run-time styles work.** React Native Web, Reanimated, expo-image and expo-font add `<style>` elements as they run, and each one made with `document.createElement` gets the page's nonce. A `<style>` written with `innerHTML` is still blocked.
- **Deep links.** Every route of Expo Router is an address: `/quests/42` serves `index.html`, which routes itself, and the service worker does the same offline. Keep Expo's absolute asset paths (`/_expo/…`, `/assets/…`) and leave `experiments.baseUrl` unset, so a nested route still finds them.
- **Caching.** Files under `_expo/static/` are named by their content, so the browser keeps each one for a year without asking again. Never change a file there and keep its name.
- **Preview it** like any app. Check the console for CSP violations, then open a deep link directly.

## The preview cycle

1. `write_app_files` with your files writes a draft. Nothing changes on the phone.
2. `preview_app` returns the draft's URL on `{{PREVIEW_HOST}}` with a token that opens it once. Open it in your own browser, which then keeps the preview for an hour; reloading is fine, but another browser needs a new `preview_app` link. It shows real records; its writes are real, attributed to you and undoable. It has no service worker and no offline queue, so offline behaviour (opening with no signal, queued writes, `update-ready`) can only be checked after `publish_app`, on the live app.
3. Look at it: check the console for errors (a CSP violation is an error), try the main flows, try a narrow phone-sized window and the dark scheme.
4. Revise with `write_app_files` and reload the preview. For a small fix, send `edits` (replace one exact passage of a file) rather than the whole file; `get_app_file` returns a file's current text.
5. `publish_app` makes it live. By default it waits for the user first (see below), and the version goes live when they approve exactly the files they were shown (an upload after asking means asking again). Open phones get `update-ready`. `publish_app` with an earlier `version` rolls back.

## Changes that wait for the user

`create_app`, `publish_app`, `duplicate_app`, `change_app_kinds`, `change_app_identity` and, when they add anything, `change_app_grants` and `change_script_grants` need the user's yes. They give it on a Handroll page, with their passkey, where they see exactly what would change; their phone is told that a request waits. The change is applied the moment they approve. Every one of these tools takes a `reason`: one or two plain sentences that the user reads on that page as your words.

How you learn of the decision depends on the app you run in:

- Most often the call returns `{"status": "pending", "approval": {"id", "url", …}, "message"}`. Give the user `approval.url` (only they can approve, on that page), then call `get_approval {approval_id}`. It changes nothing and answers `{"status": "applied", "value": <the app>}`, `"pending"` again, or `"denied"`.
- Some apps follow the call in the background and hand you its result once the user has decided, however long that takes. The result has the same shape. Until it comes, tell the user that a request waits for them, with its link: `list_approvals` has it.
- `list_approvals` lists your requests that still wait, whatever became of the call that made them.

A denied request changes nothing. Do not send it again unchanged; ask the user what they want.

## Working with git

On a Handroll that keeps versions in git, every app has its own git repo and every version is a commit on its `main` branch. You can clone it, work with your own tools, push, and turn the push into the draft. `get_app` tells you whether this Handroll does: `"git"` is `{head, error}` when it does and `null` when it does not.

**The repo holds the app's files and nothing else.** This surprises agents, so read it before you clone:

- Every file in the tree is a file of the app, at the path it is served from. `index.html` at the root of the repo is `/`.
- No `.gitignore`, no dot files and no dot directories (`.github/`, `.vscode/`), no `node_modules/`, no notes to yourself. A path that starts with a dot is refused, like any path `write_app_files` would refuse.
- No symlinks and no submodules. An executable file is stored as a plain file.
- None of the platform's paths (`api/`, `auth/`, `_handroll/`, `install`, `share`, `sw.js`, `manifest.webmanifest`, `icon.svg`, the platform's PNG icons).
- The same limits as `write_app_files`: 10 MB a file, 25 MB for all files together, 2,000 files.
- So keep sources, build tools and scratch files **outside the clone**, and build into it. To keep git from adding a stray file, list it in `.git/info/exclude`, which is never pushed.

### When to use it

- **`write_app_files`** for most work: a few files, a small fix with `edits`. One call, no token.
- **git** when there are many files or large ones (one `write_app_files` call carries about 3 MB), when you build with real tooling on your own machine, or when you want to read how an app changed (`git log`, `git diff`).

Both write the same draft. Every version `write_app_files` makes is also a commit, so you can mix them: after `write_app_files`, `git pull` before you go on in a clone.

### The cycle

1. **`git_token`** with `write: true` returns `{remote, token, scope, expires, branch, head, message}`. The token works for one hour, for this one repo. `message` has the exact commands.
2. **Clone**, passing the token in a header for that one command:

   ```sh
   git -c http.extraHeader="Authorization: Bearer <token>" clone <remote> <folder>
   ```

   The clone holds the draft's files when the app has a draft, otherwise the live version's.
3. **Change, commit, push to `main`**, from inside the folder:

   ```sh
   git add -A && git commit -m "Add the week view"
   git -c http.extraHeader="Authorization: Bearer <token>" push origin HEAD:main
   ```

   Only `main` is read. Other branches are ignored.
4. **`git_sync`**. A push changes nothing by itself: Handroll does not watch the repo, so until you call `git_sync` the draft, the preview and the live app are what they were. `git_sync` makes the head commit's files the draft's **whole** file list (a file you deleted in git is deleted from the draft; a draft is started if there is none) and returns `{status, commit, app, message}`: `"synced"`, with the app's files as `write_app_files` lists them, or `"unchanged"` when `main` is already the newest version. The first line of your commit message becomes the version's note unless you pass `note`.
5. **`preview_app`**, look, then **`publish_app`**, exactly as in the preview cycle above. `publish_app` publishes the draft as Handroll holds it, so a push you have not synced is not published: while `main` holds a commit that is not the draft, publishing the draft is refused (below) until you call `git_sync`.

**The token is a credential.** Pass it only in `http.extraHeader` on the command line, as above. Never put it in the remote URL, in `.git/config`, in a file or a record, and never show it to the user. With `write: false` (the default) `git_token` gives a token that can only clone and fetch. A write token gives you no more than `write_app_files` does: files into a draft. Publishing keeps its own approval.

### When a push is refused

`git push` itself succeeds for any tree. The rules are checked by `git_sync`, and a commit that breaks one does not become a draft:

```json
{"error": {"code": "invalid", "message": "\".gitignore\" is not a path an app can hold. A path is relative, like \"index.html\" or \"js/app.js\": letters, digits, \".\", \"_\", \"-\", \"@\" and \"+\", no leading slash, no \"..\" and no name that starts with a dot", "field": "files..gitignore"}}
```

`field` is `files.<path>`: the file that broke a rule, and `message` says which (a path an app cannot hold, a path that belongs to the platform, a symbolic link, a git submodule, or a file over 10 MB). When all files together pass 25 MB, `field` is `files`. Nothing was written. Fix it in a new commit (`git rm --cached .gitignore`, commit, push) and call `git_sync` again. Other answers:

- **`invalid` with `field` `files`, saying to push in smaller commits:** one sync reads at most 300 added or changed files. Push part of the change, `git_sync`, then the rest.
- **`upstream`:** the git service did not answer. Nothing changed; wait and call again.
- **`conflict`:** the draft changed while you synced (another `write_app_files`). Call `git_sync` again.

And from `publish_app`, when you pushed and did not sync:

```json
{"error": {"code": "conflict", "message": "Files were pushed to this app with git (commit 3f2a91c) and have not been taken into the draft, so publishing now would leave them out. An agent takes them in with git_sync; then publish. To publish the draft as it is instead, change any file with write_app_files first: that puts the repo back on the draft.", "unsynced": "3f2a91c…", "commit": "9b1d04e…"}}
```

`unsynced` is the commit `main` holds and `commit` the draft's. Call `git_sync`, preview, and publish again. Going back to an earlier version (`publish_app` with `version`) is not held up by a push.

If `write_app_files` writes files while a pushed commit is still unsynced, Handroll's next commit puts `main` back on the draft's files: your commit stays in the history but is no longer what `main` holds. `git pull`, redo the change on top, push and `git_sync`.

### What `get_app` shows

- Each of `versions` has `commit`: the commit that holds exactly that version's files. A draft's `commit` moves with each write to it; a published version's never changes. `null` means the version has no commit yet: it was written before this Handroll kept git, its commit failed, or its commit is still being made. `git.error` in `get_app` says when one failed; a commit still being made shows up within a few minutes.
- `git.head` is the newest version's commit. `git.error` says why the newest version has no commit when the last try failed. The version is saved and works all the same, and Handroll tries again by itself; `git_token` and `git_sync` also catch it up.
- When publishing needs the user's approval, the request is held to the version's files and to its commit. The user sees what changes, file by file. If you change the draft before they decide, approving is refused: ask again.

### When this Handroll keeps no git

The feature can be switched off. Then `get_app` shows `"git": null`, every `commit` is `null`, and `git_token`, `git_sync` and `duplicate_app` answer:

```json
{"error": {"code": "conflict", "message": "This Handroll does not keep app versions in git, so there is nothing to clone, push to or copy from. Upload files with write_app_files; versions, publishing and going back to an earlier version work without git.", "feature": "git"}}
```

That is not a fault and retrying does not help. Use `write_app_files` for everything; versions, preview, publishing and rollback are the same.

### Copying an app

`duplicate_app` (`app` is the source's slug; `slug` and `name` are the copy's; `icon` and `accent` default to the source's) makes a new app whose first draft holds the files of the source's **live** version, with the same kinds and grants. It needs the user's approval like `create_app`, and the page tells them it is a copy and that the records are not copied.

- **Not copied:** the records (the copy starts empty), what the script may do (a copied `script.js` runs nothing until you ask for `script_grants` on the copy and the user approves), the devices it is installed on, and the version list in `get_app`. The copy's repo does keep the source's git history.
- **The source must have been published**, else `conflict`: publish it first.
- The copy has a draft and nothing live. `preview_app` it, then `publish_app`.

## Good practice

Guidance, not rules; nothing enforces it.

- **Fast.** Keep files small; import `ui.js` only on pages that use components. Render the list before anything else. `limit` and `cursor` instead of loading everything.
- **Accessible.** Every input has a `<label>`; buttons are `<button>` with text or `aria-label`; headings in order; colour contrast of at least 4.5:1 in both schemes; visible focus; touch targets of 44 px.
- **Safe.** Put record data into the page with `textContent` or attributes, never `innerHTML`.
- **Honest.** Show queued writes as not synced yet, and say so when a write fails.
