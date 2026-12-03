-- Accounts: usernames, invites, slugs unique per owner, and the grant's one-time codes. It also ends what belonged to the app hosts under the super app's domain, which stop being served
-- in the same release.

-- `apps` is rebuilt below and other tables point at it: their checks wait for the end of the migration.
PRAGMA defer_foreign_keys = on;

ALTER TABLE users ADD COLUMN username TEXT;                     -- src/host.ts USERNAME; the <user> in every app host. Null on an account from before this migration until its owner picks one, and on a removed account whose name the admin released
ALTER TABLE users ADD COLUMN admin INTEGER NOT NULL DEFAULT 0;  -- 1: may use /s/admin/*
ALTER TABLE users ADD COLUMN suspended INTEGER;                 -- when; null when not
ALTER TABLE users ADD COLUMN invited_by TEXT;                   -- users.id of the admin whose invite was used
ALTER TABLE users ADD COLUMN recovery_hash TEXT;                -- sha-256 hex of the recovery code
ALTER TABLE users ADD COLUMN terms TEXT;                        -- TERMS_VERSION accepted at join
ALTER TABLE users ADD COLUMN removed INTEGER;                   -- when the account was removed; the row stays so the username stays taken
CREATE UNIQUE INDEX users_username ON users (username);

-- The one owner there is becomes the admin, and picks a username the next time they sign in. A fresh database has
-- no user and is untouched.
UPDATE users SET admin = 1 WHERE id = (SELECT id FROM users ORDER BY created LIMIT 1);

-- Sign-ins and notifications of installed apps belong to origins that no longer exist.
DELETE FROM app_tokens WHERE type = 'installed';
DELETE FROM push_subscriptions WHERE app_id IS NOT NULL;

-- A single-use link made by an admin. 'join' creates a user; 'recover' adds a passkey to `owner`.
CREATE TABLE invites (
  id         TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL UNIQUE,        -- sha-256 hex of the code in /join/<code>
  kind       TEXT NOT NULL,               -- join | recover
  owner      TEXT REFERENCES users(id),   -- recover: whose passkey it adds; null for join
  created_by TEXT NOT NULL REFERENCES users(id),
  note       TEXT NOT NULL,               -- who it is for, in the admin's words
  created    INTEGER NOT NULL,
  expires    INTEGER NOT NULL,
  used       INTEGER,
  used_by    TEXT REFERENCES users(id),
  revoked    INTEGER
);

-- Slugs are unique per owner, not across everyone. SQLite cannot drop a column constraint, so the table is rebuilt
-- with the columns of 0001 and no UNIQUE on slug. The order matters: other tables point at `apps` by name, and
-- with their checks deferred, dropping it counts every such row as waiting for its app. Only a row put back into a
-- table named `apps` settles one, so the rows wait in a copy, the new table is made under its own name, and they
-- go back in. (Building `apps_new` and renaming it leaves every one of them unsettled, and the migration fails.)
CREATE TABLE apps_rows AS SELECT * FROM apps;
DROP TABLE apps;
CREATE TABLE apps (
  id            TEXT PRIMARY KEY,
  owner         TEXT NOT NULL REFERENCES users(id),
  slug          TEXT NOT NULL,
  name          TEXT NOT NULL,
  icon          TEXT NOT NULL,            -- SVG source
  accent        TEXT NOT NULL,            -- #rrggbb
  grants        TEXT NOT NULL,            -- JSON AppGrants, see src/contract.ts: what the installed app may do
  live_version  INTEGER,                  -- null until first publish
  draft_version INTEGER,                  -- null when there is no draft
  created       INTEGER NOT NULL,
  deleted       INTEGER
);
INSERT INTO apps (id, owner, slug, name, icon, accent, grants, live_version, draft_version, created, deleted)
  SELECT id, owner, slug, name, icon, accent, grants, live_version, draft_version, created, deleted FROM apps_rows;
DROP TABLE apps_rows;
CREATE UNIQUE INDEX apps_owner_slug ON apps (owner, slug) WHERE deleted IS NULL;

-- One-time codes of the grant: the super host makes one once the owner has confirmed, the app host trades it for
-- its cookie. A row lives 60 seconds.
CREATE TABLE grant_codes (
  code_hash  TEXT PRIMARY KEY,            -- sha-256 hex of the code
  app_id     TEXT NOT NULL REFERENCES apps(id),
  owner      TEXT NOT NULL REFERENCES users(id),
  actor_id   TEXT NOT NULL,               -- who confirmed: the passkey id, or the session's
  actor_name TEXT NOT NULL,
  state_hash TEXT NOT NULL,               -- sha-256 hex of the app host's __Host-grant cookie
  path       TEXT NOT NULL,               -- where on the app host to land
  expires    INTEGER NOT NULL
);

-- The record quota counts one owner's records that are not in the trash.
CREATE INDEX records_owner ON records (owner, deleted);
