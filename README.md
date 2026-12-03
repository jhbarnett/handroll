# Handroll

**Roll your own apps, on demand.**<br>
Just ask your agent.<br>
Works with: Claude, ChatGPT, Gemini

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/gethandroll/handroll)

[`docs/deploy.md`](docs/deploy.md) says what to have ready and every step.

Handroll is an alternative to Claude's installable apps: your AI agent builds personal web apps, that install to your home screen or dock, quick and easy. Your agent writes each app over MCP, you approve it with a passkey, and the app's data lives as typed records in a database in your own Cloudflare account.

<p align="center"><img src="docs/media/demo-play.gif" width="240" alt="Husky Hop being played on a phone: from its title screen, a husky bounces up snowy ledges past bones while the score climbs."></p>

Husky Hop was made with one sentence to Claude and one approval. **12 minutes** after the ask, it was on the home screen:

| 1. Ask | 2. Approve | 3. Claude builds it | 4. It is on your phone |
|:-:|:-:|:-:|:-:|
| <img src="docs/media/demo-1-ask.png" width="200" alt="A chat with Claude. The person asks: Make me a game like Doodle Jump, starring my husky, with Handroll. Claude names it Husky Hop, says it is waiting for approval and starts writing the game."> | <img src="docs/media/demo-2-approve.png" width="200" alt="Handroll's approval page: Claude wants to create an app called Husky Hop. It will keep runs: height, score, treats. Two buttons, Approve and Don't allow."> | <img src="docs/media/demo-3-build.png" width="200" alt="A summary of Claude's work on the game: it captures the page, runs a bot through the game to test that it can be played, and checks that every ledge is within reach of a jump."> | <img src="docs/media/demo-4-home.png" width="200" alt="An Android home screen with the Husky Hop icon beside other apps made with Handroll."> |

Then one more sentence, and the game changed:

| 5. Ask for a change | 6. It changes |
|:-:|:-:|
| <img src="docs/media/demo-5-change.png" width="200" alt="The same chat. Claude offers to put the dog's name on the title screen. The person replies: His name is Ford. Also add a jetpack and make it a starry night."> | <img src="docs/media/demo-6-changed.gif" width="200" alt="Husky Hop being played after the change: a night sky with a moon and an aurora, the husky picks up a jetpack and flies up past the ledges, and the run ends on Good boy, Ford! with a new best score of 841."> |

Husky Hop is one of nine apps on that phone, all made with Handroll. Four of the others:

| Nines | Morsel | Healthy Bitz | Corpus |
|:-:|:-:|:-:|:-:|
| <img src="docs/media/app-nines.png" width="200" alt="Nines: a hard sudoku in play, with a timer, undo, erase, pencil marks, check and hint, and a daily puzzle."> | <img src="docs/media/app-morsel.png" width="200" alt="Morsel's Pantry tab: 22 things to get from 5 planned recipes, grouped by aisle, each with its amount and its recipe, and a button to share the list."> | <img src="docs/media/app-healthy-bitz.png" width="200" alt="Healthy Bitz's Awards tab: a level and experience bar, and a showcase of pixel-art posters and ticket stubs earned from daily habits."> | <img src="docs/media/app-corpus.png" width="200" alt="Corpus: a reading desk of 44 articles with topic filters, each article with a summary, tags, reading notes and a save button."> |
| A sudoku game | Recipes, a week's plan and the shopping list they add up to | Daily habits as quests, with awards to collect | A reading desk for articles worth keeping |

## How it works

1. **Ask your agent.** Connect your agent to your Handroll's MCP server and say what you want ("an app to keep links from my phone"). The agent proposes the app, then calls `create_app` with its name, icon and the kinds of record it will store, each a JSON Schema.
2. **Approve with a passkey.** Creating an app waits for you. The agent hands you a link (and your phone gets a push if you turned notifications on). The approval page says in plain words what the app will keep and what your phone may do with it. Only your passkey session can approve.
3. **Open the app on your phone.** The agent uploads the app's HTML, CSS and JavaScript, previews the draft in its own browser and publishes it. The app gets its own subdomain. The first time you open it, you confirm with your passkey, and you can install it to your home screen.

What the platform does around the agent's files:

- **Records.** Every write is checked against the kind's schema, versioned and logged. Deletes are soft and every change can be undone.
- **Approvals.** Creating an app, renaming or restyling it, changing what it stores or what the phone may touch, adding to a script's grants, and (unless you turn it off) publishing a new version all wait for your yes.
- **Isolation.** Each app is its own origin with a strict content security policy and a token that reaches only its own kinds. A draft is served on a separate preview origin.
- **Offline.** Apps open with no signal, and writes made offline are queued and sent when the phone is back online.
- **Notifications.** An app can offer Web Push, and the agent can send through it (20 a day per app).
- **Scripts.** An app may have a server-side script that runs on a schedule or when records change, in a sandbox, with only the grants you approved: AI through Workers AI, and outside services through a proxy that adds keys you saved.
- **The super app.** At the root of your domain: your apps, pending approvals, connected agents, everything that changed with undo, and settings.

## What works today, and what does not

Works, and is tested end to end:

- Accounts, each with a username and passkeys. The first account is the admin and invites others with single-use links. Nobody sees another account's apps or records.
- Android (Chrome) and desktop Chrome: install, offline use, the Android share target and notifications.
- Claude (incl. Duet and Code), ChatGPT (and Codex), and Gemini, each connected as a custom connector over MCP with OAuth.
- An agent you connect can read and change everything you keep. Approvals, soft deletes and undo limit what it can do without you.

Not there yet:

- **iPhone.** Not supported. The install page shows the Add to Home Screen steps, but nothing has been tested on an iPhone, and Safari delivers push only to an app added to the Home Screen. On an iPad, an app installs from Safari with those steps; offline use and notifications have not been tested there.
- **Sharing.** Each account's apps and records are its own: nothing is shared between accounts, and there is no sign-up without an invite.
- **Other agents.** The server speaks standard MCP over Streamable HTTP with OAuth, so other clients may work too.
- **Install UX.** Installing progressive web apps on iOS or Android's in-app browser leaves a lot to be desired.  
- **Additional Grants** Apps capable of using Location, Camera, Microphone, and other web/device APIs.
- **DB Isolation.** A provisioned D1 per account.

## Deploy your own

Handroll runs as one Cloudflare Worker with D1, KV, R2, Workers AI and Dynamic Workers, on your own Cloudflare account and domain. The button at the top of this page sets it up, and [`docs/deploy.md`](docs/deploy.md) is the guide. In short, you need:

- **The Workers Paid plan** ($5/month).
- **A custom domain on the same Cloudflare account**, with nothing else on it that you want to keep.
- **Two DNS records on that domain**, added before you press the button. The deploy stops without them and prints the commands:

  ```sh
  cf dns records create --zone example.com --body '{"type":"AAAA","name":"example.com","content":"100::","proxied":true}'
  cf dns records create --zone example.com --body '{"type":"AAAA","name":"*.example.com","content":"100::","proxied":true}'
  ```

The button asks for two things: a setup secret of your choosing, and your domain. After the deploy you create your passkey at `https://<your domain>/signin` and connect your agent.

### What it costs to run

The Workers Paid plan is $5/month, and for one person Handroll stays inside what that includes. Each app with a script counts as one Dynamic Worker on each day its script runs. Workers AI is charged by use, only when a script you allowed calls a model, and Handroll sets conservative limits by default.

## Connect your agent

<img src="docs/media/settings-agents.png" width="240" align="right" alt="Handroll's Settings on a phone. Under Who builds your apps: ChatGPT, Gemini, Codex and Claude, each with the date it was connected and a Revoke button. Below, Connect another agent, and a ticked box: Tell me when an agent needs my approval.">

Your Handroll's MCP server is at `https://<your domain>/mcp` (Streamable HTTP, OAuth). The super app's "Connect an agent" card has an **Add Handroll to Claude** button, which opens Claude's **Add custom connector** box with that address filled in.

Gemini and ChatGPT take the same address as a custom connector, added on their websites rather than in their phone apps: in Gemini under **Settings → Connected Apps → Custom apps** (a personal Google account is needed), in ChatGPT at `chatgpt.com/plugins` under **+ → Add custom MCP server**. Choose OAuth, then approve the connection with your passkey as above. Once added on the web, Gemini's phone app can use it too.

Then ask for an app. The card also has a starter message to paste, if your agent needs an introduction to Handroll.

## Develop locally

You need Node 22 and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
node scripts/secrets.mjs > .dev.vars     # the four secrets, freshly made
pnpm migrate:local
pnpm dev
```

The super app is then at `http://handroll.localhost:8787`. Enrol your first passkey there with the setup secret. An app is served at `<slug>--<username>.apps.localhost:8787` and its draft at `<slug>--<username>--preview.apps.localhost:8787`, and an agent on the same machine connects to `http://handroll.localhost:8787/mcp`. `PORT` moves every local command, so several checkouts can run side by side. `.dev.vars` is gitignored.

| Command | Does |
|---|---|
| `pnpm dev` | Worker and super app on one Vite server on `PORT` |
| `pnpm typecheck` | Make the `Env` type from `wrangler.jsonc`, then type-check the Worker and `web/` |
| `pnpm build` | Production build into `web/dist/` |
| `node scripts/smoke.mjs <origin>` | Probe a running Handroll: health check, landing page, super app, MCP, OAuth metadata, a subdomain with no app |

[`client/guide.md`](client/guide.md) is the guide your agent reads before it writes an app.

## What this repository is

This is the full source of Handroll as it is deployed, comments and all, under the AGPL (version 3 only). It is developed in a private repository and arrives here as snapshots, one commit each, so there is no pull request to send: open an issue, and a change lands with a later snapshot. [CHANGELOG.md](CHANGELOG.md) says what each one brought, and [`CONTRIBUTING.md`](CONTRIBUTING.md) says what makes an issue easy to act on.

The test suite is not included. It runs on this same code before each snapshot is published, and the snapshot itself is type-checked and built; here you have `pnpm typecheck`, `pnpm build` and the deploy check in [`docs/deploy.md`](docs/deploy.md).

## License

Handroll is free software under the GNU Affero General Public License, version 3 only ([`LICENSE`](LICENSE)). You may run it and change it. If you change it and let other people use your copy over the network, the license asks you to offer those people the source of your version; the "Source code" link on the landing page is there for that, so point it at your own repository. The data client and platform files in `client/` and the example apps in `examples/` are under the MIT License (`client/LICENSE`, `examples/LICENSE`), so apps built on them can use any license.

## Problems

Open an issue at [github.com/gethandroll/handroll/issues](https://github.com/gethandroll/handroll/issues). For a security problem, please do not open a public issue: use "Report a vulnerability" on the repository's Security tab, as [`SECURITY.md`](SECURITY.md) describes.
