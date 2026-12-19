-- Auth primitives (issue #86): scrypt password hashes, a two-role check
-- (`owner` / `member`), case-insensitive email lookup per tenant, and hashed
-- opaque session tokens with a partial uniqueness guarantee.

ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_role_check'
      AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'member'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS users_tenant_email_idx ON users (tenant_id, lower(email));

CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_uidx
  ON sessions (token_hash)
  WHERE token_hash IS NOT NULL;
