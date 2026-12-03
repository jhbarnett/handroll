import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { cloudflare } from '@cloudflare/vite-plugin';

// One Vite server runs the Worker and the super app. CLOUDFLARE_ENV picks the wrangler env (scripts set it).
// Root is web/, so the build lands in web/dist/client (super app) and web/dist/handroll (Worker + its wrangler.json).
// PORT is the one local knob: it moves the server and the dev env's hosts together (wrangler.jsonc has 8787).
const PORT = Number(process.env.PORT ?? 8787);
const LOCAL_SUPER = `handroll.localhost:${PORT}`;
const LOCAL_APPS = `apps.localhost:${PORT}`;
const dev = process.env.CLOUDFLARE_ENV === 'dev';
const ARTIFACTS = process.env.ARTIFACTS;
// The commit a Workers Builds build is made from. /healthz reports it, so anything outside can tell which commit is live.
// Read from the clone: WORKERS_CI_COMMIT_SHA holds the branch name, not a commit, when a deploy hook started the build.
const COMMIT = process.env.WORKERS_CI ? execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim() : '';
// The vars most deployments never change. A wrangler.jsonc may leave any of them out and the build gives it this value,
// so the Worker always sees a string. The Deploy to Cloudflare form asks for every var in wrangler.jsonc and takes no
// empty answer: a config that names only BASE_HOST makes a form that asks only for the domain.
const DEFAULT_VARS = { SUPER_HOST: '', RP_ID: '', VAPID_SUBJECT: '', ENV_SUFFIX: '', APPROVAL_VIEW: 'simple', AI_GATEWAY: 'handroll-scripts', ARTIFACTS: 'off', TWA_PACKAGE: '', TWA_SHA256_FINGERPRINTS: '', TWA_PREFER_PLAY: '' };
// The domain nobody owns that a new copy's wrangler.jsonc starts with. While BASE_HOST says it, the deploy has no routes.
const NO_DOMAIN = 'example.com';

export default defineConfig({
  root: 'web',
  plugins: [
    preact(),
    // State shared with `pnpm migrate:local`, which runs wrangler from the repo root.
    // remoteBindings off: local runs never reach Cloudflare. The only remote binding is AI, which then throws
    // "Binding AI needs to be run remotely" when called; a script's AI call can only be tried on a deployed Worker.
    // Artifacts (the REPOS binding) is the local simulator: the dev env sets `remote: false`, which plugin 1.x needs said.
    // ARTIFACTS=off in the environment runs the local server with versions in git switched off, as a deployed Handroll has them.
    // A config with no routes of its own is routed on its domain and every subdomain of it, both read from BASE_HOST:
    // the domain is written in one place. Wrangler finds the zone from the host, so a subdomain works as BASE_HOST too.
    cloudflare({
      configPath: '../wrangler.jsonc',
      persistState: { path: '../.wrangler/state' },
      remoteBindings: false,
      config: ({ vars = {}, routes, route }) => {
        const host = vars.BASE_HOST;
        const routed = dev || routes?.length || route || typeof host !== 'string' || host === NO_DOMAIN;
        return {
          vars: { ...DEFAULT_VARS, ...vars, COMMIT, ...(dev && { SUPER_HOST: LOCAL_SUPER, BASE_HOST: LOCAL_APPS, ...(ARTIFACTS && { ARTIFACTS }) }) },
          ...(!routed && { routes: [`${host}/*`, `*.${host}/*`] }),
        };
      },
    }),
  ],
  server: { port: PORT, strictPort: true, allowedHosts: ['.localhost'] },
});
