/**
 * Durable verify-prod job parsing and processor (issue #101): accepts
 * camelCase/snake_case job data and delegates polling to the verify service.
 */
import {
  DEFAULT_WINDOW_MS,
  parseTimestampMs,
} from "./select.js";
import type {
  VerifyProdContext,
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

function parseAttempt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return Number(value.trim());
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
  const attempt = parseAttempt(firstDefined(data, ["attempt"]));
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
    ...(attempt === undefined ? {} : { attempt }),
  };
}

export interface VerifyProdJobProcessorOptions {
  enqueue?: (job: VerifyProdJob) => Promise<unknown> | unknown;
  now?: () => Date | string;
  pollIntervalSeconds?: number;
  windowMs?: number;
}

function nowMs(now: (() => Date | string) | undefined): number {
  const value = (now ?? (() => new Date()))();
  if (value instanceof Date) return value.getTime();
  const parsed = parseTimestampMs(value);
  return parsed === null ? Date.now() : parsed;
}

function rescheduleDelaySeconds(
  publishedAt: string | null | undefined,
  options: VerifyProdJobProcessorOptions,
): number | null {
  const publishedMs = parseTimestampMs(publishedAt ?? null);
  if (publishedMs === null) return null;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const remainingMs = publishedMs + windowMs - nowMs(options.now);
  if (remainingMs <= 0) return null;
  const configured = options.pollIntervalSeconds;
  const intervalSeconds =
    typeof configured === "number" && Number.isFinite(configured) && configured > 0
      ? configured
      : 30;
  return Math.max(
    1,
    Math.min(Math.ceil(intervalSeconds), Math.ceil(remainingMs / 1000)),
  );
}

export function createVerifyProdJobProcessor(
  service: VerifyProdService,
  options: VerifyProdJobProcessorOptions = {},
): (data: unknown) => Promise<VerifyProdOutcome> {
  return async (data: unknown): Promise<VerifyProdOutcome> => {
    const job = parseVerifyProdJobData(data);
    const outcome = await service.poll({
      tenantId: job.tenantId,
      patchId: job.patchId,
      failureId: job.failureId,
    });
    let reschedule = false;
    let context: VerifyProdContext | undefined;
    if (outcome.status === "pending" && !outcome.expired) {
      reschedule = true;
      context = outcome.context;
    } else if (outcome.status === "upstream_error") {
      reschedule = true;
      context = outcome.context;
    }
    if (reschedule && options.enqueue !== undefined) {
      const publishedAt = context?.publishedAt ?? job.publishedAt;
      const delaySeconds = rescheduleDelaySeconds(publishedAt, options);
      if (delaySeconds !== null) {
        try {
          await Promise.resolve(
            options.enqueue({
              tenantId: job.tenantId,
              patchId: context?.id ?? job.patchId,
              failureId: context?.failureId ?? job.failureId,
              publishedVersionId:
                context?.publishedVersionId ?? job.publishedVersionId,
              publishedAt,
              attempt: (job.attempt ?? 0) + 1,
              delaySeconds,
            }),
          );
        } catch {
          // Rescheduling is best effort; the outcome stays durable.
        }
      }
    }
    return outcome;
  };
}
