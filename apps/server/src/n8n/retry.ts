/**
 * Pure 429 retry policy for the v2 n8n client: bounded exponential backoff
 * with Retry-After (delta-seconds or HTTP-date) clamped to the configured max.
 * Only HTTP 429 is retried; the policy makes no network or logging calls.
 */

export interface RetryPolicy {
  /** Retries after the initial attempt; total attempts = 1 + maxRetries. */
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_RETRY_BASE_DELAY_MS = 100;
export const DEFAULT_RETRY_MAX_DELAY_MS = 2000;

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: DEFAULT_MAX_RETRIES,
  baseDelayMs: DEFAULT_RETRY_BASE_DELAY_MS,
  maxDelayMs: DEFAULT_RETRY_MAX_DELAY_MS,
};

function requireFinite(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

/** Validates overrides and fills defaults; invalid values throw TypeError. */
export function resolveRetryPolicy(
  overrides: Partial<RetryPolicy> = {},
): RetryPolicy {
  const maxRetries = overrides.maxRetries ?? DEFAULT_MAX_RETRIES;
  if (
    typeof maxRetries !== "number" ||
    !Number.isInteger(maxRetries) ||
    maxRetries < 0
  ) {
    throw new TypeError("maxRetries must be a non-negative integer");
  }
  const baseDelayMs = requireFinite(
    overrides.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS,
    "retryBaseDelayMs",
  );
  if (baseDelayMs <= 0) {
    throw new TypeError("retryBaseDelayMs must be positive");
  }
  const maxDelayMs = requireFinite(
    overrides.maxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS,
    "retryMaxDelayMs",
  );
  if (maxDelayMs < 0) {
    throw new TypeError("retryMaxDelayMs must be non-negative");
  }
  return { maxRetries, baseDelayMs, maxDelayMs };
}

/**
 * Parses `Retry-After` as delta-seconds or an HTTP-date into milliseconds.
 * Returns null for blank, malformed, or negative values.
 */
export function parseRetryAfterMs(
  value: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (trimmed.startsWith("-")) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.ceil(seconds * 1000);
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, parsed - nowMs);
}

/**
 * Delay before retry `attempt` (0-based). A valid server Retry-After wins,
 * clamped to maxDelayMs; otherwise exponential backoff is bounded likewise.
 */
export function computeRetryDelayMs(
  attempt: number,
  policy: RetryPolicy,
  retryAfterMs?: number | null,
): number {
  const maxDelayMs = Math.max(0, policy.maxDelayMs);
  if (
    retryAfterMs !== undefined &&
    retryAfterMs !== null &&
    Number.isFinite(retryAfterMs) &&
    retryAfterMs >= 0
  ) {
    return Math.min(maxDelayMs, Math.max(0, Math.ceil(retryAfterMs)));
  }
  const safeAttempt =
    Number.isInteger(attempt) && attempt > 0 ? attempt : 0;
  const exponential =
    policy.baseDelayMs * 2 ** Math.min(safeAttempt, 30);
  return Math.max(0, Math.min(maxDelayMs, exponential));
}

/** Default timer-backed sleep used between retries. */
export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, ms));
  });
}
