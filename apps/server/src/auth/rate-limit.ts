/**
 * Auth throttling policy (issues #163, #168): in-memory fixed windows per
 * client IP and, for login, per account. Framework- and pg-free so throttling
 * works even when the database is unavailable.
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

export interface LogoutRateLimitConfig {
  windowMs: number;
  maxIpRequests: number;
}

export const DEFAULT_LOGOUT_RATE_LIMIT: LogoutRateLimitConfig = {
  windowMs: 15 * 60_000,
  maxIpRequests: 10,
};

export interface LoginAttempt {
  ip: string;
  account?: string | null;
}

export interface LogoutAttempt {
  ip: string;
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

export interface LogoutRateLimiter {
  consume(attempt: LogoutAttempt): RateLimitDecision;
}

export interface LoginRateLimiterOptions extends Partial<LoginRateLimitConfig> {
  now?: () => number;
  maxBuckets?: number;
}

export interface LogoutRateLimiterOptions extends Partial<LogoutRateLimitConfig> {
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

interface FixedWindowStore {
  active(key: string, nowMs: number): Bucket | undefined;
  increment(key: string, nowMs: number): void;
  remove(key: string): void;
}

function createFixedWindowStore(options: {
  windowMs: number;
  maxBuckets: number;
}): FixedWindowStore {
  const { windowMs, maxBuckets } = options;
  const buckets = new Map<string, Bucket>();

  function active(key: string, nowMs: number): Bucket | undefined {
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
    const existing = active(key, nowMs);
    if (existing !== undefined) {
      existing.count += 1;
      return;
    }
    ensureCapacity(nowMs);
    buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
  }

  return {
    active,
    increment,
    remove(key: string): void {
      buckets.delete(key);
    },
  };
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
  const store = createFixedWindowStore({ windowMs, maxBuckets });

  function accountKey(account: string | null | undefined): string | null {
    const normalized = normalizeAccount(account);
    return normalized === null ? null : `acct:${normalized}`;
  }

  return {
    consume(attempt: LoginAttempt): RateLimitDecision {
      const nowMs = now();
      const ipBucket = store.active(`ip:${attempt.ip}`, nowMs);
      const account = accountKey(attempt.account);
      const accountBucket =
        account === null ? undefined : store.active(account, nowMs);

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

      store.increment(`ip:${attempt.ip}`, nowMs);
      return { allowed: true, retryAfterSeconds: 0 };
    },

    recordFailure(attempt: LoginAttempt): void {
      const account = accountKey(attempt.account);
      if (account === null) return;
      store.increment(account, now());
    },

    recordSuccess(attempt: LoginAttempt): void {
      const account = accountKey(attempt.account);
      if (account !== null) store.remove(account);
    },
  };
}

export function createLogoutRateLimiter(
  options: LogoutRateLimiterOptions = {},
): LogoutRateLimiter {
  const windowMs = options.windowMs ?? DEFAULT_LOGOUT_RATE_LIMIT.windowMs;
  const maxIpRequests =
    options.maxIpRequests ?? DEFAULT_LOGOUT_RATE_LIMIT.maxIpRequests;
  const maxBuckets = Math.max(1, Math.floor(options.maxBuckets ?? DEFAULT_MAX_BUCKETS));
  const now = options.now ?? Date.now;
  const store = createFixedWindowStore({ windowMs, maxBuckets });

  return {
    consume(attempt: LogoutAttempt): RateLimitDecision {
      const nowMs = now();
      const key = `ip:${attempt.ip}`;
      const bucket = store.active(key, nowMs);
      if (bucket !== undefined && bucket.count >= maxIpRequests) {
        return {
          allowed: false,
          retryAfterSeconds: toRetryAfterSeconds(bucket.resetAt - nowMs),
        };
      }
      store.increment(key, nowMs);
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}
