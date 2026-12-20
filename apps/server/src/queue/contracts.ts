/**
 * Queue names, idempotency key rules, retry settings, and queue definitions
 * for the durable v2 worker (issue #87). Pure environment/type code: no DB
 * access, no framework imports.
 */

export const SKELETON_QUEUE = "skeleton";
export const DEAD_LETTER_QUEUE = "dead-letter";
export const CAPTURE_QUEUE = "capture";
export const REPLAY_QUEUE = "replay";
export const VERIFY_PROD_QUEUE = "verify-prod";

export const DEFAULT_RETRY_LIMIT = 2;
export const DEFAULT_RETRY_DELAY_SECONDS = 1;
export const DEFAULT_RETRY_BACKOFF = true;

export interface QueueSettings {
  retryLimit: number;
  retryDelaySeconds: number;
  retryBackoff: boolean;
}

export interface QueueDefinition {
  name: string;
  policy: "standard" | "exclusive";
  deadLetter?: string;
  retryLimit?: number;
  retryDelay?: number;
  retryBackoff?: boolean;
}

export interface SkeletonJobData {
  fail?: boolean;
  shouldFail?: boolean;
  failTimes?: number;
  idempotencyKey?: string;
  failureId?: string;
  stage?: string;
  attempt?: number;
  [key: string]: unknown;
}

export interface EnqueueInput {
  queue?: string;
  data?: SkeletonJobData | Record<string, unknown>;
  idempotencyKey?: string;
  failureId?: string;
  stage?: string;
  attempt?: number;
  startAfter?: number | string | Date;
}

export interface IdempotencyKeyParts {
  idempotencyKey?: string;
  failureId?: string;
  stage?: string;
  attempt?: number;
}

function requireNonEmpty(value: string | undefined, name: string): string {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") {
    throw new Error(`${name} must be a non-empty string`);
  }
  return trimmed;
}

/** Formats the canonical durable key `${failureId}:${stage}:${attempt}`. */
export function buildIdempotencyKey(
  failureId: string,
  stage: string,
  attempt: number,
): string {
  const normalizedFailure = requireNonEmpty(failureId, "failureId");
  const normalizedStage = requireNonEmpty(stage, "stage");
  if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 0) {
    throw new Error("attempt must be a non-negative integer");
  }
  return `${normalizedFailure}:${normalizedStage}:${attempt}`;
}

/** Extracts a canonical key from job data; null when no key fields are present. */
export function extractIdempotencyKeyFromData(
  data: Record<string, unknown> | null | undefined,
): string | null {
  if (data === null || data === undefined) return null;
  const explicit = data.idempotencyKey;
  if (typeof explicit === "string" && explicit.trim() !== "") {
    return explicit.trim();
  }
  const failureId = data.failureId;
  const stage = data.stage;
  const attempt = data.attempt;
  if (
    typeof failureId === "string" &&
    typeof stage === "string" &&
    typeof attempt === "number" &&
    Number.isInteger(attempt) &&
    attempt >= 0
  ) {
    try {
      return buildIdempotencyKey(failureId, stage, attempt);
    } catch {
      return null;
    }
  }
  return null;
}

/** Resolves an explicit key or builds one from failureId, stage, and attempt. */
export function resolveIdempotencyKey(input: IdempotencyKeyParts): string {
  const explicit = input.idempotencyKey?.trim() ?? "";
  if (explicit !== "") return explicit;
  if (
    input.failureId !== undefined &&
    input.stage !== undefined &&
    input.attempt !== undefined
  ) {
    return buildIdempotencyKey(input.failureId, input.stage, input.attempt);
  }
  throw new Error(
    "enqueue requires idempotencyKey or failureId, stage, and attempt",
  );
}

function parseNonNegativeInt(value: string | undefined, fallback: number): number {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed === "") return fallback;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) return fallback;
  return parsed;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  const trimmed = value?.trim().toLowerCase();
  if (trimmed === undefined || trimmed === "") return fallback;
  if (["true", "1", "yes", "on"].includes(trimmed)) return true;
  if (["false", "0", "no", "off"].includes(trimmed)) return false;
  return fallback;
}

type QueueEnv = Partial<
  Record<
    "QUEUE_RETRY_LIMIT" | "QUEUE_RETRY_DELAY_SECONDS" | "QUEUE_RETRY_BACKOFF",
    string | undefined
  >
>;

/** Parses queue retry configuration; blank or invalid values use defaults. */
export function loadQueueSettings(env: QueueEnv = process.env): QueueSettings {
  return {
    retryLimit: parseNonNegativeInt(env.QUEUE_RETRY_LIMIT, DEFAULT_RETRY_LIMIT),
    retryDelaySeconds: parseNonNegativeInt(
      env.QUEUE_RETRY_DELAY_SECONDS,
      DEFAULT_RETRY_DELAY_SECONDS,
    ),
    retryBackoff: parseBoolean(env.QUEUE_RETRY_BACKOFF, DEFAULT_RETRY_BACKOFF),
  };
}

/** Dead-letter queue first so the skeleton queue can point at it on creation. */
export function createQueueDefinitions(settings: QueueSettings): QueueDefinition[] {
  return [
    {
      name: DEAD_LETTER_QUEUE,
      policy: "standard",
    },
    {
      name: SKELETON_QUEUE,
      policy: "exclusive",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: settings.retryLimit,
      retryDelay: settings.retryDelaySeconds,
      retryBackoff: settings.retryBackoff,
    },
    {
      name: CAPTURE_QUEUE,
      policy: "standard",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: settings.retryLimit,
      retryDelay: settings.retryDelaySeconds,
      retryBackoff: settings.retryBackoff,
    },
    {
      name: REPLAY_QUEUE,
      policy: "standard",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: settings.retryLimit,
      retryDelay: settings.retryDelaySeconds,
      retryBackoff: settings.retryBackoff,
    },
    {
      name: VERIFY_PROD_QUEUE,
      policy: "standard",
      deadLetter: DEAD_LETTER_QUEUE,
      retryLimit: settings.retryLimit,
      retryDelay: settings.retryDelaySeconds,
      retryBackoff: settings.retryBackoff,
    },
  ];
}
