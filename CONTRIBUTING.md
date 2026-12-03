# Contributing to Handroll

Thanks for wanting to help. The most useful things you can send are a clear bug report, a deploy that went wrong, and what you wanted Handroll to do that it could not.

Found a security problem? Don't open an issue. Follow [`SECURITY.md`](SECURITY.md) instead.

## How this repository works

Handroll is developed in a private repository and arrives here as snapshots, one commit each. A pull request opened here cannot be merged: the next snapshot would replace it. So a contribution starts as an [issue](https://github.com/gethandroll/handroll/issues), a maintainer makes the change where Handroll is developed, and it reaches this repository with a later snapshot. [`CHANGELOG.md`](CHANGELOG.md) says what each snapshot brought.

You can still show code. A diff or a link to a branch of your own copy, put in the issue, is often the clearest way to say what you mean. We read it as a proposal and may apply it as it is, change it or solve the problem another way.

## Reporting a bug

Search the open issues first. Then tell us:

- what you did, what you expected and what happened instead;
- the commit of this repository your copy is at;
- the device and browser, and the agent (Claude, ChatGPT, Gemini or another) if one was involved;
- the exact text of any error, from the page, the agent or `wrangler tail`.

Leave out your domain's secrets, your setup secret and anything from your records that you would not want public. Issues here are public.

If a new deploy does not work, run the check in [`docs/deploy.md`](docs/deploy.md) and include what it printed.

## Asking for a change

Say what you were trying to do, not only the feature you have in mind: the problem tells us more than the design. Handroll is young and moves fast, and it stays small on purpose, so some good ideas will get a no. We will say why.

## Working on your own copy

Your copy is yours to change; the license below is the only condition. The README's "Develop locally" section sets it up. This repository has no test suite: the tests run on this same code before each snapshot is published. What you can run here:

| Command | Checks |
|---|---|
| `pnpm typecheck` | Makes the `Env` type from `wrangler.jsonc`, then type-checks the Worker and `web/` |
| `pnpm build` | The production build |
| `node scripts/smoke.mjs <origin>` | Probes a running Handroll |
| `node e2e/deploy/check.mjs <origin>` | Goes through a deployed Handroll end to end. [`docs/deploy.md`](docs/deploy.md) says what it needs |

If you send code in an issue, these make it easier to take:

- The simplest thing that fully works. No compatibility layers, no speculative options.
- A new migration is a new numbered file in `migrations/`. Never edit one that exists, and only add to the schema, so that the version of the code before it still works and a deploy can be rolled back.
- Errors should teach: say what failed and what to do next, the way the existing ones do.
- If you change how apps behave, [`client/guide.md`](client/guide.md) changes too. It is what an agent reads before it builds an app.
- A comment says the fact and the reason. Code is published with its comments.

## Using coding agents

Much of Handroll is written with coding agents, and you are welcome to use them. You are still the author: read what you send, run the checks yourself, and keep secrets out of prompts, logs and issues.

## License

By contributing, you agree that your contribution is licensed under the same license as the files it changes:

- the platform, everywhere except the two folders below, under the [GNU Affero General Public License v3.0 only](LICENSE);
- the data client and platform files in `client/` and the example apps in `examples/`, under the MIT License (`client/LICENSE`, `examples/LICENSE`).

There is no contributor license agreement, and nothing to sign.
