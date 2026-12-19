-- Capture pipeline enrichment (issue #92): derived artifact keys, the
-- inspectable node timeline, and the durable completion marker that makes
-- capture status transitions and artifact writes idempotent.

ALTER TABLE failures ADD COLUMN IF NOT EXISTS payload_object_key text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS timeline jsonb;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS timeline_object_key text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS execution_object_key text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS workflow_object_key text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS capture_completed_at timestamptz;
