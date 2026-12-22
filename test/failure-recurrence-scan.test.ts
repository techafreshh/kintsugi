import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool as PgPool } from "pg";
import { resolveDatabaseUrl } from "../apps/server/src/config.js";
import { createCaptureRepository } from "../apps/server/src/db/capture-repository.js";
import {
  loadMigrations,
  runMigrations,
  type MigrationClient,
} from "../apps/server/src/db/migrate.js";
import { createAdminPool, createPool } from "../apps/server/src/db/pool.js";
import { backfillFailureFingerprints } from "../apps/server/src/db/recurrence-backfill.js";
import { createRecurrenceLinker } from "../apps/server/src/db/recurrence-repository.js";
import { RECURRENCE_SCAN_LIMIT } from "../apps/server/src/db/recurrence-store.js";
import { createTenant, tenantScope } from "../apps/server/src/db/tenant.js";
import { computeFailureFingerprint } from "../apps/server/src/failures/fingerprint.js";

/**
 * Bounded recurrence scans (issue #432): static migration/query contract plus
 * live proof that fingerprint-indexed candidate selection, legacy null
 * fallback, later-match reconciliation, the shared 200-row window, capture
 * claim persistence, and migration backfill all hold over large histories.
 */

const migrationSql = readFileSync(
  "apps/server/migrations/0020_recurrence_scan_indexes.sql",
  "utf8",
);
const migrateSource = readFileSync("apps/server/src/db/migrate.ts", "utf8");
const storeSource = readFileSync(
  "apps/server/src/db/recurrence-store.ts",
  "utf8",
);
const captureSource = readFileSync(
  "apps/server/src/db/capture-repository.ts",
  "utf8",
);

describe("recurrence scan migration and query contract", () => {
  it("migration 0020 creates the ordered fingerprint and partial null-workflow indexes", () => {
    expect(migrationSql).toMatch(
      /CREATE INDEX IF NOT EXISTS failures_tenant_fingerprint_created_idx\s+ON failures \(tenant_id, fingerprint, created_at DESC, id DESC\);/i,
    );
    expect(migrationSql).toMatch(
      /CREATE INDEX IF NOT EXISTS failures_tenant_null_fingerprint_workflow_created_idx\s+ON failures \(tenant_id, btrim\(coalesce\(workflow_id, ''\)\), created_at DESC, id DESC\)\s+WHERE fingerprint IS NULL;/i,
    );
  });

  it("migrate.ts wires the post-0020 fingerprint backfill step", () => {
    expect(migrateSource).toContain(
      '"0020_recurrence_scan_indexes.sql": async (client) => {',
    );
    expect(migrateSource).toContain("backfillFailureFingerprints(client)");
    expect(migrateSource).toContain("./recurrence-backfill.js");
  });

  it("candidate and later-match queries are fingerprint-filtered and bounded", () => {
    expect(storeSource).toMatch(
      /export const RECURRENCE_SCAN_LIMIT = 200;/,
    );
    expect(storeSource).toMatch(/f\.fingerprint = \$3/);
    expect(storeSource).toMatch(/f\.fingerprint IS NULL/);
    expect(storeSource).toMatch(
      /f\.prior_failure_id = \$1::uuid OR f\.fingerprint = \$3/,
    );
    expect(storeSource).not.toMatch(
      /COALESCE\(btrim\(f\.workflow_id\), ''\) = \$5/,
    );
  });

  it("capture claim persists the initial canonical fingerprint", () => {
    expect(captureSource).toContain("computeFailureFingerprint");
    expect(captureSource).toMatch(/error_message, fingerprint/);
  });
});

const baseDatabaseUrl = resolveDatabaseUrl(process.env);

async function databaseReachable(url: string): Promise<boolean> {
  const pool = createAdminPool(url, { connectionTimeoutMillis: 1000, max: 1 });
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

const liveDatabaseAvailable = await databaseReachable(baseDatabaseUrl);
const describeLive = liveDatabaseAvailable ? describe : describe.skip;

const MATCHING_PAYLOAD = {
  lastNodeExecuted: "HTTP Request",
  failure_class: "rate_limit",
};

function matchingFingerprint(workflowId: string): string {
  return computeFailureFingerprint({
    workflowId,
    lastNode: "HTTP Request",
    errorClass: "rate_limit",
  });
}

function unrelatedPayload(index: number): Record<string, unknown> {
  return {
    lastNodeExecuted: `Node ${index}`,
    failure_class: `class_${index}`,
  };
}

function unrelatedFingerprint(workflowId: string, index: number): string {
  return computeFailureFingerprint({
    workflowId,
    lastNode: `Node ${index}`,
    errorClass: `class_${index}`,
  });
}

interface SeedFailureOptions {
  id: string;
  tenantId: string;
  workflowId: string;
  status?: string;
  payload?: unknown;
  errorMessage?: string | null;
  timeline?: unknown;
  fingerprint?: string | null;
  createdAt: string;
}

describeLive("failure recurrence bounded scans against live Postgres", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const databaseName = `kintsugi_recurrence_scan_${process.pid}_${suffix}`;
  let baseAdminPool: PgPool | undefined;
  let adminPool: PgPool | undefined;
  let applicationPool: PgPool | undefined;
  let tenantId = "";

  async function seedFailure(options: SeedFailureOptions): Promise<void> {
    await tenantScope(applicationPool!, options.tenantId).run(async (client) => {
      await client.query(
        `INSERT INTO failures (
           id, tenant_id, workflow_id, execution_id, status, payload,
           error_message, timeline, fingerprint, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9,
           $10::timestamptz, $10::timestamptz
         )`,
        [
          options.id,
          options.tenantId,
          options.workflowId,
          `exec-${options.id}`,
          options.status ?? "diagnosing",
          JSON.stringify(options.payload ?? MATCHING_PAYLOAD),
          options.errorMessage ?? null,
          options.timeline === undefined || options.timeline === null
            ? null
            : JSON.stringify(options.timeline),
          options.fingerprint ?? null,
          options.createdAt,
        ],
      );
    });
  }

  async function seedFailures(
    tenant: string,
    options: SeedFailureOptions[],
  ): Promise<void> {
    await tenantScope(applicationPool!, tenant).run(async (client) => {
      for (const item of options) {
        await client.query(
          `INSERT INTO failures (
             id, tenant_id, workflow_id, execution_id, status, payload,
             error_message, timeline, fingerprint, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9,
             $10::timestamptz, $10::timestamptz
           )`,
          [
            item.id,
            item.tenantId,
            item.workflowId,
            `exec-${item.id}`,
            item.status ?? "diagnosing",
            JSON.stringify(item.payload ?? MATCHING_PAYLOAD),
            item.errorMessage ?? null,
            item.timeline === undefined || item.timeline === null
              ? null
              : JSON.stringify(item.timeline),
            item.fingerprint ?? null,
            item.createdAt,
          ],
        );
      }
    });
  }

  async function readRecurrence(
    id: string,
  ): Promise<{ fingerprint: string | null; priorFailureId: string | null; proposal: Record<string, unknown> | null }> {
    const result = await tenantScope(applicationPool!, tenantId).run((client) =>
      client.query(
        `SELECT fingerprint, prior_failure_id, rollback_proposal
           FROM failures WHERE id = $1`,
        [id],
      ),
    );
    const row = result.rows[0];
    const raw = row?.rollback_proposal;
    const proposal =
      raw === null || raw === undefined
        ? null
        : typeof raw === "string"
          ? (JSON.parse(raw) as Record<string, unknown>)
          : (raw as Record<string, unknown>);
    return {
      fingerprint:
        row?.fingerprint === null || row?.fingerprint === undefined
          ? null
          : String(row.fingerprint),
      priorFailureId:
        row?.prior_failure_id === null || row?.prior_failure_id === undefined
          ? null
          : String(row.prior_failure_id),
      proposal,
    };
  }

  beforeAll(async () => {
    baseAdminPool = createAdminPool(baseDatabaseUrl, { max: 1 });
    await baseAdminPool.query(`CREATE DATABASE ${databaseName}`);

    const testUrl = new URL(baseDatabaseUrl);
    testUrl.pathname = `/${databaseName}`;
    const testUrlText = testUrl.toString();
    const admin = createAdminPool(testUrlText, { max: 2 });
    admin.on("error", () => undefined);
    adminPool = admin;
    const client = await admin.connect();
    try {
      const migrations = await loadMigrations();
      await runMigrations(client as unknown as MigrationClient, migrations);
    } finally {
      client.release();
    }

    applicationPool = createPool(testUrlText);
    applicationPool.on("error", () => undefined);
    const created = await createTenant(admin, {
      name: "Recurrence Scan Tenant",
      slug: `recurrence-scan-${suffix}`,
    });
    tenantId = created.id;
  }, 60_000);

  afterAll(async () => {
    if (applicationPool !== undefined) {
      await applicationPool.end().catch(() => undefined);
    }
    if (adminPool !== undefined) await adminPool.end().catch(() => undefined);
    if (baseAdminPool !== undefined) {
      await baseAdminPool
        .query(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`)
        .catch(() => undefined);
      await baseAdminPool.end().catch(() => undefined);
    }
  }, 30_000);

  it("links the matching prior across hundreds of differently fingerprinted same-workflow failures", async () => {
    const workflowId = `wf-scan-unrelated-${suffix}`;
    const base = Date.UTC(2026, 4, 1, 10, 0, 0);
    const priorId = randomUUID();
    const currentId = randomUUID();
    await seedFailure({
      id: priorId,
      tenantId,
      workflowId,
      fingerprint: matchingFingerprint(workflowId),
      payload: MATCHING_PAYLOAD,
      createdAt: new Date(base).toISOString(),
    });
    const loud: SeedFailureOptions[] = [];
    for (let index = 0; index < 300; index += 1) {
      loud.push({
        id: randomUUID(),
        tenantId,
        workflowId,
        fingerprint: unrelatedFingerprint(workflowId, index),
        payload: unrelatedPayload(index),
        createdAt: new Date(base + (index + 1) * 1_000).toISOString(),
      });
    }
    await seedFailures(tenantId, loud);
    await seedFailure({
      id: currentId,
      tenantId,
      workflowId,
      payload: MATCHING_PAYLOAD,
      createdAt: new Date(base + 400_000).toISOString(),
    });

    await createRecurrenceLinker(applicationPool!)({
      tenantId,
      failureId: currentId,
    });

    const current = await readRecurrence(currentId);
    expect(current.priorFailureId).toBe(priorId);
    expect(current.fingerprint).toBe(matchingFingerprint(workflowId));
    expect(current.proposal).toMatchObject({
      prior_failure_id: priorId,
      original_failure_id: priorId,
      linked_failure_ids: [priorId],
    });
  });

  it("caps same-fingerprint candidates to the shared newest window", async () => {
    const workflowId = `wf-scan-cap-${suffix}`;
    const fingerprint = matchingFingerprint(workflowId);
    const base = Date.UTC(2026, 4, 1, 11, 0, 0);
    const ids: string[] = [];
    const priors: SeedFailureOptions[] = [];
    for (let index = 0; index < RECURRENCE_SCAN_LIMIT + 50; index += 1) {
      const id = randomUUID();
      ids.push(id);
      priors.push({
        id,
        tenantId,
        workflowId,
        payload: MATCHING_PAYLOAD,
        fingerprint,
        createdAt: new Date(base + index * 1_000).toISOString(),
      });
    }
    await seedFailures(tenantId, priors);
    const currentId = randomUUID();
    await seedFailure({
      id: currentId,
      tenantId,
      workflowId,
      payload: MATCHING_PAYLOAD,
      fingerprint: null,
      createdAt: new Date(
        base + (RECURRENCE_SCAN_LIMIT + 50) * 1_000,
      ).toISOString(),
    });

    await createRecurrenceLinker(applicationPool!)({
      tenantId,
      failureId: currentId,
    });

    const current = await readRecurrence(currentId);
    const newest = ids[ids.length - 1] as string;
    const oldestKept = ids[ids.length - RECURRENCE_SCAN_LIMIT] as string;
    expect(current.priorFailureId).toBe(newest);
    expect(current.proposal).toMatchObject({
      prior_failure_id: newest,
      original_failure_id: oldestKept,
    });
    const linkedIds = current.proposal?.linked_failure_ids as string[];
    expect(linkedIds).toHaveLength(RECURRENCE_SCAN_LIMIT);
    expect(linkedIds[0]).toBe(newest);
    expect(linkedIds[linkedIds.length - 1]).toBe(oldestKept);
    expect(linkedIds).not.toContain(ids[0]);
  });

  it("reconciles a later matching failure even when more than the cap of unrelated later failures exist", async () => {
    const workflowId = `wf-scan-later-${suffix}`;
    const fingerprint = matchingFingerprint(workflowId);
    const base = Date.UTC(2026, 4, 1, 12, 0, 0);
    const originId = randomUUID();
    await seedFailure({
      id: originId,
      tenantId,
      workflowId,
      payload: MATCHING_PAYLOAD,
      fingerprint: null,
      createdAt: new Date(base).toISOString(),
    });
    const unrelated: SeedFailureOptions[] = [];
    for (let index = 0; index < RECURRENCE_SCAN_LIMIT + 50; index += 1) {
      unrelated.push({
        id: randomUUID(),
        tenantId,
        workflowId,
        fingerprint: unrelatedFingerprint(workflowId, index),
        payload: unrelatedPayload(index),
        createdAt: new Date(base + (index + 1) * 1_000).toISOString(),
      });
    }
    await seedFailures(tenantId, unrelated);
    const laterMatchingId = randomUUID();
    await seedFailure({
      id: laterMatchingId,
      tenantId,
      workflowId,
      payload: MATCHING_PAYLOAD,
      fingerprint: null,
      createdAt: new Date(
        base + (RECURRENCE_SCAN_LIMIT + 51) * 1_000,
      ).toISOString(),
    });

    await createRecurrenceLinker(applicationPool!)({
      tenantId,
      failureId: originId,
    });

    const origin = await readRecurrence(originId);
    expect(origin.fingerprint).toBe(fingerprint);
    const later = await readRecurrence(laterMatchingId);
    expect(later.fingerprint).toBe(fingerprint);
    expect(later.priorFailureId).toBe(originId);
  });

  it("links a legacy null-fingerprint same-workflow prior through the bounded fallback", async () => {
    const workflowId = `wf-scan-legacy-${suffix}`;
    const base = Date.UTC(2026, 4, 1, 13, 0, 0);
    const legacyPriorId = randomUUID();
    await seedFailures(tenantId, [
      {
        id: randomUUID(),
        tenantId,
        workflowId,
        payload: unrelatedPayload(1),
        fingerprint: null,
        createdAt: new Date(base).toISOString(),
      },
      {
        id: randomUUID(),
        tenantId,
        workflowId,
        payload: unrelatedPayload(2),
        fingerprint: null,
        createdAt: new Date(base + 1_000).toISOString(),
      },
      {
        id: legacyPriorId,
        tenantId,
        workflowId,
        payload: MATCHING_PAYLOAD,
        fingerprint: null,
        createdAt: new Date(base + 2_000).toISOString(),
      },
    ]);
    const currentId = randomUUID();
    await seedFailure({
      id: currentId,
      tenantId,
      workflowId,
      payload: MATCHING_PAYLOAD,
      fingerprint: null,
      createdAt: new Date(base + 3_000).toISOString(),
    });

    await createRecurrenceLinker(applicationPool!)({
      tenantId,
      failureId: currentId,
    });

    const current = await readRecurrence(currentId);
    expect(current.priorFailureId).toBe(legacyPriorId);
    expect(current.fingerprint).toBe(matchingFingerprint(workflowId));
  });

  it("bounds the legacy null-fingerprint fallback to the newest window", async () => {
    const workflowId = `wf-scan-legacy-bound-${suffix}`;
    const base = Date.UTC(2026, 4, 1, 14, 0, 0);
    const oldMatchingId = randomUUID();
    await seedFailure({
      id: oldMatchingId,
      tenantId,
      workflowId,
      payload: MATCHING_PAYLOAD,
      fingerprint: null,
      createdAt: new Date(base).toISOString(),
    });
    const newer: SeedFailureOptions[] = [];
    for (let index = 0; index < RECURRENCE_SCAN_LIMIT + 20; index += 1) {
      newer.push({
        id: randomUUID(),
        tenantId,
        workflowId,
        payload: unrelatedPayload(index),
        fingerprint: null,
        createdAt: new Date(base + (index + 1) * 1_000).toISOString(),
      });
    }
    await seedFailures(tenantId, newer);
    const currentId = randomUUID();
    await seedFailure({
      id: currentId,
      tenantId,
      workflowId,
      payload: MATCHING_PAYLOAD,
      fingerprint: null,
      createdAt: new Date(base + (RECURRENCE_SCAN_LIMIT + 21) * 1_000).toISOString(),
    });

    await createRecurrenceLinker(applicationPool!)({
      tenantId,
      failureId: currentId,
    });

    const current = await readRecurrence(currentId);
    expect(current.priorFailureId).toBeNull();
    expect(current.proposal).toBeNull();
    expect(current.fingerprint).toBe(matchingFingerprint(workflowId));
  });

  it("backfills null fingerprints with canonical hashes in batches", async () => {
    const created = await createTenant(adminPool!, {
      name: "Recurrence Backfill Tenant",
      slug: `recurrence-backfill-${suffix}`,
    });
    const backfillTenant = created.id;
    const workflowId = `wf-scan-backfill-${suffix}`;
    const base = new Date(Date.UTC(2026, 4, 1, 15, 0, 0)).toISOString();
    const firstId = randomUUID();
    const secondId = randomUUID();
    const keptId = randomUUID();
    await seedFailures(backfillTenant, [
      {
        id: firstId,
        tenantId: backfillTenant,
        workflowId,
        payload: MATCHING_PAYLOAD,
        fingerprint: null,
        createdAt: base,
      },
      {
        id: secondId,
        tenantId: backfillTenant,
        workflowId,
        payload: { lastNodeExecuted: "Slack", failure_class: null },
        errorMessage: "boom",
        fingerprint: null,
        createdAt: base,
      },
      {
        id: keptId,
        tenantId: backfillTenant,
        workflowId,
        payload: MATCHING_PAYLOAD,
        fingerprint: "keep-existing",
        createdAt: base,
      },
    ]);

    const firstClient = await adminPool!.connect();
    let updated = 0;
    try {
      await firstClient.query("BEGIN");
      updated = await backfillFailureFingerprints(firstClient);
      await firstClient.query("COMMIT");
    } finally {
      firstClient.release();
    }
    expect(updated).toBeGreaterThanOrEqual(2);

    const rows = await tenantScope(applicationPool!, backfillTenant).run(
      (client) =>
        client.query(
          `SELECT id, fingerprint FROM failures
            WHERE id = ANY($1::uuid[])`,
          [[firstId, secondId, keptId]],
        ),
    );
    const byId = new Map(
      rows.rows.map((row) => [String(row.id), String(row.fingerprint)]),
    );
    expect(byId.get(firstId)).toBe(matchingFingerprint(workflowId));
    expect(byId.get(secondId)).toBe(
      computeFailureFingerprint({
        workflowId,
        lastNode: "Slack",
        errorClass: "boom",
      }),
    );
    expect(byId.get(keptId)).toBe("keep-existing");

    const secondClient = await adminPool!.connect();
    let again = -1;
    try {
      await secondClient.query("BEGIN");
      again = await backfillFailureFingerprints(secondClient);
      await secondClient.query("COMMIT");
    } finally {
      secondClient.release();
    }
    expect(again).toBe(0);
  });

  it("persists the initial fingerprint when capturing a new failure claim", async () => {
    const workflowId = `wf-scan-claim-${suffix}`;
    const instanceId = randomUUID();
    await tenantScope(applicationPool!, tenantId).run((client) =>
      client.query(
        `INSERT INTO instances (id, tenant_id, name)
         VALUES ($1, $2, 'Scan Claim Instance')`,
        [instanceId, tenantId],
      ),
    );
    const failureId = randomUUID();
    const claimed = await createCaptureRepository(applicationPool!).claim({
      failureId,
      tenantId,
      instanceId,
      executionId: `exec-claim-${suffix}`,
      artifactKey: `tenant/${tenantId}/${failureId}-payload`,
      payload: MATCHING_PAYLOAD,
      workflowId,
      errorMessage: "429 Too Many Requests",
    });
    expect(claimed).toEqual({ created: true, failureId });

    const stored = await readRecurrence(failureId);
    expect(stored.fingerprint).toBe(matchingFingerprint(workflowId));
    expect(stored.priorFailureId).toBeNull();
  });
});
