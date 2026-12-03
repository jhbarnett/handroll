-- The schema. Times are unix milliseconds. JSON columns hold JSON text.
-- Every row carries an owner so nothing assumes a single user.

CREATE TABLE users (
  id      TEXT PRIMARY KEY,
  created INTEGER NOT NULL
);

CREATE TABLE passkeys (
  id         TEXT PRIMARY KEY,            -- credential id, base64url
  owner      TEXT NOT NULL REFERENCES users(id),
  public_key BLOB NOT NULL,
  counter    INTEGER NOT NULL DEFAULT 0,
  transports TEXT,                        -- JSON array
  name       TEXT NOT NULL,
  created    INTEGER NOT NULL,
  last_used  INTEGER
);

-- One-time WebAuthn challenges (enroll, sign-in, app grant, approval).
CREATE TABLE challenges (
  id        TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose   TEXT NOT NULL,
  expires   INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,            -- sha-256 hex of the cookie value
  owner      TEXT NOT NULL REFERENCES users(id),
  created    INTEGER NOT NULL,
  expires    INTEGER NOT NULL,
  passkey_id TEXT                         -- the passkey it signed in with, so removing that passkey ends the session too
);

CREATE TABLE settings (
  owner TEXT PRIMARY KEY REFERENCES users(id),
  gates TEXT NOT NULL                     -- JSON Gates, see src/contract.ts
);

-- A connected agent. The OAuth grant itself lives in KV; this row is what the
-- super app lists and what events point at. Its id is stored in the grant's props.
CREATE TABLE agents (
  id        TEXT PRIMARY KEY,
  owner     TEXT NOT NULL REFERENCES users(id),
  name      TEXT NOT NULL,
  client_id TEXT NOT NULL,
  grant_id  TEXT NOT NULL,
  created   INTEGER NOT NULL,
  revoked   INTEGER,
  -- The web app the agent works in, when that app opens with a first message already typed: 'claude' for an agent
  -- connected from claude.ai, 'chatgpt' for one connected from chatgpt.com, null for any other. Set when the agent
  -- connects, from the host the consent page sends the browser back to, never from the name the agent gives itself.
  opens     TEXT,
  -- Where the agent's client sent the owner's browser after consent. A client that names itself with a metadata
  -- document (its client_id is an https URL) shares that client_id with every installation of it, so connecting again
  -- retires only the earlier agent that used the same redirect URI.
  redirect_uri TEXT
);

CREATE TABLE apps (
  id            TEXT PRIMARY KEY,
  owner         TEXT NOT NULL REFERENCES users(id),
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  icon          TEXT NOT NULL,            -- SVG source
  accent        TEXT NOT NULL,            -- #rrggbb
  grants        TEXT NOT NULL,            -- JSON AppGrants, see src/contract.ts: what the installed app may do
  live_version  INTEGER,                  -- null until first publish
  draft_version INTEGER,                  -- null when there is no draft
  created       INTEGER NOT NULL,
  deleted       INTEGER
);

CREATE TABLE app_versions (
  app_id     TEXT NOT NULL REFERENCES apps(id),
  version    INTEGER NOT NULL,
  note       TEXT,
  created    INTEGER NOT NULL,
  created_by TEXT NOT NULL,               -- actor name
  published  INTEGER,                     -- first time it went live
  -- The sha-1 of the commit on the app repo's main whose tree is exactly this version's files. Null: not mirrored
  -- (written while Artifacts was off, or the commit failed). COMMIT is an SQL keyword: always write it "commit".
  "commit"   TEXT,
  PRIMARY KEY (app_id, version)
);

CREATE TABLE app_files (
  app_id       TEXT NOT NULL,
  version      INTEGER NOT NULL,
  path         TEXT NOT NULL,             -- no leading slash, e.g. "index.html"
  content_type TEXT NOT NULL,
  blob         TEXT NOT NULL,             -- sha-256 hex of the bytes, which live in R2 under blobs/<blob>
  size         INTEGER NOT NULL DEFAULT 0,
  git          TEXT,                      -- the git blob id (sha-1) of the bytes, once they are in the app's repo; null until then
  PRIMARY KEY (app_id, version, path),
  FOREIGN KEY (app_id, version) REFERENCES app_versions(app_id, version)
);

CREATE TABLE kinds (
  app_id        TEXT NOT NULL REFERENCES apps(id),
  name          TEXT NOT NULL,            -- ^[a-z][a-z0-9_]{0,30}$
  owner         TEXT NOT NULL,
  schema        TEXT NOT NULL,            -- JSON Schema, type object
  search_fields TEXT NOT NULL,            -- JSON array of top-level field names
  created       INTEGER NOT NULL,
  updated       INTEGER NOT NULL,
  PRIMARY KEY (app_id, name)
);

CREATE TABLE records (
  id      TEXT PRIMARY KEY,               -- uuid; a client may supply it on create
  owner   TEXT NOT NULL,
  app_id  TEXT NOT NULL REFERENCES apps(id),
  kind    TEXT NOT NULL,
  data    TEXT NOT NULL,                  -- JSON object
  version INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  deleted INTEGER
);
CREATE INDEX records_list ON records (app_id, kind, deleted, updated DESC);

-- Maintained by src/core/records.ts in the same batch as the record write.
-- A soft-deleted record has no row here.
CREATE VIRTUAL TABLE records_fts USING fts5 (
  record_id UNINDEXED,
  app_id UNINDEXED,
  kind UNINDEXED,
  text
);

CREATE TABLE idempotency (
  owner    TEXT NOT NULL,
  app_id   TEXT NOT NULL,
  key      TEXT NOT NULL,
  status   INTEGER NOT NULL,
  response TEXT NOT NULL,                 -- JSON body returned the first time
  created  INTEGER NOT NULL,
  PRIMARY KEY (owner, app_id, key)
);

-- Append-only. Gives undo and the activity feed.
CREATE TABLE events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner      TEXT NOT NULL,
  app_id     TEXT,
  actor_type TEXT NOT NULL,               -- session | app | agent | preview | script
  actor_id   TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action     TEXT NOT NULL,               -- EventAction, see src/contract.ts
  record_id  TEXT,
  kind       TEXT,
  before     TEXT,                        -- JSON or null
  after      TEXT,                        -- JSON or null
  undoes     INTEGER REFERENCES events(id),
  undone_by  INTEGER REFERENCES events(id),
  created    INTEGER NOT NULL,
  run_id     TEXT                         -- script_runs.id, for what a script run wrote
);
CREATE INDEX events_feed ON events (owner, id DESC);
CREATE INDEX events_app ON events (app_id, id DESC);
CREATE INDEX events_run ON events (run_id) WHERE run_id IS NOT NULL;

CREATE TABLE approvals (
  id         TEXT PRIMARY KEY,
  owner      TEXT NOT NULL,
  agent_id   TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  type       TEXT NOT NULL,               -- ApprovalType, see src/contract.ts
  app_id     TEXT,                        -- null for create_app until approved
  payload    TEXT NOT NULL,               -- JSON: the exact change to apply
  reason     TEXT NOT NULL,               -- the agent's words
  status     TEXT NOT NULL DEFAULT 'pending', -- pending | approved | denied
  result     TEXT,                        -- JSON: what applying it produced
  created    INTEGER NOT NULL,
  decided    INTEGER
);
CREATE INDEX approvals_pending ON approvals (owner, status);

CREATE TABLE app_tokens (
  token_hash TEXT PRIMARY KEY,
  owner      TEXT NOT NULL,
  app_id     TEXT NOT NULL REFERENCES apps(id),
  type       TEXT NOT NULL,               -- installed | preview
  actor_id   TEXT NOT NULL,               -- passkey id (installed) or agent id (preview)
  actor_name TEXT NOT NULL,
  created    INTEGER NOT NULL,
  expires    INTEGER,
  revoked    INTEGER
);

CREATE TABLE feedback (
  id         TEXT PRIMARY KEY,
  owner      TEXT NOT NULL,
  agent_id   TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  app_id     TEXT,
  type       TEXT NOT NULL,               -- blocker | pitfall | dead_end | idea
  message    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'new', -- new | triaged
  created    INTEGER NOT NULL
);

-- Web Push. Times are unix milliseconds.

-- One row per browser subscription. `app_id` NULL is the super app (approvals reach the owner);
-- an app's id is that app's own notifications. Only what the push service needs is kept.
CREATE TABLE push_subscriptions (
  id       TEXT PRIMARY KEY,
  owner    TEXT NOT NULL REFERENCES users(id),
  app_id   TEXT REFERENCES apps(id),
  endpoint TEXT NOT NULL UNIQUE,          -- https URL on the browser's push service; a capability, never returned
  p256dh   TEXT NOT NULL,                 -- the browser's public key, base64url
  auth     TEXT NOT NULL,                 -- its auth secret, base64url
  created  INTEGER NOT NULL,
  last_ok  INTEGER,                       -- the last time the push service took a message
  failed   INTEGER,                       -- when the last send failed; NULL after a success
  failure  TEXT                           -- what went wrong then
);
CREATE INDEX push_owner ON push_subscriptions (owner, app_id);

-- The managed-service waitlist, filled from the landing page. Times are unix milliseconds.
-- Only the address and when it arrived: no IP, no user agent.
CREATE TABLE waitlist (
  email   TEXT PRIMARY KEY,               -- trimmed and lower-cased
  created INTEGER NOT NULL
);

-- What the owner asked for from the super app's ask boxes, saved before the words go to an agent.
-- An agent reads them with list_user_requests. Times are unix milliseconds.
CREATE TABLE requests (
  id      TEXT PRIMARY KEY,
  owner   TEXT NOT NULL,
  app_id  TEXT REFERENCES apps(id),        -- the app a change is for; NULL for a new app
  text    TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX requests_owner ON requests (owner, created DESC);

-- Scripts. An app has at most one script: script.js in its files, plus this row. Times are unix milliseconds.

CREATE TABLE scripts (
  app_id           TEXT PRIMARY KEY REFERENCES apps(id),
  owner            TEXT NOT NULL,
  grants           TEXT NOT NULL,              -- JSON ScriptGrants, see src/contract.ts
  cursor           INTEGER NOT NULL DEFAULT 0, -- the last events.id handed to onRecord: the events table is the outbox
  delivering_until INTEGER,                    -- lease on the cursor, so a kick and a tick never run one batch together
  next_run         INTEGER,                    -- when the schedule is next due; null without a schedule
  failures         INTEGER NOT NULL DEFAULT 0, -- failed runs in a row
  paused           INTEGER                     -- when triggers were paused, else null
);
CREATE INDEX scripts_due ON scripts (next_run) WHERE next_run IS NOT NULL AND paused IS NULL;

CREATE TABLE script_runs (
  id      TEXT PRIMARY KEY,                    -- uuid; events.run_id points here
  app_id  TEXT NOT NULL REFERENCES apps(id),
  owner   TEXT NOT NULL,
  version INTEGER NOT NULL,                    -- the app version whose script.js ran
  trigger TEXT NOT NULL,                       -- scheduled | records | manual
  dry_run INTEGER NOT NULL DEFAULT 0,
  ok      INTEGER NOT NULL,
  error   TEXT,
  logs    TEXT NOT NULL,                       -- JSON array of lines
  usage   TEXT NOT NULL,                       -- JSON ScriptUsage
  started INTEGER NOT NULL,
  ms      INTEGER NOT NULL
);
CREATE INDEX script_runs_app ON script_runs (app_id, started DESC);

-- Daily counters per app. `day` is the UTC date, YYYY-MM-DD.
CREATE TABLE usage (
  app_id  TEXT NOT NULL,
  day     TEXT NOT NULL,
  counter TEXT NOT NULL,                       -- record_runs | ai
  n       INTEGER NOT NULL,
  PRIMARY KEY (app_id, day, counter)
);

-- Script runs that are writing for real, right now. Core accepts a script's write or notification only under a run
-- listed here for its app, so a script cannot file its writes under a run id of its choosing. A row lives for one
-- run; `until` (unix milliseconds) ends it even if the run's worker died.

CREATE TABLE runs_in_flight (
  run_id TEXT PRIMARY KEY,                     -- the id the run's script_runs row will have
  app_id TEXT NOT NULL,
  until  INTEGER NOT NULL
);

-- Connector keys, OAuth connections and the log of what scripts sent out. Times are unix milliseconds.

-- A key the owner saved for one host. The value is AES-GCM under the platform secret SECRETS_KEY, with
-- "<owner>\n<name>\n<host>" as additional authenticated data, so a row moved to another owner, name or host does not decrypt.
CREATE TABLE connector_keys (
  owner      TEXT NOT NULL,
  name       TEXT NOT NULL,                    -- what the owner called it; a grant's hosts[].secret names it
  host       TEXT NOT NULL,                    -- the one host it is ever sent to
  header     TEXT NOT NULL,                    -- lowercase header name, 'authorization' by default
  scheme     TEXT,                             -- 'Bearer' by default; null sends the value alone
  iv         TEXT NOT NULL,                    -- base64, 96 random bits, fresh for every save
  ciphertext TEXT NOT NULL,                    -- base64, with the GCM tag
  created    INTEGER NOT NULL,
  last_used  INTEGER,
  -- A connection is a row with `oauth` set: a second kind of connector key, whose access token Handroll keeps fresh.
  -- Its `iv` and `ciphertext` hold the access token; `header` is 'authorization' and `scheme` 'Bearer'. Every sealed
  -- value is AES-GCM under SECRETS_KEY with "<owner>\n<name>\n<host>\n<field>" as additional authenticated data
  -- (field: access_token, refresh_token, client_secret), so none decrypts as another, nor as a key's value.
  oauth            TEXT,                       -- JSON, in the clear: authorization_url, token_url, client_id, scopes, client_auth. Null for a key
  client_secret    TEXT,                       -- sealed, "<iv>.<ciphertext>" in base64; null for a public client
  refresh_token    TEXT,                       -- sealed likewise; null when the service gave none
  expires          INTEGER,                    -- when the access token runs out; null when the service did not say
  refreshed        INTEGER,                    -- when the access token was last obtained
  refreshing_until INTEGER,                    -- the lease of the one request that is refreshing it
  broken           INTEGER,                    -- when the service refused a refresh: the owner must reconnect
  PRIMARY KEY (owner, name)
);

-- One row for every request a script made, allowed or not. No query string, no headers, no body.
CREATE TABLE egress_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  owner   TEXT NOT NULL,
  app_id  TEXT NOT NULL,
  method  TEXT NOT NULL,
  host    TEXT NOT NULL,
  path    TEXT NOT NULL,                       -- the URL's path, at most 500 characters
  allowed INTEGER NOT NULL,                    -- 0 when Egress refused it
  status  INTEGER,                             -- the host's answer; 403 when refused; null when the host could not be reached
  created INTEGER NOT NULL
);
CREATE INDEX egress_log_app ON egress_log (app_id, created DESC);

-- A connection being set up: between the owner's passkey touch and the service sending them back. Single use.
CREATE TABLE oauth_flows (
  state         TEXT PRIMARY KEY,                -- sha-256 hex of the `state` sent to the service
  owner         TEXT NOT NULL,
  session       TEXT NOT NULL,                   -- sessions.token_hash of the browser session that started it
  name          TEXT NOT NULL,
  host          TEXT NOT NULL,
  oauth         TEXT NOT NULL,                   -- as connector_keys.oauth
  client_secret TEXT,                            -- as connector_keys.client_secret
  verifier      TEXT NOT NULL,                   -- the PKCE code verifier
  expires       INTEGER NOT NULL
);

-- App versions as git commits in Cloudflare Artifacts, one repo per app. The manifest (app_files) and R2 stay what
-- is served, published and rolled back. A repo is a mirror: everything about it is null or absent for an app while
-- the var ARTIFACTS is "off", and nothing is backfilled when it is turned on.
-- One row once an app has a repo. No row: no repo yet (it is made on the first version write with Artifacts on).
CREATE TABLE app_repos (
  app_id   TEXT PRIMARY KEY,
  owner    TEXT NOT NULL,
  name     TEXT NOT NULL,                      -- the repo's name in the env's namespace: 'app-<app id>'
  created  INTEGER NOT NULL,
  error    TEXT,                               -- why the last commit or repo call failed, at most 500 characters; null after a success
  failed   INTEGER,                            -- when it failed; null after a success
  -- A commit that failed is tried again by the cron tick with a backoff. Tries at a commit since the last one that
  -- succeeded: a try adds one before it starts; a success sets it to 0.
  attempts INTEGER NOT NULL DEFAULT 0,
  -- When the tick tries next: booked before each try as if it will fail (five minutes, doubled with every attempt, at
  -- most a day), and cleared by a success. Null: nothing to try.
  retry_at INTEGER
);
-- The repair step: repos with a retry booked, the earliest first.
CREATE INDEX app_repos_retry ON app_repos (retry_at) WHERE retry_at IS NOT NULL;
