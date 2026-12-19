-- Multi-tenant schema and Row Level Security (issue #85). Every
-- tenant-scoped table carries `tenant_id`, has RLS enabled and forced, and is
-- only readable/writable while `app.tenant_id` names that tenant. Application
-- connections run as the least-privilege `kintsugi_app` role; admin/migration
-- connections keep the configured role.

CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email text,
  name text,
  role text NOT NULL DEFAULT 'member',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  token_hash text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  base_url text,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  instance_id uuid REFERENCES instances(id) ON DELETE SET NULL,
  external_id text,
  name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id uuid REFERENCES workflows(id) ON DELETE SET NULL,
  instance_id uuid REFERENCES instances(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'received',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS diagnoses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  failure_id uuid REFERENCES failures(id) ON DELETE CASCADE,
  failure_class text,
  summary text,
  confidence double precision,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS patches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  failure_id uuid REFERENCES failures(id) ON DELETE CASCADE,
  diagnosis_id uuid REFERENCES diagnoses(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'proposed',
  patch jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS replays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  failure_id uuid REFERENCES failures(id) ON DELETE CASCADE,
  patch_id uuid REFERENCES patches(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending',
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  failure_id uuid REFERENCES failures(id) ON DELETE CASCADE,
  patch_id uuid REFERENCES patches(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending',
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor text,
  action text NOT NULL DEFAULT 'unknown',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS usage_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  metric text NOT NULL DEFAULT 'events',
  period_start timestamptz NOT NULL DEFAULT now(),
  count bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_tenant_id_idx ON users (tenant_id);
CREATE INDEX IF NOT EXISTS sessions_tenant_created_idx ON sessions (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS instances_tenant_id_idx ON instances (tenant_id);
CREATE INDEX IF NOT EXISTS workflows_tenant_id_idx ON workflows (tenant_id);
CREATE INDEX IF NOT EXISTS failures_tenant_created_idx ON failures (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS diagnoses_tenant_created_idx ON diagnoses (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS patches_tenant_created_idx ON patches (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS replays_tenant_created_idx ON replays (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS approvals_tenant_created_idx ON approvals (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS audit_events_tenant_created_idx ON audit_events (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS usage_counters_tenant_metric_idx ON usage_counters (tenant_id, metric);

-- Least-privilege application role. It never owns tables and cannot bypass
-- RLS, so policies apply even to the application connection.
DO $$
BEGIN
  CREATE ROLE kintsugi_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;

GRANT USAGE ON SCHEMA public TO kintsugi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenants,
  users,
  sessions,
  instances,
  workflows,
  failures,
  diagnoses,
  patches,
  replays,
  approvals,
  audit_events,
  usage_counters
TO kintsugi_app;

-- Custom GUCs set transaction-locally on a pooled connection read back as ''
-- after COMMIT/ROLLBACK; the CASE guard keeps a context-free raw query at 0
-- rows instead of raising a uuid cast error, while a valid tenant id still
-- filters through `current_setting('app.tenant_id', true)::uuid`.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_tenant_isolation ON users
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY sessions_tenant_isolation ON sessions
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE instances FORCE ROW LEVEL SECURITY;
CREATE POLICY instances_tenant_isolation ON instances
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflows FORCE ROW LEVEL SECURITY;
CREATE POLICY workflows_tenant_isolation ON workflows
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE failures FORCE ROW LEVEL SECURITY;
CREATE POLICY failures_tenant_isolation ON failures
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE diagnoses ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnoses FORCE ROW LEVEL SECURITY;
CREATE POLICY diagnoses_tenant_isolation ON diagnoses
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE patches ENABLE ROW LEVEL SECURITY;
ALTER TABLE patches FORCE ROW LEVEL SECURITY;
CREATE POLICY patches_tenant_isolation ON patches
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE replays ENABLE ROW LEVEL SECURITY;
ALTER TABLE replays FORCE ROW LEVEL SECURITY;
CREATE POLICY replays_tenant_isolation ON replays
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY approvals_tenant_isolation ON approvals
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_events_tenant_isolation ON audit_events
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);

ALTER TABLE usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY usage_counters_tenant_isolation ON usage_counters
  FOR ALL
  USING (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END)
  WITH CHECK (tenant_id = CASE WHEN current_setting('app.tenant_id', true) = '' THEN NULL ELSE current_setting('app.tenant_id', true)::uuid END);
