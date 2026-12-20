-- Approval, publish, rollback, and post-publish verification (issue #101):
-- persist workflow snapshots, published/restored versions, rollback and
-- verification timestamps, and MTTR on patches, failures, and approvals.
-- Every column is nullable so pre-existing rows stay valid.

ALTER TABLE patches ADD COLUMN IF NOT EXISTS snapshot_artifact_key text;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS snapshot_version_id text;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS published_version_id text;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS rolled_back_at timestamptz;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS restored_version_id text;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS verified_execution_id text;
ALTER TABLE patches ADD COLUMN IF NOT EXISTS mttr_ms bigint;

ALTER TABLE failures ADD COLUMN IF NOT EXISTS snapshot_artifact_key text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS snapshot_version_id text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS published_version_id text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS rolled_back_at timestamptz;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS restored_version_id text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS verified_execution_id text;
ALTER TABLE failures ADD COLUMN IF NOT EXISTS mttr_ms bigint;

ALTER TABLE approvals ADD COLUMN IF NOT EXISTS snapshot_artifact_key text;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS snapshot_version_id text;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS published_version_id text;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS published_at timestamptz;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS rolled_back_at timestamptz;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS mttr_ms bigint;

CREATE INDEX IF NOT EXISTS patches_status_idx ON patches (status);
CREATE INDEX IF NOT EXISTS patches_failure_idx ON patches (failure_id, created_at);
CREATE INDEX IF NOT EXISTS failures_status_idx ON failures (status);
CREATE INDEX IF NOT EXISTS approvals_patch_idx ON approvals (patch_id);
