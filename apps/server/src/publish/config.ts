/**
 * Publish poll settings (issue #101): env-driven bounded publication-status
 * polling interval/timeout for approve and rollback. Blank or invalid values
 * fall back to the defaults.
 */
export const DEFAULT_PUBLISH_POLL_INTERVAL_MS = 500;
export const DEFAULT_PUBLISH_POLL_TIMEOUT_MS = 15_000;

export interface PublishPollSettings {
  pollIntervalMs: number;
  pollTimeoutMs: number;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const raw = value?.trim() ?? "";
  if (raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

export function loadPublishPollSettings(
  env: NodeJS.ProcessEnv = process.env,
): PublishPollSettings {
  return {
    pollIntervalMs: positiveNumber(
      env.KINTSUGI_PUBLISH_POLL_INTERVAL_MS,
      DEFAULT_PUBLISH_POLL_INTERVAL_MS,
    ),
    pollTimeoutMs: positiveNumber(
      env.KINTSUGI_PUBLISH_POLL_TIMEOUT_MS,
      DEFAULT_PUBLISH_POLL_TIMEOUT_MS,
    ),
  };
}
