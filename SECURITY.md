# Security

Handroll keeps people's records and runs code that agents write, so we take reports seriously and would rather hear about a problem early than late. Thank you for looking.

## Reporting a vulnerability

Please report privately. Do not open a public issue, pull request or discussion for a security problem.

Use [Report a vulnerability](https://github.com/gethandroll/handroll/security/advisories/new) on this repository's Security tab. It opens a private advisory that only the maintainers can see.

Include what you can of:

- what an attacker can do, and as whom (no session, an installed app's token, a preview token, a connected agent, or an app's script);
- the host and route, or the MCP tool, involved;
- steps or a script to reproduce it, against a local copy if you can;
- the commit of this repository you tested.

You do not need a working exploit. A clear description of the flaw is enough.

## What to expect

- We acknowledge a report within 3 business days.
- We tell you within 10 business days whether we accept it, and how severe we think it is.
- We aim to fix a critical or high finding within 30 days, and others within 90.
- We keep you informed until it is fixed, and credit you in the advisory unless you would rather we did not.
- We ask that you keep the details private until a fix is published or 90 days have passed, whichever comes first. If a fix needs longer, we will say why and agree a date with you.

Handroll is maintained by a very small team, so these are commitments of effort, not a service-level agreement. There is no bug bounty.

## Supported versions

Handroll is released continuously, not in numbered versions. This repository gets each release as a snapshot, one commit on `main`.

| Version | Supported |
|---|---|
| The latest commit on `main` | Yes. A fix arrives as a new snapshot. |
| An older snapshot, or a copy you have changed | No. Update to the latest `main`. |

If you run your own copy, you are responsible for deploying fixes to it: the README's "Updating" section says how to take a new snapshot. Advisories name the commit that fixes each issue, and [`CHANGELOG.md`](CHANGELOG.md) says what each snapshot brought.

## Scope

In scope:

- The Worker in `src/`: the records API, sign-in and passkeys, app and preview tokens, approvals, the MCP server and agent OAuth, push, scripts and their sandbox, `Egress`, connector keys and connections.
- The super app in `web/` and the platform files in `client/` that every app origin serves (the data client, the service worker, the grant and install pages).
- The way app origins are isolated from each other and from the super app: cookies, content security policy, preview hosts.
- The migrations in `migrations/`, and the configuration and deploy steps this repository ships (`wrangler.jsonc`, the `deploy` script in `package.json`, [`docs/deploy.md`](docs/deploy.md)).

Out of scope:

- An app's own front-end code and script. Agents write those for their owner; a flaw in one person's app is theirs to fix, unless the platform lets it reach beyond what the platform promises (another app, another owner, a key, an approval).
- The example apps in `examples/`, except where they show a platform flaw.
- A deployment run by someone else, and anything that comes from how they configured it. Tell the person who runs it.
- Cloudflare, GitHub, the browsers' push services, Workers AI and the agents themselves (Claude, ChatGPT, Gemini). Report those to their owners.
- Denial of service, volume or load testing, and spam to a sign-up form.
- Social engineering, phishing and physical attacks.
- Reports from automated scanners with no shown impact, missing headers with no exploit, and clickjacking of pages that hold no action.
- The risks listed below under "Known and accepted", unless you find a way past the limits they describe.

## Testing safely

- Test against your own local copy (`pnpm dev`, see "Develop locally" in the README) or your own deployment. There you hold the setup secret, so you can enrol a passkey and see every side of a flaw.
- On a deployment that is not yours, the maintainers' own included, do not try to read, change or delete data that is not yours, do not try to enrol a passkey or guess the setup secret, and stop as soon as you reach data that is not yours. Tell us what you saw.
- Do not run load tests or anything that degrades a service for others.

## Safe harbor

If you make a good-faith effort to follow this policy, we will consider your research authorised, we will not pursue or support legal action against you for it, and we will work with you to understand and fix the issue. Good faith means you avoid privacy violations, data destruction and service disruption, you only touch data and accounts that are yours, and you give us a reasonable chance to fix the problem before you disclose it. If you are unsure whether something is allowed, ask us first through the private report.

This covers the code in this repository and the copy the maintainers run. We cannot speak for someone else's deployment.

## The security model in brief

- **Four kinds of caller.** The owner, by a passkey session on the super app's host. An app's pages, by a token that reaches only that app's kinds of record. An agent, by an OAuth 2.1 grant over MCP. An app's script, limited to its own app and the grants the owner approved. The caller is checked again on every call, whatever the page or sandbox in front of it passes.
- **Sign-in.** Passkeys only, with user verification required. The origin of every assertion is checked against the host it arrived on, and a token is issued only for that origin's app. The first passkey needs the setup secret and works only while no passkey exists; later passkeys need a signed-in session and a fresh passkey confirmation.
- **Tokens.** Sessions, installed-app tokens and preview tokens are opaque, stored only as hashes and revoked at once. They live in `__Host-` cookies that are HttpOnly and Secure. A preview token lasts an hour and covers one app. An agent's access ends the moment the owner revokes it.
- **Origin isolation.** Each app has its own subdomain, and its draft has another, so an app cannot touch another app or the super app, and a draft cannot disturb the installed app's cache or queued writes. On app origins the content security policy limits scripts, styles and network requests to the app's own origin.
- **Approvals.** Creating an app, changing its name, icon or accent, changing what it stores or what the phone may do, any change that adds to a script's grants, and (unless the owner turns it off) publishing a new version wait for the owner's yes on the passkey-protected super app. No agent, app or script can approve anything.
- **Undo.** Every write and delete is recorded in an append-only event log and can be reversed. Deletes are soft; only the owner can purge.
- **Scripts.** Each run is a separate Dynamic Worker with no database, secrets or network of its own. It acts only while its run is in flight, for its own app, within its approved grants.
- **Connector keys and connections.** Encrypted with AES-GCM under the `SECRETS_KEY` secret, bound to owner, name and host. Saving one needs a fresh passkey confirmation. No route or tool returns a key; only `Egress` decrypts it, for an https request to the exact host it was saved for, with no redirects followed.
- **Outbound requests.** The Worker reaches outside only for these: Web Push to the browsers' push services; Workers AI for a script granted a model; a script's own `fetch` through `Egress` to its approved hosts; the token address of a service the owner connected, to trade a sign-in code, a refresh token or a saved key for a token; the metadata document of an agent's client, when that client's id is an https URL and it connects; and, where versions are kept in git, a push to the app's repository in Cloudflare Artifacts.

## Known and accepted

These are accepted for now. A report that shows a way past their limits is in scope.

- An agent you connect can read everything you store, and saved web content can try to steer it. Approvals only the owner can give, soft deletes and undo limit the damage to changes that can be reversed.
- A manipulated agent could publish app code that leaks that one app's records through image URLs or a page redirect.
- Images on app pages may load from any https host, so hotlinked images show the viewer's IP address to the hosts that serve them.
- A service that echoes request headers back shows the connector key to the script that called it. Answers from a host are not filtered.
- A Web Push subscription endpoint can be any `https:` URL the signed-in page names. At most 10 devices per app and 20 notifications per app a day bound what this lets a page make the Worker request.
