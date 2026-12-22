-- Bounded recurrence candidate scans (issue #432): serve fingerprint match
-- lookups newest-first and the bounded legacy null-fingerprint workflow
-- fallback without scanning unrelated same-workflow history.

CREATE INDEX IF NOT EXISTS failures_tenant_fingerprint_created_idx
  ON failures (tenant_id, fingerprint, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS failures_tenant_null_fingerprint_workflow_created_idx
  ON failures (tenant_id, btrim(coalesce(workflow_id, '')), created_at DESC, id DESC)
  WHERE fingerprint IS NULL;
