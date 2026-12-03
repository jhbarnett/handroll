-- A pasted key traded for a short-lived token (a script grant's hosts[].token_path): the token Handroll bought with
-- the key, kept on the key's row so that saving the key again, removing it or replacing it with a connection takes
-- the token with it. Sealed as the other values are, with field 'token' in the additional authenticated data.
ALTER TABLE connector_keys ADD COLUMN token TEXT;          -- sealed, "<iv>.<ciphertext>" in base64; null when none is kept
ALTER TABLE connector_keys ADD COLUMN token_path TEXT;     -- the path it was bought at; a grant with another path trades again
ALTER TABLE connector_keys ADD COLUMN token_expires INTEGER; -- when it runs out: a JWT's exp, the answer's expires_in, or 15 minutes
