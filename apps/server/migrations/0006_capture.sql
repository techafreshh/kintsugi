-- Error-hook capture idempotency (issue #90): each failure row records the
-- triggering n8n execution id and the tenant-prefixed raw artifact key; the
-- partial unique index enforces one capture per (instance_id, execution_id).

ALTER TABLE failures ADD COLUMN IF NOT EXISTS execution_id text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS artifact_key text;

CREATE UNIQUE INDEX IF NOT EXISTS failures_instance_execution_uidx
  ON failures (instance_id, execution_id)
  WHERE instance_id IS NOT NULL AND execution_id IS NOT NULL;
