-- Hash-chained append-only audit log (issue #102): per-tenant chain fields.
-- Columns stay nullable so pre-chain rows can be backfilled in the same
-- migration transaction and direct inserts never fail at the schema layer.
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS target text;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS before_hash text;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS after_hash text;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS prev_hash text;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS hash text;
