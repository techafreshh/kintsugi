/**
 * LLM trace persistence (issue #95): tenant-scoped insert/list of prompt,
 * raw response, usage, parsed verdict, and error rows under `tenantScope`
 * (forced RLS). Shared `listLlmTracesForFailure` lets the failure detail
 * loader read traces inside its existing tenant transaction.
 */
import {
  capTraceText,
  type LlmTraceInput,
  type LlmTraceRecord,
  type LlmTraceRepository,
} from "../llm/trace.js";
import type { TenantClient, TenantPool } from "./tenant-context.js";
import { tenantScope } from "./tenant.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TRACE_COLUMNS = `id, tenant_id, failure_id, diagnosis_id, stage, model,
  mode, duration_ms, tokens_in, tokens_out, cost, prompt, response,
  parsed_verdict, error, created_at`;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toNumber(value: unknown, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toNonNegativeInt(value: unknown): number {
  return Math.max(0, Math.round(toNumber(value, 0)));
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value === undefined ? null : value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function mapTrace(row: Record<string, unknown>): LlmTraceRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    failureId: nullableString(row.failure_id),
    diagnosisId: nullableString(row.diagnosis_id),
    stage: String(row.stage ?? "diagnose"),
    model: nullableString(row.model),
    mode: nullableString(row.mode),
    durationMs: toNonNegativeInt(row.duration_ms),
    tokensIn: toNonNegativeInt(row.tokens_in),
    tokensOut: toNonNegativeInt(row.tokens_out),
    cost: Math.max(0, toNumber(row.cost, 0)),
    prompt: nullableString(row.prompt),
    response: nullableString(row.response),
    parsedVerdict: parseJson(row.parsed_verdict),
    error: nullableString(row.error),
    createdAt: toIso(row.created_at),
  };
}

export async function listLlmTracesForFailure(
  client: TenantClient,
  failureId: string,
): Promise<LlmTraceRecord[]> {
  if (!UUID_PATTERN.test(failureId)) return [];
  const result = await client.query(
    `SELECT ${TRACE_COLUMNS}
     FROM llm_traces
     WHERE failure_id = $1
     ORDER BY created_at ASC, id ASC`,
    [failureId],
  );
  return result.rows.map(mapTrace);
}

function serializeVerdict(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

export function createLlmTraceRepository(pool: TenantPool): LlmTraceRepository {
  return {
    async insert(input: LlmTraceInput): Promise<LlmTraceRecord | null> {
      if (!UUID_PATTERN.test(input.tenantId)) return null;
      if (!UUID_PATTERN.test(input.failureId)) return null;
      return tenantScope(pool, input.tenantId).run(async (client) => {
        const result = await client.query(
          `INSERT INTO llm_traces (
             tenant_id, failure_id, diagnosis_id, stage, model, mode,
             duration_ms, tokens_in, tokens_out, cost, prompt, response,
             parsed_verdict, error
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14
           )
           RETURNING ${TRACE_COLUMNS}`,
          [
            input.tenantId,
            input.failureId,
            input.diagnosisId ?? null,
            input.stage ?? "diagnose",
            input.model,
            input.mode,
            toNonNegativeInt(input.durationMs),
            toNonNegativeInt(input.tokensIn),
            toNonNegativeInt(input.tokensOut),
            Math.max(0, toNumber(input.cost, 0)),
            capTraceText(input.prompt),
            capTraceText(input.response),
            serializeVerdict(input.parsedVerdict),
            capTraceText(input.error, 4000),
          ],
        );
        const row = result.rows[0];
        return row === undefined ? null : mapTrace(row);
      });
    },

    async listByFailure(
      tenantId: string,
      failureId: string,
    ): Promise<LlmTraceRecord[]> {
      if (!UUID_PATTERN.test(tenantId) || !UUID_PATTERN.test(failureId)) return [];
      return tenantScope(pool, tenantId).run((client) =>
        listLlmTracesForFailure(client, failureId),
      );
    },
  };
}
