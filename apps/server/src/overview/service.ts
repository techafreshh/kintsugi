/**
 * Overview use case (issue #412): validates the optional instance filter,
 * loads tenant failures/replays/instances in parallel, and composes the pure
 * aggregate with an injectable clock. Framework-, SQL-, and HTTP-free.
 */
import { buildOverview } from "./aggregate.js";
import type {
  OverviewOutcome,
  OverviewQuery,
  OverviewService,
  OverviewServiceOptions,
} from "./types.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const INSTANCE_KEYS = ["instance", "instance_id"] as const;

function queryValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry !== "string") continue;
      const trimmed = entry.trim();
      if (trimmed !== "") return trimmed;
    }
    return null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export type OverviewQueryNormalization =
  | { ok: true; instanceId: string | null }
  | { ok: false; error: "invalid_request" };

/** Normalizes `instance`/`instance_id`; a malformed UUID is a bad request. */
export function normalizeOverviewQuery(
  query: OverviewQuery = {},
): OverviewQueryNormalization {
  let raw: string | null = null;
  for (const key of INSTANCE_KEYS) {
    raw = queryValue(query[key]);
    if (raw !== null) break;
  }
  if (raw === null) return { ok: true, instanceId: null };
  if (!UUID_PATTERN.test(raw)) return { ok: false, error: "invalid_request" };
  return { ok: true, instanceId: raw.toLowerCase() };
}

export function createOverviewService(
  options: OverviewServiceOptions,
): OverviewService {
  const { repository } = options;
  const now = (): Date | string | number => options.now?.() ?? new Date();

  return {
    async get(
      tenantId: string,
      query: OverviewQuery = {},
    ): Promise<OverviewOutcome> {
      const normalized = normalizeOverviewQuery(query);
      if (!normalized.ok) return normalized;
      const [failures, replays, instances] = await Promise.all([
        repository.loadFailures(tenantId),
        repository.loadReplays(tenantId),
        repository.loadInstances(tenantId),
      ]);
      return {
        ok: true,
        overview: buildOverview({
          failures,
          replays,
          instances,
          instanceId: normalized.instanceId,
          now: now(),
        }),
      };
    },
  };
}
