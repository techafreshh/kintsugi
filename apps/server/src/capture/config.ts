/**
 * Error-hook capture settings (issue #90): payload cap and per-instance
 * fixed-window rate limit. Blank or invalid env values fall back to defaults.
 */

export const DEFAULT_MAX_PAYLOAD_BYTES = 1_048_576;
export const DEFAULT_HOOK_RATE_LIMIT = 60;
export const DEFAULT_HOOK_RATE_WINDOW_MS = 60_000;

export const HOOK_MAX_BYTES_ENV = "KINTSUGI_HOOK_MAX_BYTES";
export const HOOK_RATE_LIMIT_ENV = "KINTSUGI_HOOK_RATE_LIMIT";
export const HOOK_RATE_WINDOW_MS_ENV = "KINTSUGI_HOOK_RATE_WINDOW_MS";

export interface HookCaptureSettings {
  maxPayloadBytes: number;
  rateLimit: number;
  rateWindowMs: number;
}

export type HookCaptureEnv = Partial<
  Record<
    | typeof HOOK_MAX_BYTES_ENV
    | typeof HOOK_RATE_LIMIT_ENV
    | typeof HOOK_RATE_WINDOW_MS_ENV,
    string | undefined
  >
>;

function positiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const trimmed = value.trim();
  if (trimmed === "") return fallback;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
}

export function loadHookCaptureSettings(
  env: HookCaptureEnv = process.env,
): HookCaptureSettings {
  return {
    maxPayloadBytes: positiveInteger(
      env[HOOK_MAX_BYTES_ENV],
      DEFAULT_MAX_PAYLOAD_BYTES,
    ),
    rateLimit: positiveInteger(env[HOOK_RATE_LIMIT_ENV], DEFAULT_HOOK_RATE_LIMIT),
    rateWindowMs: positiveInteger(
      env[HOOK_RATE_WINDOW_MS_ENV],
      DEFAULT_HOOK_RATE_WINDOW_MS,
    ),
  };
}
