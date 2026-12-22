-- Failure recurrence linkage (issue #413): persist the deterministic
-- fingerprint, the most recent prior same-fingerprint failure, and the
-- advisory rollback proposal for recurring failures. All columns are nullable
-- so pre-existing rows remain valid; the composite self-FK keeps links inside
-- one tenant and clears only the link column when a prior failure is deleted.

ALTER TABLE failures ADD COLUMN IF NOT EXISTS fingerprint text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS prior_failure_id uuid;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS rollback_proposal jsonb;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS rollback_proposed_at timestamptz;

CREATE INDEX IF NOT EXISTS failures_tenant_fingerprint_idx
  ON failures (tenant_id, fingerprint);
CREATE INDEX IF NOT EXISTS failures_tenant_prior_idx
  ON failures (tenant_id, prior_failure_id);

ALTER TABLE failures DROP CONSTRAINT IF EXISTS failures_prior_failure_id_fkey;
ALTER TABLE failures
  ADD CONSTRAINT failures_prior_failure_id_fkey
  FOREIGN KEY (tenant_id, prior_failure_id)
  REFERENCES failures (tenant_id, id)
  ON DELETE SET NULL (prior_failure_id);
