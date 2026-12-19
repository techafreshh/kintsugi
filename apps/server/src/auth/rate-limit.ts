/**
 * Login throttling policy (issue #163): in-memory fixed windows per client IP
 * and per account. Framework- and pg-free so throttling works even when the
 * database is unavailable.
 */
export interface LoginRateLimitConfig {
  windowMs: number;
  maxIpAttempts: number;
  maxAccountFailures: number;
}

export const DEFAULT_LOGIN_RATE_LIMIT: LoginRateLimitConfig = {
  windowMs: 15 * 60_000,
  maxIpAttempts: 10,
  maxAccountFailures: 5,
};

export interface LoginAttempt {
  ip: string;
  account?: string | null;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface LoginRateLimiter {
  consume(attempt: LoginAttempt): RateLimitDecision;
  recordFailure(attempt: LoginAttempt): void;
  recordSuccess(attempt: LoginAttempt): void;
}

export interface LoginRateLimiterOptions extends Partial<LoginRateLimitConfig> {
  now?: () => number;
  maxBuckets?: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_BUCKETS = 10_000;

function normalizeAccount(account: string | null | undefined): string | null {
  if (typeof account !== "string") return null;
  const normalized = account.trim().toLowerCase();
  return normalized === "" ? null : normalized;
}

function toRetryAfterSeconds(remainingMs: number): number {
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

export function createLoginRateLimiter(
  options: LoginRateLimiterOptions = {},
): LoginRateLimiter {
  const windowMs = options.windowMs ?? DEFAULT_LOGIN_RATE_LIMIT.windowMs;
  const maxIpAttempts = options.maxIpAttempts ?? DEFAULT_LOGIN_RATE_LIMIT.maxIpAttempts;
  const maxAccountFailures =
    options.maxAccountFailures ?? DEFAULT_LOGIN_RATE_LIMIT.maxAccountFailures;
  const maxBuckets = Math.max(1, Math.floor(options.maxBuckets ?? DEFAULT_MAX_BUCKETS));
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();

  function activeBucket(key: string, nowMs: number): Bucket | undefined {
    const bucket = buckets.get(key);
    if (bucket === undefined) return undefined;
    if (bucket.resetAt <= nowMs) {
      buckets.delete(key);
      return undefined;
    }
    return bucket;
  }

  function ensureCapacity(nowMs: number): void {
    if (buckets.size < maxBuckets) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= nowMs) buckets.delete(key);
    }
    while (buckets.size >= maxBuckets) {
      const oldest = buckets.keys().next();
      if (oldest.done) break;
      buckets.delete(oldest.value);
    }
  }

  function increment(key: string, nowMs: number): void {
    const existing = activeBucket(key, nowMs);
    if (existing !== undefined) {
      existing.count += 1;
      return;
    }
    ensureCapacity(nowMs);
    buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
  }

  function accountKey(account: string | null | undefined): string | null {
    const normalized = normalizeAccount(account);
    return normalized === null ? null : `acct:${normalized}`;
  }

  return {
    consume(attempt: LoginAttempt): RateLimitDecision {
      const nowMs = now();
      const ipBucket = activeBucket(`ip:${attempt.ip}`, nowMs);
      const account = accountKey(attempt.account);
      const accountBucket =
        account === null ? undefined : activeBucket(account, nowMs);

      let blockedRemainingMs = 0;
      if (ipBucket !== undefined && ipBucket.count >= maxIpAttempts) {
        blockedRemainingMs = Math.max(blockedRemainingMs, ipBucket.resetAt - nowMs);
      }
      if (accountBucket !== undefined && accountBucket.count >= maxAccountFailures) {
        blockedRemainingMs = Math.max(
          blockedRemainingMs,
          accountBucket.resetAt - nowMs,
        );
      }
      if (blockedRemainingMs > 0) {
        return {
          allowed: false,
          retryAfterSeconds: toRetryAfterSeconds(blockedRemainingMs),
        };
      }

      increment(`ip:${attempt.ip}`, nowMs);
      return { allowed: true, retryAfterSeconds: 0 };
    },

    recordFailure(attempt: LoginAttempt): void {
      const account = accountKey(attempt.account);
      if (account === null) return;
      increment(account, now());
    },

    recordSuccess(attempt: LoginAttempt): void {
      const account = accountKey(attempt.account);
      if (account !== null) buckets.delete(account);
    },
  };
}
