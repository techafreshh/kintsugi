/**
 * Durable verify-prod job parsing and processor (issue #101): accepts
 * camelCase/snake_case job data and delegates polling to the verify service.
 */
import type {
  VerifyProdJob,
  VerifyProdOutcome,
  VerifyProdService,
} from "./types.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function firstDefined(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(record, key) && record[key] !== undefined) {
      return record[key];
    }
  }
  return undefined;
}

export function parseVerifyProdJobData(data: unknown): VerifyProdJob {
  if (!isRecord(data)) {
    throw new Error("verify-prod job data must be an object");
  }
  const tenantId = nonEmpty(
    firstDefined(data, ["tenantId", "tenant_id"]),
  );
  if (tenantId === null) throw new Error("verify-prod job missing tenantId");
  const patchId = nonEmpty(
    firstDefined(data, ["patchId", "patch_id", "id"]),
  );
  const failureId = nonEmpty(
    firstDefined(data, ["failureId", "failure_id"]),
  );
  if (patchId === null && failureId === null) {
    throw new Error("verify-prod job missing patchId or failureId");
  }
  return {
    tenantId,
    patchId,
    failureId,
    publishedVersionId: nonEmpty(
      firstDefined(data, ["publishedVersionId", "published_version_id"]),
    ),
    publishedAt: nonEmpty(
      firstDefined(data, ["publishedAt", "published_at"]),
    ),
  };
}

export function createVerifyProdJobProcessor(
  service: VerifyProdService,
): (data: unknown) => Promise<VerifyProdOutcome> {
  return async (data: unknown): Promise<VerifyProdOutcome> => {
    const job = parseVerifyProdJobData(data);
    return service.poll({
      tenantId: job.tenantId,
      patchId: job.patchId,
      failureId: job.failureId,
    });
  };
}
