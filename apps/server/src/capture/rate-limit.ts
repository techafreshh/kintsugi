/**
 * Hook throttling policy (issue #370): bounded fixed-window stores for
 * authenticated per-instance captures and failed hook authentication attempts.
 * The stores stay separate so unauthenticated sprays cannot spend or evict an
 * instance's authenticated budget.
 */
import type { HookCaptureSettings } from "./config.js";

export interface HookRateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface HookRateLimiterOptions {
  settings: HookCaptureSettings;
  now?: () => number;
  maxBuckets?: number;
}

export interface HookRateLimiter {
  consumeInstance(instanceId: string): HookRateLimitDecision;
  consumeFailure(bucketKey: string): HookRateLimitDecision;
}

interface Window {
  start: number;
  count: number;
}

const DEFAULT_MAX_BUCKETS = 10_000;

function toRetryAfterSeconds(remainingMs: number): number {
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

function createFixedWindowStore(options: {
  windowMs: number;
  limit: number;
  now: () => number;
  maxBuckets: number;
}): (key: string) => HookRateLimitDecision {
  const { windowMs, limit, now, maxBuckets } = options;
  const windows = new Map<string, Window>();

  function expired(window: Window, current: number): boolean {
    return current - window.start >= windowMs || current < window.start;
  }

  function ensureCapacity(current: number): void {
    if (windows.size < maxBuckets) return;
    for (const [key, window] of windows) {
      if (expired(window, current)) windows.delete(key);
    }
    while (windows.size >= maxBuckets) {
      const oldest = windows.keys().next();
      if (oldest.done) break;
      windows.delete(oldest.value);
    }
  }

  return function consume(key: string): HookRateLimitDecision {
    const current = now();
    let window = windows.get(key);
    if (window === undefined) {
      ensureCapacity(current);
      window = { start: current, count: 0 };
      windows.set(key, window);
    } else if (expired(window, current)) {
      window.start = current;
      window.count = 0;
    }
    if (window.count >= limit) {
      const remaining = window.start + windowMs - current;
      return {
        allowed: false,
        retryAfterSeconds: toRetryAfterSeconds(remaining),
      };
    }
    window.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

export function createHookRateLimiter(
  options: HookRateLimiterOptions,
): HookRateLimiter {
  const { settings } = options;
  const maxBuckets = Math.max(
    1,
    Math.floor(options.maxBuckets ?? DEFAULT_MAX_BUCKETS),
  );
  const now = options.now ?? (() => Date.now());
  const storeOptions = {
    windowMs: settings.rateWindowMs,
    limit: settings.rateLimit,
    now,
    maxBuckets,
  };
  const consumeInstance = createFixedWindowStore(storeOptions);
  const consumeFailure = createFixedWindowStore(storeOptions);

  return {
    consumeInstance,
    consumeFailure,
  };
}
