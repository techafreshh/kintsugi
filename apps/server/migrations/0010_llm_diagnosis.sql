-- LLM diagnosis stage (issue #95): persist model verdict fields on diagnoses
-- and tenant-scoped LLM trace rows (prompt, raw response, usage, parsed
-- verdict, and error) with forced RLS like every other tenant table.

ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS mode text;
ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS affected_nodes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS recommended_fix text;
ALTER TABLE diagnoses ADD COLUMN IF NOT EXISTS complex boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS llm_traces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  failure_id uuid REFERENCES failures(id) ON DELETE CASCADE,
  diagnosis_id uuid REFERENCES diagnoses(id) ON DELETE SET NULL,
  stage text NOT NULL DEFAULT 'diagnose',
  model text,
  mode text,
  duration_ms integer NOT NULL DEFAULT 0,
  tokens_in integer NOT NULL DEFAULT 0,
  tokens_out integer NOT NULL DEFAULT 0,
  cost double precision NOT NULL DEFAULT 0,
  prompt text,
  response text,
  parsed_verdict jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS llm_traces_tenant_failure_created_idx
  ON llm_traces (tenant_id, failure_id, created_at);
CREATE INDEX IF NOT EXISTS llm_traces_failure_created_idx
  ON llm_traces (failure_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON llm_traces TO kintsugi_app;

ALTER TABLE llm_traces ENABLE ROW LEVEL SECURITY;
ALTER TABLE llm_traces FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS llm_traces_tenant_isolation ON llm_traces;
CREATE POLICY llm_traces_tenant_isolation ON llm_traces
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);
