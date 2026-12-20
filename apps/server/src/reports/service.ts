/**
 * Reports use cases (issue #111): loads tenant rows through the repository
 * port, composes the pure weekly aggregate, and serializes CSV.
 */
import { buildWeeklyReport } from "./aggregate.js";
import { serializeWeeklyCsv } from "./csv.js";
import type {
  ReportsService,
  ReportsServiceOptions,
  WeeklyReport,
} from "./types.js";

export function createReportsService(
  options: ReportsServiceOptions,
): ReportsService {
  const { repository } = options;
  const now = (): Date | string => options.now?.() ?? new Date();

  async function loadReport(tenantId: string): Promise<WeeklyReport> {
    const [failures, replays] = await Promise.all([
      repository.loadFailures(tenantId),
      repository.loadReplays(tenantId),
    ]);
    return buildWeeklyReport({ failures, replays, now: now() });
  }

  return {
    weekly: loadReport,
    async weeklyCsv(tenantId: string): Promise<string> {
      return serializeWeeklyCsv(await loadReport(tenantId));
    },
  };
}
