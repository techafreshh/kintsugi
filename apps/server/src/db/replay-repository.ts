/**
 * Replay report persistence (issue #97): tenant-scoped patch/approval context
 * read, queued replay insert, guarded completed-result update, report reads,
 * and enqueue-compensation delete. All SQL runs under `tenantScope` (RLS).
 */
import type {
  ReplayInsertInput,
  ReplayPatchContext,
  ReplayRecord,
  ReplayRepository,
  ReplayResultUpdateInput,
} from "../replay/types.js";
import { mapReplayRow, REPLAY_COLUMNS } from "./replay-mappers.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PATCH_CONTEXT_SQL = `SELECT p.id, p.tenant_id, p.failure_id, p.status AS patch_status,
       p.patch, f.status AS failure_status, f.payload AS failure_payload,
       f.timeline AS failure_timeline,
       f.instance_id, f.workflow_id,
       f.payload_object_key, f.execution_object_key, f.workflow_object_key,
       EXISTS (
         SELECT 1
         FROM approvals a
         WHERE (a.patch_id = p.id
                OR (a.patch_id IS NULL AND p.failure_id IS NOT NULL
                    AND a.failure_id = p.failure_id))
           AND lower(trim(a.status)) IN ('approved', 'published', 'promoted')
       ) AS approved
  FROM patches p
  LEFT JOIN failures f ON f.id = p.failure_id
  WHERE p.id = $1
  LIMIT 1`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function canonicalStatus(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function approvedStatus(value: unknown): boolean {
  const status = canonicalStatus(value);
  return status === "promoted" || status === "published" || status === "approved";
}

function parseJson(value: unknown, fallback: unknown = {}): unknown {
  if (typeof value !== "string") {
    return value === undefined || value === null ? fallback : value;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fallback;
  }
}

function serialize(value: unknown): string {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return "null";
  }
}

export function createReplayRepository(pool: TenantPool): ReplayRepository {
  return {
    async findPatchContext(
      tenantId: string,
      patchId: string,
    ): Promise<ReplayPatchContext | null> {
      if (!UUID_PATTERN.test(patchId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(PATCH_CONTEXT_SQL, [patchId]);
        const row = result.rows[0];
        if (row === undefined) return null;
        const patchStatus = String(row.patch_status ?? "");
        const failureStatus = nullableString(row.failure_status);
        const approved =
          row.approved === true ||
          approvedStatus(patchStatus) ||
          approvedStatus(failureStatus);
        return {
          id: String(row.id),
          tenantId: String(row.tenant_id),
          failureId: nullableString(row.failure_id),
          instanceId: nullableString(row.instance_id),
          workflowId: nullableString(row.workflow_id),
          status: patchStatus,
          approved,
          failureStatus,
          patch: parseJson(row.patch, {}),
          failurePayload: parseJson(row.failure_payload, {}),
          failureTimeline: parseJson(row.failure_timeline, null),
          payloadObjectKey: nullableString(row.payload_object_key),
          executionObjectKey: nullableString(row.execution_object_key),
          workflowObjectKey: nullableString(row.workflow_object_key),
        };
      });
    },

    async insertQueuedReplay(input: ReplayInsertInput): Promise<ReplayRecord> {
      if (!UUID_PATTERN.test(input.tenantId)) {
        throw new Error("invalid tenant id for replay insert");
      }
      if (!UUID_PATTERN.test(input.patchId)) {
        throw new Error("invalid patch id for replay insert");
      }
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const result = await client.query(
          `INSERT INTO replays (
             tenant_id, failure_id, patch_id, status, runner_type, assertions,
             outcome, mocked_calls, violations, logs_object_key, duration_ms,
             started_at, result
           ) VALUES (
             $1, $2, $3, 'queued', $4, $5::jsonb,
             NULL, 0, 0, NULL, 0,
             $6::timestamptz, $7::jsonb
           )
           RETURNING ${REPLAY_COLUMNS}`,
          [
            input.tenantId,
            input.failureId,
            input.patchId,
            input.runnerType,
            serialize(input.assertions),
            input.startedAt,
            serialize(
              input.result ?? {
                status: "queued",
                runner_type: input.runnerType,
                assertions: input.assertions,
                outcome: null,
                started_at: input.startedAt,
              },
            ),
          ],
        );
        const row = result.rows[0];
        if (row === undefined) {
          throw new Error("replay insert returned no row");
        }
        return mapReplayRow(row);
      });
    },

    async recordResult(
      input: ReplayResultUpdateInput,
    ): Promise<ReplayRecord | null> {
      if (!UUID_PATTERN.test(input.replayId)) return null;
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const result = await client.query(
          `UPDATE replays
           SET status = $2,
               outcome = $2,
               assertions = $3::jsonb,
               mocked_calls = $4,
               violations = $5,
               logs_object_key = $6,
               duration_ms = $7,
               started_at = $8::timestamptz,
               completed_at = $9::timestamptz,
               result = $10::jsonb
           WHERE id = $1 AND outcome IS NULL
           RETURNING ${REPLAY_COLUMNS}`,
          [
            input.replayId,
            input.outcome,
            serialize(input.assertions),
            input.mockedCalls,
            input.violations,
            input.logsObjectKey,
            input.durationMs,
            input.startedAt,
            input.completedAt,
            serialize(input.result),
          ],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapReplayRow(row);
      });
    },

    async findReplay(
      tenantId: string,
      replayId: string,
    ): Promise<ReplayRecord | null> {
      if (!UUID_PATTERN.test(replayId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${REPLAY_COLUMNS}
           FROM replays
           WHERE id = $1
           LIMIT 1`,
          [replayId],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapReplayRow(row);
      });
    },

    async findLatestReplayForPatch(
      tenantId: string,
      patchId: string,
    ): Promise<ReplayRecord | null> {
      if (!UUID_PATTERN.test(patchId)) return null;
      return tenantScope(pool, tenantId).run(async (client) => {
        const result = await client.query(
          `SELECT ${REPLAY_COLUMNS}
           FROM replays
           WHERE patch_id = $1
           ORDER BY created_at DESC, id DESC
           LIMIT 1`,
          [patchId],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapReplayRow(row);
      });
    },

    async listReplaysForPatch(
      tenantId: string,
      patchId: string,
    ): Promise<ReplayRecord[]> {
      if (!UUID_PATTERN.test(patchId)) return [];
      return tenantScope(pool, tenantId).run((client) =>
        listReplaysForPatch(client, patchId),
      );
    },

    async deleteReplay(tenantId: string, replayId: string): Promise<void> {
      if (!UUID_PATTERN.test(replayId)) return;
      await tenantScope(pool, tenantId).run(async (client) => {
        await client.query(`DELETE FROM replays WHERE id = $1`, [replayId]);
      });
    },
  };
}

async function listReplaysForPatch(
  client: TenantClient,
  patchId: string,
): Promise<ReplayRecord[]> {
  const result = await client.query(
    `SELECT ${REPLAY_COLUMNS}
     FROM replays
     WHERE patch_id = $1
     ORDER BY created_at ASC, id ASC`,
    [patchId],
  );
  return result.rows.map(mapReplayRow);
}
