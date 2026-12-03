# Changelog

What changed in Handroll, newest first. Each entry is also the message of the commit that brought it.

## A deploy that would not answer now fails, and says how to fix it

A deploy onto a domain with no DNS records used to end well, and the domain did not resolve. So did a deploy whose `BASE_HOST` still said `example.com`: it had no routes and answered nothing.

`pnpm run deploy` (`scripts/deploy.mjs`) now checks before it changes anything: the domain is set, the database and namespace ids are real, a new Worker has a setup secret, and the domain's two DNS records exist and are proxied. Then it applies the migrations, deploys, and asks the deployed Handroll for its pages. When any of that fails the build fails, and the log ends with a block that starts `DEPLOY FAILED:` and gives the command that fixes it. A deploy that works ends with `DEPLOYED: https://<your domain> answers`.

`docs/deploy.md` opens with every step in one table, has the command for each step you do by hand, and lists each failure with its fix. The Deploy to Cloudflare form says that the two DNS records come first.

If you deployed before this: the `deploy` script in `package.json` is now `node scripts/deploy.mjs`, which runs the migrations itself. Keep your own `wrangler.jsonc` as before.

Also in this release: an app's install page shows the steps by hand as numbered pictures, for Android when Chrome offers no install prompt and for iPhone and iPad. And where the screens named the installed app as the one acting, they now say "You" in place of "Your phone".

## Accounts, and every app at its owner's own address

Handroll now has accounts. Each person has a username and signs in with passkeys. The first account is the admin, who invites others with single-use links, makes a recovery link for someone who has lost every passkey, and can suspend an account. Nobody sees another account's apps or records. Adding a passkey now asks for one you already have, a passkey can be removed, and "Sign out everywhere" ends every session.

Every app is now served at `<app>--<username>.example.com`, and its draft at `<app>--<username>--preview.example.com`, so two people can each have an app called `recipes`. The first time you open an app on a device, it sends you to your Handroll to confirm with a passkey, and back.

If you deployed before this: the update makes your account the admin, and you pick a username the next time you sign in. Your apps, records, saved keys and connected agents stay. Each app's old address stops answering, and the sign-ins and notification subscriptions of installed apps are removed. So open each installed app online once before you update, so that nothing is waiting to be sent. After the update, remove it from the home screen, open its new address, install it again and turn notifications on again.

Also new: a script can reach a service whose key buys a short-lived token, such as Garmin's Personal API (`token_path` on a `hosts` grant; `client/guide.md` says how), and an app's new icon shows in Handroll right away.

## The README's demo is one real session: a game asked for, made, changed

The README opened on a recording of a tool call and a sample Bookmarks app. It now shows one session on a phone: a person asks Claude for a game, approves it, and has it on the home screen twelve minutes later, then asks for a change and plays that. Two recordings and five screenshots tell it, cropped and not otherwise edited.

Beneath the demo are screenshots of four other apps made with Handroll. Beside "Connect your agent" is one of Settings, with four agents connected.

`docs/media/demo.gif` and `docs/media/demo.mp4` are gone. The new recordings and screenshots are in `docs/media/`.

## A security policy and a contributing guide

`SECURITY.md` says how to report a vulnerability in private, what to expect after you do, what is in scope and which risks are accepted for now. `CONTRIBUTING.md` says how a change reaches this repository: as an issue, since each release arrives here as one snapshot and a pull request cannot be merged.

## The Deploy to Cloudflare button asks for your domain and one secret

The button's form asked for every setting, and would not go on while the ones meant to stay empty were empty. `wrangler.jsonc` now names one setting, `BASE_HOST`, your domain. Every other one has a default in `vite.config.ts`.

The build also makes the two routes from `BASE_HOST`, so there are no routes to write in `wrangler.jsonc`. To set your own, add `routes` there and the build leaves them alone.

The form also asked for four secrets. It now asks for one, the setup secret, which you choose. The deploy makes the key pair for notifications and the key that saved connector keys are encrypted under, for a Worker that lacks them, and never replaces the ones a Worker has (`scripts/deploy.mjs`). `docs/deploy.md` says what that means if you delete the Worker, and how to hold the keys yourself.

For local runs, `node scripts/secrets.mjs > .dev.vars` makes all four secrets. It replaces the script that made only the key pair.

The steps for deploying moved from the README to `docs/deploy.md`, and the two DNS records now come before the button, so a new Handroll answers as soon as its first deploy ends.

If you deployed before this: when you take this version, keep your own `wrangler.jsonc`. Its routes and settings go on working as they are.

## New package releases wait a week

pnpm now resolves only to package releases that are at least a week old (`minimumReleaseAge` in `pnpm-workspace.yaml`), since most malicious releases are pulled from the registry within days. Installing from the lockfile is unchanged. To take a newer release sooner, name the package in `minimumReleaseAgeExclude`.

## Handroll: apps your agent builds, in your own Cloudflare account

The first public release. Your AI agent builds small personal web apps over MCP, you approve each one with a passkey, and the app installs on your phone. Its data lives as typed records in a database in your own Cloudflare account.

The Deploy to Cloudflare button in the README sets up a copy of your own: the Worker, its database, its storage and its secrets. `docs/deploy.md` says what the button needs and what to do after it.
