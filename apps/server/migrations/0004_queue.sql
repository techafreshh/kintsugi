-- Durable v2 queue infrastructure (issue #87): idempotency ledger, dead-letter
-- records, and idempotent side-effect ledger for skeleton jobs. Queue tables
-- are unscoped infrastructure owned by the configured admin role; pg-boss
-- manages its own `pgboss` schema during worker startup.

CREATE TABLE IF NOT EXISTS queue_idempotency (
  idempotency_key text PRIMARY KEY,
  queue_name text NOT NULL,
  job_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS queue_idempotency_queue_idx
  ON queue_idempotency (queue_name, created_at);

CREATE TABLE IF NOT EXISTS dead_letter_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL UNIQUE,
  job_name text NOT NULL,
  idempotency_key text,
  failure_count integer NOT NULL,
  retry_count integer NOT NULL,
  error text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  failed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dead_letter_jobs_job_name_idx
  ON dead_letter_jobs (job_name, failed_at);

CREATE TABLE IF NOT EXISTS queue_side_effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  job_id uuid,
  queue_name text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS queue_side_effects_queue_idx
  ON queue_side_effects (queue_name, created_at);
