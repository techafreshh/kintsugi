import type React from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { formatTimestamp } from "@/features/failures/format";
import { statusBadgeVariant, statusLabel } from "@/features/failures/list/status";
import { DetailMetaItem } from "./detail-meta";
import { SectionEmptyState } from "./detail-states";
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
 * Replay report card: one tab per replay, outcome and call counters, and the
 * per-assertion pass/fail table.
 */
export function ReplayCard({
  replays,
  action,
}: {
  replays: readonly FailureDetailReplay[];
  action?: React.ReactNode;
}): React.ReactElement {
  const defaultReplay =
    replays.length > 0 ? replays[replays.length - 1] : null;
  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="gap-1.5 border-b border-border">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-base">
            Replay report
          </CardTitle>
          <Badge variant="outline" size="sm" className="font-mono tabular-nums">
            {replayCountLabel(replays.length)}
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Mocked replay proof with outcome, assertions, external-call counts,
          and violations.
        </CardDescription>
      </CardHeader>
      <CardPanel className="min-w-0 p-0">
        {action !== undefined && action !== null ? (
          <div className="border-b border-border px-4 py-3 sm:px-6">
            {action}
          </div>
        ) : null}
        {replays.length === 0 || defaultReplay === null ? (
          <SectionEmptyState message="No replay has been recorded yet. Queue a replay to verify assertions and mock counts." />
        ) : (
          <Tabs defaultValue={defaultReplay.id} className="min-w-0 gap-0">
            <div className="max-w-full overflow-x-auto border-b border-border px-4 py-2 sm:px-6">
              <TabsList aria-label="Replays">
                {replays.map((replay, index) => (
                  <TabsTab key={replay.id} value={replay.id}>
                    Replay {index + 1}
                  </TabsTab>
                ))}
              </TabsList>
            </div>
            {replays.map((replay) => (
              <TabsPanel
                key={replay.id}
                value={replay.id}
                className="flex min-w-0 flex-col gap-4 p-4 sm:p-6"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge
                    variant={outcomeBadgeVariant(replay.outcome)}
                    size="sm"
                    className="font-mono"
                  >
                    {outcomeLabel(replay.outcome)}
                  </Badge>
                  {showReplayStatusBadge(replay.status, replay.outcome) ? (
                    <Badge
                      variant={statusBadgeVariant(replay.status)}
                      size="sm"
                      className="font-mono"
                    >
                      {statusLabel(replay.status)}
                    </Badge>
                  ) : null}
                  <Badge
                    variant="outline"
                    size="sm"
                    className="max-w-full whitespace-normal break-all font-mono"
                  >
                    {replay.id}
                  </Badge>
                  {replay.logsArtifactHref !== null ? (
                    <a
                      href={replay.logsArtifactHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({
                        variant: "outline",
                        size: "xs",
                      })}
                    >
                      View replay logs
                    </a>
                  ) : null}
                </div>

                <dl className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
                  <DetailMetaItem label="Mocked calls">
                    <span className="font-mono text-sm tabular-nums">
                      {replay.mockedCalls}
                    </span>
                  </DetailMetaItem>
                  <DetailMetaItem label="Violations">
                    <span className="font-mono text-sm tabular-nums">
                      {replay.violations}
                    </span>
                  </DetailMetaItem>
                  <DetailMetaItem label="Duration">
                    <span className="font-mono text-sm tabular-nums">
                      {formatDuration(replay.durationMs)}
                    </span>
                  </DetailMetaItem>
                  <DetailMetaItem label="Runner">
                    <span className="break-all font-mono text-xs">
                      {replay.runnerType ?? "—"}
                    </span>
                  </DetailMetaItem>
                  <DetailMetaItem label="Started">
                    <time
                      dateTime={replay.startedAt ?? undefined}
                      className="font-mono text-xs tabular-nums"
                    >
                      {formatTimestamp(replay.startedAt)}
                    </time>
                  </DetailMetaItem>
                  <DetailMetaItem label="Completed">
                    <time
                      dateTime={replay.completedAt ?? undefined}
                      className="font-mono text-xs tabular-nums"
                    >
                      {formatTimestamp(replay.completedAt)}
                    </time>
                  </DetailMetaItem>
                </dl>

                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Assertions
                    </h3>
                    <Badge
                      variant="outline"
                      size="sm"
                      className="font-mono tabular-nums"
                    >
                      {replay.assertions.length}
                    </Badge>
                  </div>
                  {!isTerminalReplayOutcome(replay.outcome) ? (
                    <p className="text-pretty text-xs text-muted-foreground">
                      Assertions stay pending until this replay finishes.
                    </p>
                  ) : null}
                  {replay.assertions.length === 0 ? (
                    <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-3 text-pretty text-xs text-muted-foreground">
                      No assertions were recorded for this replay.
                    </p>
                  ) : (
                    <div className="min-w-0 overflow-hidden rounded-lg border border-border">
                      <Table aria-label="Replay assertions">
                        <TableHeader>
                          <TableRow>
                            <TableHead scope="col">Assertion</TableHead>
                            <TableHead
                              scope="col"
                              className="hidden sm:table-cell"
                            >
                              Type
                            </TableHead>
                            <TableHead scope="col">Result</TableHead>
                            <TableHead scope="col">Message</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {replay.assertions.map((assertion, index) => (
                            <TableRow key={`${assertion.name}-${index}`}>
                              <TableCell className="whitespace-normal break-words align-top font-mono text-xs">
                                {assertion.name}
                              </TableCell>
                              <TableCell className="hidden whitespace-normal break-all align-top font-mono text-xs text-muted-foreground sm:table-cell">
                                {assertion.type}
                              </TableCell>
                              <TableCell className="whitespace-normal align-top">
                                {isTerminalReplayOutcome(replay.outcome) ? (
                                  <Badge
                                    variant={assertionBadgeVariant(
                                      assertion.passed,
                                    )}
                                    size="sm"
                                    className="font-mono"
                                  >
                                    {assertionResultLabel(assertion.passed)}
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="secondary"
                                    size="sm"
                                    className="font-mono"
                                  >
                                    pending
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-normal break-words align-top text-xs text-muted-foreground">
                                {isTerminalReplayOutcome(replay.outcome)
                                  ? (assertion.message ?? "—")
                                  : "—"}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              </TabsPanel>
            ))}
          </Tabs>
        )}
      </CardPanel>
    </Card>
  );
}
