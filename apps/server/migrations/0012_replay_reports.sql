-- Replay reports (issue #97): persist per-replay strategy, assertion results,
-- outcome, mocked-call/violation counts, logs artifact key, duration, and
-- timestamps on the existing tenant-scoped replays table. Defaults keep
-- pre-existing rows valid.

ALTER TABLE replays ADD COLUMN IF NOT EXISTS runner_type text NOT NULL DEFAULT 'runner';
ALTER TABLE replays ADD COLUMN IF NOT EXISTS assertions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE replays ADD COLUMN IF NOT EXISTS outcome text;
ALTER TABLE replays ADD COLUMN IF NOT EXISTS mocked_calls integer NOT NULL DEFAULT 0;
ALTER TABLE replays ADD COLUMN IF NOT EXISTS violations integer NOT NULL DEFAULT 0;
ALTER TABLE replays ADD COLUMN IF NOT EXISTS logs_object_key text;
ALTER TABLE replays ADD COLUMN IF NOT EXISTS duration_ms integer NOT NULL DEFAULT 0;
ALTER TABLE replays ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE replays ADD COLUMN IF NOT EXISTS completed_at timestamptz;

CREATE INDEX IF NOT EXISTS replays_patch_created_idx
  ON replays (patch_id, created_at);
