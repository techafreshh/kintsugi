/**
 * Demo workspace persistence (issue #109, admin-pool registry write in issue
 * #154): the only SQL touched by seeding. Ensures the `demo` tenant by slug
 * through the caller-supplied admin/migration pool because `kintsugi_app` has
 * no direct `tenants` privileges, then upserts the fixed-id instance,
 * failures, and diagnoses inside one `tenantScope` transaction, persisting
 * patch/replay children only when the fixture carries them and deleting stale
 * child rows for refused failures so reseeding converges. `ON CONFLICT (id)
 * DO UPDATE` keeps reruns idempotent with stable ids and no duplicate rows.
 */
import type {
  DemoFixture,
  DemoFixtureDiagnosis,
  DemoFixtureFailure,
  DemoFixtureInstance,
  DemoFixturePatch,
  DemoFixtureReplay,
  DemoFixtureTenant,
  DemoSeedCounts,
  DemoSeedRepository,
  DemoSeedSummary,
} from "../demo/types.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import {
  tenantScope,
  type QueryablePool,
} from "./tenant.js";

export interface DemoDbPool extends QueryablePool, TenantPool {
  query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

function rowCount(row: Record<string, unknown> | undefined): number {
  if (row === undefined) return 0;
  const numeric = Number(row.count);
  return Number.isFinite(numeric) ? Math.max(0, Math.round(numeric)) : 0;
}

async function ensureTenantId(
  pool: QueryablePool,
  tenant: DemoFixtureTenant,
): Promise<string> {
  const result = await pool.query(
    `INSERT INTO tenants (id, name, slug, created_at, updated_at)
     VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz)
     ON CONFLICT (slug) DO UPDATE
       SET name = EXCLUDED.name, updated_at = EXCLUDED.updated_at
     RETURNING id`,
    [tenant.id, tenant.name, tenant.slug, tenant.createdAt, tenant.updatedAt],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw new Error("demo tenant upsert returned no row");
  }
  return String(row.id);
}

async function upsertInstance(
  client: TenantClient,
  tenantId: string,
  instance: DemoFixtureInstance,
): Promise<void> {
  await client.query(
    `INSERT INTO instances (
       id, tenant_id, name, base_url, status, api_key_encrypted,
       encryption_key_id, webhook_token_hash, webhook_secret_hash,
       deployment_type, scopes, health_status, last_checked_at,
       disconnected_at, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, NULL,
       NULL, NULL, NULL,
       $6, $7::jsonb, $8, $9::timestamptz,
       NULL, $10::timestamptz, $11::timestamptz
     )
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       base_url = EXCLUDED.base_url,
       status = EXCLUDED.status,
       deployment_type = EXCLUDED.deployment_type,
       scopes = EXCLUDED.scopes,
       health_status = EXCLUDED.health_status,
       last_checked_at = EXCLUDED.last_checked_at,
       disconnected_at = EXCLUDED.disconnected_at,
       created_at = EXCLUDED.created_at,
       updated_at = EXCLUDED.updated_at`,
    [
      instance.id,
      tenantId,
      instance.name,
      instance.baseUrl,
      instance.status,
      instance.deploymentType,
      JSON.stringify(instance.scopes),
      instance.healthStatus,
      instance.lastCheckedAt,
      instance.createdAt,
      instance.updatedAt,
    ],
  );
}

async function upsertFailure(
  client: TenantClient,
  tenantId: string,
  failure: DemoFixtureFailure,
): Promise<void> {
  await client.query(
    `INSERT INTO failures (
       id, tenant_id, instance_id, workflow_id, execution_id, status,
       payload, error_message, artifact_key, payload_object_key, timeline,
       timeline_object_key, execution_object_key, workflow_object_key,
       capture_completed_at, patch_refusal_reason,
       snapshot_artifact_key, snapshot_version_id, published_version_id,
       published_at, rolled_back_at, restored_version_id,
       verified_at, verified_execution_id, mttr_ms, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7::jsonb, $8, NULL, NULL, $9::jsonb,
       NULL, NULL, NULL,
       $10::timestamptz, $11::text,
       NULL, NULL, NULL,
       NULL, NULL, NULL,
       $12::timestamptz, $13, $14, $15::timestamptz, $16::timestamptz
     )
     ON CONFLICT (id) DO UPDATE SET
       instance_id = EXCLUDED.instance_id,
       workflow_id = EXCLUDED.workflow_id,
       execution_id = EXCLUDED.execution_id,
       status = EXCLUDED.status,
       payload = EXCLUDED.payload,
       error_message = EXCLUDED.error_message,
       timeline = EXCLUDED.timeline,
       capture_completed_at = EXCLUDED.capture_completed_at,
       patch_refusal_reason = EXCLUDED.patch_refusal_reason,
       verified_at = EXCLUDED.verified_at,
       verified_execution_id = EXCLUDED.verified_execution_id,
       mttr_ms = EXCLUDED.mttr_ms,
       created_at = EXCLUDED.created_at,
       updated_at = EXCLUDED.updated_at`,
    [
      failure.id,
      tenantId,
      failure.instanceId,
      failure.workflowId,
      failure.executionId,
      failure.status,
      JSON.stringify(failure.payload),
      failure.errorMessage,
      JSON.stringify(failure.timeline),
      failure.captureCompletedAt,
      failure.patchRefusalReason ?? null,
      failure.verifiedAt ?? null,
      failure.verifiedExecutionId ?? null,
      failure.mttrMs ?? null,
      failure.createdAt,
      failure.updatedAt,
    ],
  );
}

async function upsertDiagnosis(
  client: TenantClient,
  tenantId: string,
  failureId: string,
  diagnosis: DemoFixtureDiagnosis,
): Promise<void> {
  await client.query(
    `INSERT INTO diagnoses (
       id, tenant_id, failure_id, failure_class, summary, root_cause,
       confidence, rule_hits, evidence, model, mode, affected_nodes,
       recommended_fix, complex, created_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8::jsonb, $9::jsonb, $10, $11, $12::jsonb,
       $13, $14, $15::timestamptz
     )
     ON CONFLICT (id) DO UPDATE SET
       failure_class = EXCLUDED.failure_class,
       summary = EXCLUDED.summary,
       root_cause = EXCLUDED.root_cause,
       confidence = EXCLUDED.confidence,
       rule_hits = EXCLUDED.rule_hits,
       evidence = EXCLUDED.evidence,
       model = EXCLUDED.model,
       mode = EXCLUDED.mode,
       affected_nodes = EXCLUDED.affected_nodes,
       recommended_fix = EXCLUDED.recommended_fix,
       complex = EXCLUDED.complex,
       created_at = EXCLUDED.created_at`,
    [
      diagnosis.id,
      tenantId,
      failureId,
      diagnosis.failureClass,
      diagnosis.summary,
      diagnosis.rootCause,
      diagnosis.confidence,
      JSON.stringify(diagnosis.ruleHits),
      JSON.stringify(diagnosis.evidence),
      diagnosis.model,
      diagnosis.mode,
      JSON.stringify(diagnosis.affectedNodes),
      diagnosis.recommendedFix,
      diagnosis.complex,
      diagnosis.createdAt,
    ],
  );
}

async function upsertPatch(
  client: TenantClient,
  tenantId: string,
  failureId: string,
  diagnosisId: string,
  patch: DemoFixturePatch,
): Promise<void> {
  await client.query(
    `INSERT INTO patches (
       id, tenant_id, failure_id, diagnosis_id, status, risk_level,
       snapshot_artifact_key, snapshot_version_id, published_version_id,
       published_at, rolled_back_at, restored_version_id,
       verified_at, verified_execution_id, mttr_ms, patch,
       created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       NULL, NULL, NULL,
       NULL, NULL, NULL,
       $7::timestamptz, $8, $9, $10::jsonb,
       $11::timestamptz, $12::timestamptz
     )
     ON CONFLICT (id) DO UPDATE SET
       failure_id = EXCLUDED.failure_id,
       diagnosis_id = EXCLUDED.diagnosis_id,
       status = EXCLUDED.status,
       risk_level = EXCLUDED.risk_level,
       verified_at = EXCLUDED.verified_at,
       verified_execution_id = EXCLUDED.verified_execution_id,
       mttr_ms = EXCLUDED.mttr_ms,
       patch = EXCLUDED.patch,
       created_at = EXCLUDED.created_at,
       updated_at = EXCLUDED.updated_at`,
    [
      patch.id,
      tenantId,
      failureId,
      diagnosisId,
      patch.status,
      patch.riskLevel,
      patch.verifiedAt ?? null,
      patch.verifiedExecutionId ?? null,
      patch.mttrMs ?? null,
      JSON.stringify(patch.patch),
      patch.createdAt,
      patch.updatedAt,
    ],
  );
}

async function upsertReplay(
  client: TenantClient,
  tenantId: string,
  failureId: string,
  patchId: string,
  replay: DemoFixtureReplay,
): Promise<void> {
  await client.query(
    `INSERT INTO replays (
       id, tenant_id, failure_id, patch_id, status, runner_type,
       assertions, outcome, mocked_calls, violations, logs_object_key,
       duration_ms, started_at, completed_at, result, created_at
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7::jsonb, $8, $9, $10, NULL,
       $11, $12::timestamptz, $13::timestamptz, $14::jsonb, $15::timestamptz
     )
     ON CONFLICT (id) DO UPDATE SET
       failure_id = EXCLUDED.failure_id,
       patch_id = EXCLUDED.patch_id,
       status = EXCLUDED.status,
       runner_type = EXCLUDED.runner_type,
       assertions = EXCLUDED.assertions,
       outcome = EXCLUDED.outcome,
       mocked_calls = EXCLUDED.mocked_calls,
       violations = EXCLUDED.violations,
       duration_ms = EXCLUDED.duration_ms,
       started_at = EXCLUDED.started_at,
       completed_at = EXCLUDED.completed_at,
       result = EXCLUDED.result,
       created_at = EXCLUDED.created_at`,
    [
      replay.id,
      tenantId,
      failureId,
      patchId,
      replay.status,
      replay.runnerType,
      JSON.stringify(replay.assertions),
      replay.outcome,
      replay.mockedCalls,
      replay.violations,
      replay.durationMs,
      replay.startedAt,
      replay.completedAt,
      JSON.stringify(replay.result),
      replay.createdAt,
    ],
  );
}

async function syncFailureChildren(
  client: TenantClient,
  tenantId: string,
  failure: DemoFixtureFailure,
): Promise<void> {
  if (failure.patch === null) {
    await deleteFailureRows(client, "replays", tenantId, failure.id);
    await deleteFailureRows(client, "patches", tenantId, failure.id);
    return;
  }
  await upsertPatch(
    client,
    tenantId,
    failure.id,
    failure.diagnosis.id,
    failure.patch,
  );
  if (failure.replay === null) {
    await deleteFailureRows(client, "replays", tenantId, failure.id);
    return;
  }
  await upsertReplay(
    client,
    tenantId,
    failure.id,
    failure.patch.id,
    failure.replay,
  );
}

async function deleteFailureRows(
  client: TenantClient,
  table: "patches" | "replays",
  tenantId: string,
  failureId: string,
): Promise<void> {
  await client.query(
    `DELETE FROM ${table} WHERE tenant_id = $1 AND failure_id = $2`,
    [tenantId, failureId],
  );
}

async function countRows(client: TenantClient): Promise<DemoSeedCounts> {
  const query = async (sql: string): Promise<number> => {
    const result = await client.query(sql);
    return rowCount(result.rows[0]);
  };
  return {
    tenants: 1,
    instances: await query("SELECT count(*)::int AS count FROM instances"),
    failures: await query("SELECT count(*)::int AS count FROM failures"),
    diagnoses: await query("SELECT count(*)::int AS count FROM diagnoses"),
    patches: await query("SELECT count(*)::int AS count FROM patches"),
    replays: await query("SELECT count(*)::int AS count FROM replays"),
  };
}

export function createDemoRepository(pool: DemoDbPool): DemoSeedRepository {
  return {
    async seed(fixture: DemoFixture): Promise<DemoSeedSummary> {
      const tenantId = await ensureTenantId(pool, fixture.tenant);
      const counts = await tenantScope(pool, tenantId).run(async (client) => {
        await upsertInstance(client, tenantId, fixture.instance);
        for (const failure of fixture.failures) {
          await upsertFailure(client, tenantId, failure);
          await upsertDiagnosis(client, tenantId, failure.id, failure.diagnosis);
          await syncFailureChildren(client, tenantId, failure);
        }
        return countRows(client);
      });
      return {
        ok: true,
        tenantId,
        tenantSlug: fixture.tenant.slug,
        counts,
      };
    },
  };
}
