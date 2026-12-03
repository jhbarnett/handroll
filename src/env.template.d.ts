// The deployed config (the top level of wrangler.jsonc) has no Artifacts binding; the "dev" env has one, for the
// local simulator. `wrangler types` therefore makes `REPOS` optional. Nothing reaches for it unless `artifactsOn`
// (src/core/git.ts) says it is there, so the types say it is, and the code and its tests read as they were written.
//
// The same for the vars: the top level names BASE_HOST alone, and the build gives every other var its default
// (DEFAULT_VARS in vite.config.ts), so the Worker always sees each one as a string.
//
// And for three secrets: the top level requires SETUP_SECRET alone, and the deploy gives a Worker the others
// (scripts/deploy.mjs).
interface Env {
  REPOS: Artifacts;
  SUPER_HOST: string;
  ENV_SUFFIX: string;
  RP_ID: string;
  APPROVAL_VIEW: string;
  VAPID_SUBJECT: string;
  COMMIT: string;
  AI_GATEWAY: string;
  ARTIFACTS: string;
  TWA_PACKAGE: string;
  TWA_SHA256_FINGERPRINTS: string;
  TWA_PREFER_PLAY: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  SECRETS_KEY: string;
}
declare namespace Cloudflare {
  interface Env {
    REPOS: Artifacts;
    SUPER_HOST: string;
    ENV_SUFFIX: string;
    RP_ID: string;
    APPROVAL_VIEW: string;
    VAPID_SUBJECT: string;
    COMMIT: string;
    AI_GATEWAY: string;
    ARTIFACTS: string;
    TWA_PACKAGE: string;
    TWA_SHA256_FINGERPRINTS: string;
    TWA_PREFER_PLAY: string;
    VAPID_PUBLIC_KEY: string;
    VAPID_PRIVATE_KEY: string;
    SECRETS_KEY: string;
  }
}
