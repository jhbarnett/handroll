-- Copy links, feedback from people, and what the devices list reads.

-- "Give a friend a copy": a single-use link to one published version of an app. Files and kinds are copied, never records.
CREATE TABLE copies (
  id          TEXT PRIMARY KEY,
  code_hash   TEXT NOT NULL UNIQUE,       -- sha-256 hex of the code in /copy/<code>
  owner       TEXT NOT NULL REFERENCES users(id),
  app_id      TEXT NOT NULL REFERENCES apps(id),
  version     INTEGER NOT NULL,           -- the live version when the link was made
  created     INTEGER NOT NULL,
  expires     INTEGER NOT NULL,
  used        INTEGER,
  used_by_app TEXT REFERENCES apps(id),   -- the receiver's new app
  revoked     INTEGER                     -- when the giver cancelled it
);
CREATE INDEX copies_app ON copies (app_id);

-- What a person typed in the super app's feedback box, for the admin. Agent feedback stays in `feedback`.
CREATE TABLE tester_feedback (
  id      TEXT PRIMARY KEY,
  owner   TEXT NOT NULL REFERENCES users(id),
  app_id  TEXT REFERENCES apps(id),
  text    TEXT NOT NULL,
  device  TEXT NOT NULL,                  -- Android | iPad | iPhone | computer
  created INTEGER NOT NULL,
  status  TEXT NOT NULL DEFAULT 'new'     -- new | triaged
);

ALTER TABLE app_tokens ADD COLUMN last_used INTEGER;            -- written at most once a day per token
CREATE INDEX app_tokens_app ON app_tokens (app_id, type);
