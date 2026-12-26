"use client";

import type React from "react";
import { useState } from "react";
import {
  Badge,
  DataTable,
  Panel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  badgeVariant,
  buttonClass,
} from "@/components/techa/reui/kit";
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
 * Replay report card: one ReUI tab per replay, outcome and call counters, and
 * the per-assertion pass/fail table.
 */
export function ReplayCard({
  replays,
  action,
}: {
  replays: readonly FailureDetailReplay[];
  action?: React.ReactNode;
}): React.ReactElement {
  const lastIndex = replays.length > 0 ? replays.length - 1 : 0;
  const [activeId, setActiveId] = useState<string | null>(
    replays.length > 0 ? replays[lastIndex].id : null,
  );
  const active =
    replays.find((replay) => replay.id === activeId) ??
    (replays.length > 0 ? replays[lastIndex] : null);

  return (
    <Panel
      title="Replay report"
      description="Mocked replay proof with outcome, assertions, external-call counts, and violations."
      badge={
        <Badge variant="outline" className="font-mono">
          {replayCountLabel(replays.length)}
        </Badge>
      }
      contentClassName="flex min-w-0 flex-col gap-4"
    >
      {action !== undefined && action !== null ? (
        <div className="border-border border-b pb-3">{action}</div>
      ) : null}
      {replays.length === 0 || active === null ? (
        <div className="flex flex-col items-start gap-1.5">
          <Badge variant="secondary">Empty</Badge>
          <p className="text-muted-foreground text-pretty text-sm">
            No replay has been recorded yet. Queue a replay to verify assertions
            and mock counts.
          </p>
        </div>
      ) : (
        <Tabs
          value={active.id}
          onValueChange={(next: unknown) => {
            if (typeof next === "string") setActiveId(next);
          }}
          className="min-w-0 gap-4"
        >
          <TabsList
            aria-label="Replays"
            variant="line"
            className="max-w-full overflow-x-auto"
          >
            {replays.map((replay, index) => (
              <TabsTrigger key={replay.id} value={replay.id} className="shrink-0">
                Replay {index + 1}
              </TabsTrigger>
            ))}
          </TabsList>
          {replays.map((replay) => {
            const terminal = isTerminalReplayOutcome(replay.outcome);
            const showStatus = showReplayStatusBadge(
              replay.status,
              replay.outcome,
            );
            const assertionRows = replay.assertions.map((assertion, index) => ({
              key: `${assertion.name}-${index}`,
              cells: [
                <span
                  key="name"
                  className="font-mono text-xs break-words whitespace-normal"
                >
                  {assertion.name}
                </span>,
                <span
                  key="type"
                  className="text-muted-foreground hidden font-mono text-xs break-all whitespace-normal sm:table-cell"
                >
                  {assertion.type}
                </span>,
                terminal ? (
                  <Badge
                    key="result"
                    variant={badgeVariant(assertionBadgeVariant(assertion.passed))}
                    className="font-mono"
                  >
                    {assertionResultLabel(assertion.passed)}
                  </Badge>
                ) : (
                  <Badge key="result" variant="secondary" className="font-mono">
                    pending
                  </Badge>
                ),
                <span
                  key="message"
                  className="text-muted-foreground text-xs break-words whitespace-normal"
                >
                  {terminal ? (assertion.message ?? "—") : "—"}
                </span>,
              ],
            }));
            return (
              <TabsContent key={replay.id} value={replay.id} className="min-w-0">
                <div className="flex min-w-0 flex-col gap-4">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge
                      variant={badgeVariant(outcomeBadgeVariant(replay.outcome))}
                      className="font-mono"
                    >
                      {outcomeLabel(replay.outcome)}
                    </Badge>
                    {showStatus ? (
                      <Badge
                        variant={badgeVariant(statusBadgeVariant(replay.status))}
                        className="font-mono"
                      >
                        {statusLabel(replay.status)}
                      </Badge>
                    ) : null}
                    <Badge
                      variant="outline"
                      className="max-w-full font-mono break-all whitespace-normal"
                    >
                      {replay.id}
                    </Badge>
                    {replay.logsArtifactHref !== null ? (
                      <a
                        href={replay.logsArtifactHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonClass("outline", "sm")}
                      >
                        View replay logs
                      </a>
                    ) : null}
                  </div>

                  <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="flex min-w-0 flex-col gap-1">
                      <dt className="text-muted-foreground text-xs font-medium">
                        Mocked calls
                      </dt>
                      <dd className="font-mono text-sm tabular-nums">
                        {replay.mockedCalls}
                      </dd>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <dt className="text-muted-foreground text-xs font-medium">
                        Violations
                      </dt>
                      <dd className="font-mono text-sm tabular-nums">
                        {replay.violations}
                      </dd>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <dt className="text-muted-foreground text-xs font-medium">
                        Duration
                      </dt>
                      <dd className="font-mono text-sm tabular-nums">
                        {formatDuration(replay.durationMs)}
                      </dd>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <dt className="text-muted-foreground text-xs font-medium">
                        Runner
                      </dt>
                      <dd className="font-mono text-xs break-all">
                        {replay.runnerType ?? "—"}
                      </dd>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <dt className="text-muted-foreground text-xs font-medium">
                        Started
                      </dt>
                      <dd className="font-mono text-xs tabular-nums">
                        <time dateTime={replay.startedAt ?? undefined}>
                          {formatTimestamp(replay.startedAt)}
                        </time>
                      </dd>
                    </div>
                    <div className="flex min-w-0 flex-col gap-1">
                      <dt className="text-muted-foreground text-xs font-medium">
                        Completed
                      </dt>
                      <dd className="font-mono text-xs tabular-nums">
                        <time dateTime={replay.completedAt ?? undefined}>
                          {formatTimestamp(replay.completedAt)}
                        </time>
                      </dd>
                    </div>
                  </dl>

                  <div className="flex min-w-0 flex-col gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 className="text-sm font-medium">Assertions</h3>
                      <Badge variant="outline" className="font-mono">
                        {replay.assertions.length}
                      </Badge>
                    </div>
                    {!terminal ? (
                      <p className="text-muted-foreground text-pretty text-xs">
                        Assertions stay pending until this replay finishes.
                      </p>
                    ) : null}
                    {replay.assertions.length === 0 ? (
                      <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-3 text-pretty text-xs">
                        No assertions were recorded for this replay.
                      </p>
                    ) : (
                      <DataTable
                        label="Replay assertions"
                        columns={[
                          { key: "name", label: "Assertion" },
                          {
                            key: "type",
                            label: "Type",
                            className: "hidden sm:table-cell",
                          },
                          { key: "result", label: "Result" },
                          { key: "message", label: "Message" },
                        ]}
                        rows={assertionRows}
                        minWidthClassName="min-w-[32rem]"
                      />
                    )}
                  </div>
                </div>
              </TabsContent>
            );
          })}
        </Tabs>
      )}
    </Panel>
  );
}
