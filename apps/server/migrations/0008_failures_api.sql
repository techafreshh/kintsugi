-- Failure API and lifecycle (issue #93): n8n workflow ids are external text
-- strings, so drop the workflows FK, widen failures.workflow_id, and add the
-- tenant-scoped filter/detail indexes used by the failure API.

ALTER TABLE failures DROP CONSTRAINT IF EXISTS failures_workflow_id_fkey;
ALTER TABLE failures
  ALTER COLUMN workflow_id TYPE text USING workflow_id::text;

CREATE INDEX IF NOT EXISTS failures_tenant_status_created_idx
  ON failures (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS failures_tenant_instance_idx
  ON failures (tenant_id, instance_id);
CREATE INDEX IF NOT EXISTS failures_tenant_workflow_idx
  ON failures (tenant_id, workflow_id);
CREATE INDEX IF NOT EXISTS diagnoses_failure_created_idx
  ON diagnoses (failure_id, created_at);
CREATE INDEX IF NOT EXISTS patches_failure_created_idx
  ON patches (failure_id, created_at);
CREATE INDEX IF NOT EXISTS replays_failure_created_idx
  ON replays (failure_id, created_at);
CREATE INDEX IF NOT EXISTS audit_events_failure_created_idx
  ON audit_events ((payload->>'failure_id'), created_at);
