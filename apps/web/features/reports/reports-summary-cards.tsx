import type React from "react";
import Analytics1 from "@/components/techa/app-ui/analytics/Analytics1";
import {
  formatCount,
  formatFailuresDetail,
  formatMinutes,
  formatRatePercent,
  formatReplayDetail,
} from "./format";
import type { WeeklyReportSummary } from "./types";

/**
 * Four aggregate KPI cards backed only by server-computed report values
 * (Teacha `Analytics1`): Failures, Fix rate, MTTR, and Replay accuracy.
 */
export function ReportsSummaryCards({
  report,
}: {
  report: WeeklyReportSummary;
}): React.ReactElement {
  return (
    <Analytics1
      cards={[
        {
          label: "Failures",
          value: formatCount(report.failures),
          detail: formatFailuresDetail(report.fixed, report.failures),
        },
        {
          label: "Fix rate",
          value: formatRatePercent(report.fixRatePercent),
          detail:
            report.failures === 0
              ? "No failures to repair yet"
              : `${formatCount(report.fixed)} of ${formatCount(report.failures)} failures fixed`,
        },
        {
          label: "MTTR",
          value: formatMinutes(report.mttrMinutes),
          detail: "Mean time to verified repair",
        },
        {
          label: "Replay accuracy",
          value: formatRatePercent(report.replayAccuracyPercent),
          detail: formatReplayDetail(
            report.replayPassed,
            report.replayTotal,
          ),
        },
      ]}
    />
  );
}
