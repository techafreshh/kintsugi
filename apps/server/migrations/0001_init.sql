-- Baseline v2 schema (issue #84): repair event ledger for Postgres.
CREATE TABLE IF NOT EXISTS repair_events (
  id text PRIMARY KEY,
  status text NOT NULL DEFAULT 'received',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS repair_events_status_idx ON repair_events (status);
