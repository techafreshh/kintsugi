-- Instance onboarding and credentials (issue #89): encrypted API key
-- envelope metadata, hashed webhook token/secret, recorded health probe
-- fields, and soft-disconnect timestamp on the existing RLS-protected table.

ALTER TABLE instances ADD COLUMN IF NOT EXISTS api_key_encrypted text;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS encryption_key_id text;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS webhook_token_hash text;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS webhook_secret_hash text;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS deployment_type text;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS scopes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS health_status text;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;
ALTER TABLE instances ADD COLUMN IF NOT EXISTS disconnected_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS instances_webhook_token_hash_uidx
  ON instances (webhook_token_hash)
  WHERE webhook_token_hash IS NOT NULL;
