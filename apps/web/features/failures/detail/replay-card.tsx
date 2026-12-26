import type React from "react";
import AgentActivity7 from "@/components/techa/app-ui/agent-activity/AgentActivity7";
import { toTBadgeVariant } from "@/components/techa/kit";
import { formatTimestamp } from "@/features/failures/format";
import { statusBadgeVariant, statusLabel } from "@/features/failures/list/status";
import {
  assertionBadgeVariant,
  assertionResultLabel,
  formatDuration,
  isTerminalReplayOutcome,
  outcomeBadgeVariant,
  outcomeLabel,
  replayCountLabel,
  showReplayStatusBadge,
} from "./format";
import type { FailureDetailReplay } from "./types";

/**
 * Replay report card (Teacha `AgentActivity7` run details): one tab per
 * replay, outcome and call counters, and the per-assertion pass/fail table.
 */
export function ReplayCard({
  replays,
  action,
}: {
  replays: readonly FailureDetailReplay[];
  action?: React.ReactNode;
}): React.ReactElement {
  return (
    <AgentActivity7
      action={action}
      replayCountLabel={replayCountLabel(replays.length)}
      replays={replays.map((replay) => {
        const terminal = isTerminalReplayOutcome(replay.outcome);
        return {
          id: replay.id,
          outcomeLabel: outcomeLabel(replay.outcome),
          outcomeTone: toTBadgeVariant(outcomeBadgeVariant(replay.outcome)),
          showStatus: showReplayStatusBadge(replay.status, replay.outcome),
          statusLabel: statusLabel(replay.status),
          statusTone: toTBadgeVariant(statusBadgeVariant(replay.status)),
          logsHref: replay.logsArtifactHref,
          mockedCalls: replay.mockedCalls,
          violations: replay.violations,
          durationText: formatDuration(replay.durationMs),
          runnerType: replay.runnerType,
          startedText: formatTimestamp(replay.startedAt),
          startedAt: replay.startedAt ?? undefined,
          completedText: formatTimestamp(replay.completedAt),
          completedAt: replay.completedAt ?? undefined,
          terminal,
          assertions: replay.assertions.map((assertion, index) => ({
            key: `${assertion.name}-${index}`,
            name: assertion.name,
            type: assertion.type,
            terminal,
            resultTone: toTBadgeVariant(assertionBadgeVariant(assertion.passed)),
            resultLabel: assertionResultLabel(assertion.passed),
            message: terminal ? (assertion.message ?? "—") : "—",
          })),
        };
      })}
    />
  );
}
