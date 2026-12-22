import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  formatBytes,
  formatCount,
  formatPollMs,
  formatRateLimit,
  formatRetentionDays,
} from "./format";
import type {
  SettingsArtifactSettings,
  SettingsCaptureLimits,
  SettingsPublishSettings,
} from "./types";

interface LimitRow {
  label: string;
  value: string;
  detail: string;
}

/** Read-only effective server limits reported by the API. */
export function LimitsCard({
  capture,
  artifacts,
  publish,
}: {
  capture: SettingsCaptureLimits;
  artifacts: SettingsArtifactSettings;
  publish: SettingsPublishSettings;
}): React.ReactElement {
  const rows: LimitRow[] = [
    {
      label: "Max hook payload",
      value: formatBytes(capture.maxPayloadBytes),
      detail: `${formatCount(capture.maxPayloadBytes)} bytes per request`,
    },
    {
      label: "Hook rate limit",
      value: formatRateLimit(capture.rateLimit, capture.rateWindowMs),
      detail: `Fixed window of ${formatPollMs(capture.rateWindowMs)} per instance`,
    },
    {
      label: "Artifact retention",
      value: formatRetentionDays(artifacts.retentionDays),
      detail: "Older artifacts are removed by the retention job",
    },
    {
      label: "Publish poll interval",
      value: formatPollMs(publish.pollIntervalMs),
      detail: "Delay between publication-status reads",
    },
    {
      label: "Publish poll timeout",
      value: formatPollMs(publish.pollTimeoutMs),
      detail: "Budget for approve and rollback polling",
    },
  ];

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Server limits
          </CardTitle>
          <Badge variant="outline" size="sm">
            Read-only
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Effective limits applied by this server deployment, reported from
          its environment with blank or invalid values falling back to
          defaults.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
          {rows.map((row) => (
            <div
              key={row.label}
              className="min-w-0 rounded-lg border border-border p-3"
            >
              <dt className="text-xs text-muted-foreground">{row.label}</dt>
              <dd className="mt-1 break-words font-mono text-sm tabular-nums text-foreground">
                {row.value}
              </dd>
              <dd className="mt-0.5 text-xs text-pretty text-muted-foreground">
                {row.detail}
              </dd>
            </div>
          ))}
        </dl>
      </CardPanel>
    </Card>
  );
}
