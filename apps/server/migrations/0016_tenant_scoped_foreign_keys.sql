-- Tenant-scoped composite foreign keys (issue #156). Single-column foreign
-- keys check referential integrity outside RLS, so a tenant A row could link
-- to a tenant B parent id even though RLS hides that parent. Give every
-- tenant-scoped table a `(tenant_id, id)` unique key and replace every
-- intra-tenant foreign key with a composite `(tenant_id, child_col)` ->
-- `(tenant_id, id)` constraint. Column-scoped `ON DELETE SET NULL` clears only
-- the nullable reference column, never `tenant_id` (requires PostgreSQL 15+).

-- Replace the legacy single-column intra-tenant foreign keys.
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_user_id_fkey;
ALTER TABLE workflows DROP CONSTRAINT IF EXISTS workflows_instance_id_fkey;
ALTER TABLE failures DROP CONSTRAINT IF EXISTS failures_instance_id_fkey;
ALTER TABLE diagnoses DROP CONSTRAINT IF EXISTS diagnoses_failure_id_fkey;
ALTER TABLE patches DROP CONSTRAINT IF EXISTS patches_failure_id_fkey;
ALTER TABLE patches DROP CONSTRAINT IF EXISTS patches_diagnosis_id_fkey;
ALTER TABLE replays DROP CONSTRAINT IF EXISTS replays_failure_id_fkey;
ALTER TABLE replays DROP CONSTRAINT IF EXISTS replays_patch_id_fkey;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_failure_id_fkey;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_patch_id_fkey;
ALTER TABLE llm_traces DROP CONSTRAINT IF EXISTS llm_traces_failure_id_fkey;
ALTER TABLE llm_traces DROP CONSTRAINT IF EXISTS llm_traces_diagnosis_id_fkey;

-- Composite uniqueness on every tenant-scoped table, including tables that
-- no current child references, so future joins can add the same safe FK.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_tenant_id_id_key;
ALTER TABLE users ADD CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_tenant_id_id_key;
ALTER TABLE sessions ADD CONSTRAINT sessions_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE instances DROP CONSTRAINT IF EXISTS instances_tenant_id_id_key;
ALTER TABLE instances ADD CONSTRAINT instances_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE workflows DROP CONSTRAINT IF EXISTS workflows_tenant_id_id_key;
ALTER TABLE workflows ADD CONSTRAINT workflows_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE failures DROP CONSTRAINT IF EXISTS failures_tenant_id_id_key;
ALTER TABLE failures ADD CONSTRAINT failures_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE diagnoses DROP CONSTRAINT IF EXISTS diagnoses_tenant_id_id_key;
ALTER TABLE diagnoses ADD CONSTRAINT diagnoses_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE patches DROP CONSTRAINT IF EXISTS patches_tenant_id_id_key;
ALTER TABLE patches ADD CONSTRAINT patches_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE replays DROP CONSTRAINT IF EXISTS replays_tenant_id_id_key;
ALTER TABLE replays ADD CONSTRAINT replays_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_tenant_id_id_key;
ALTER TABLE approvals ADD CONSTRAINT approvals_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_tenant_id_id_key;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE usage_counters DROP CONSTRAINT IF EXISTS usage_counters_tenant_id_id_key;
ALTER TABLE usage_counters ADD CONSTRAINT usage_counters_tenant_id_id_key UNIQUE (tenant_id, id);
ALTER TABLE llm_traces DROP CONSTRAINT IF EXISTS llm_traces_tenant_id_id_key;
ALTER TABLE llm_traces ADD CONSTRAINT llm_traces_tenant_id_id_key UNIQUE (tenant_id, id);

-- Detach pre-existing references whose parent does not exist in the child's
-- tenant so the new composite constraints can be validated.
UPDATE sessions AS child
SET user_id = NULL
WHERE child.user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM users AS parent
    WHERE parent.id = child.user_id AND parent.tenant_id = child.tenant_id
  );

UPDATE workflows AS child
SET instance_id = NULL
WHERE child.instance_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM instances AS parent
    WHERE parent.id = child.instance_id AND parent.tenant_id = child.tenant_id
  );

UPDATE failures AS child
SET instance_id = NULL
WHERE child.instance_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM instances AS parent
    WHERE parent.id = child.instance_id AND parent.tenant_id = child.tenant_id
  );

UPDATE diagnoses AS child
SET failure_id = NULL
WHERE child.failure_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM failures AS parent
    WHERE parent.id = child.failure_id AND parent.tenant_id = child.tenant_id
  );

UPDATE patches AS child
SET failure_id = NULL
WHERE child.failure_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM failures AS parent
    WHERE parent.id = child.failure_id AND parent.tenant_id = child.tenant_id
  );

UPDATE patches AS child
SET diagnosis_id = NULL
WHERE child.diagnosis_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM diagnoses AS parent
    WHERE parent.id = child.diagnosis_id AND parent.tenant_id = child.tenant_id
  );

UPDATE replays AS child
SET failure_id = NULL
WHERE child.failure_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM failures AS parent
    WHERE parent.id = child.failure_id AND parent.tenant_id = child.tenant_id
  );

UPDATE replays AS child
SET patch_id = NULL
WHERE child.patch_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM patches AS parent
    WHERE parent.id = child.patch_id AND parent.tenant_id = child.tenant_id
  );

UPDATE approvals AS child
SET failure_id = NULL
WHERE child.failure_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM failures AS parent
    WHERE parent.id = child.failure_id AND parent.tenant_id = child.tenant_id
  );

UPDATE approvals AS child
SET patch_id = NULL
WHERE child.patch_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM patches AS parent
    WHERE parent.id = child.patch_id AND parent.tenant_id = child.tenant_id
  );

UPDATE llm_traces AS child
SET failure_id = NULL
WHERE child.failure_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM failures AS parent
    WHERE parent.id = child.failure_id AND parent.tenant_id = child.tenant_id
  );

UPDATE llm_traces AS child
SET diagnosis_id = NULL
WHERE child.diagnosis_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM diagnoses AS parent
    WHERE parent.id = child.diagnosis_id AND parent.tenant_id = child.tenant_id
  );

-- Recreate the intra-tenant foreign keys with tenant_id in both key lists.
ALTER TABLE sessions
  ADD CONSTRAINT sessions_user_id_fkey
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
  ON DELETE CASCADE;

ALTER TABLE workflows
  ADD CONSTRAINT workflows_instance_id_fkey
  FOREIGN KEY (tenant_id, instance_id) REFERENCES instances (tenant_id, id)
  ON DELETE SET NULL (instance_id);

ALTER TABLE failures
  ADD CONSTRAINT failures_instance_id_fkey
  FOREIGN KEY (tenant_id, instance_id) REFERENCES instances (tenant_id, id)
  ON DELETE SET NULL (instance_id);

ALTER TABLE diagnoses
  ADD CONSTRAINT diagnoses_failure_id_fkey
  FOREIGN KEY (tenant_id, failure_id) REFERENCES failures (tenant_id, id)
  ON DELETE CASCADE;

ALTER TABLE patches
  ADD CONSTRAINT patches_failure_id_fkey
  FOREIGN KEY (tenant_id, failure_id) REFERENCES failures (tenant_id, id)
  ON DELETE CASCADE;

ALTER TABLE patches
  ADD CONSTRAINT patches_diagnosis_id_fkey
  FOREIGN KEY (tenant_id, diagnosis_id) REFERENCES diagnoses (tenant_id, id)
  ON DELETE SET NULL (diagnosis_id);

ALTER TABLE replays
  ADD CONSTRAINT replays_failure_id_fkey
  FOREIGN KEY (tenant_id, failure_id) REFERENCES failures (tenant_id, id)
  ON DELETE CASCADE;

ALTER TABLE replays
  ADD CONSTRAINT replays_patch_id_fkey
  FOREIGN KEY (tenant_id, patch_id) REFERENCES patches (tenant_id, id)
  ON DELETE SET NULL (patch_id);

ALTER TABLE approvals
  ADD CONSTRAINT approvals_failure_id_fkey
  FOREIGN KEY (tenant_id, failure_id) REFERENCES failures (tenant_id, id)
  ON DELETE CASCADE;

ALTER TABLE approvals
  ADD CONSTRAINT approvals_patch_id_fkey
  FOREIGN KEY (tenant_id, patch_id) REFERENCES patches (tenant_id, id)
  ON DELETE SET NULL (patch_id);

ALTER TABLE llm_traces
  ADD CONSTRAINT llm_traces_failure_id_fkey
  FOREIGN KEY (tenant_id, failure_id) REFERENCES failures (tenant_id, id)
  ON DELETE CASCADE;

ALTER TABLE llm_traces
  ADD CONSTRAINT llm_traces_diagnosis_id_fkey
  FOREIGN KEY (tenant_id, diagnosis_id) REFERENCES diagnoses (tenant_id, id)
  ON DELETE SET NULL (diagnosis_id);
