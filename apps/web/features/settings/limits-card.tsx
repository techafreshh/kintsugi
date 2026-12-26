import type React from "react";
import {
  Badge,
  Panel,
} from "@/components/techa/reui/kit";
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
  const rows = [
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
    <Panel
      title="Server limits"
      description="Effective limits applied by this server deployment, reported from its environment with blank or invalid values falling back to defaults."
      badge={<Badge variant="outline">Read-only</Badge>}
    >
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="border-border min-w-0 rounded-lg border p-3"
          >
            <dt className="text-muted-foreground text-xs">{row.label}</dt>
            <dd className="mt-1 font-mono text-sm tabular-nums break-words">
              {row.value}
            </dd>
            <dd className="text-muted-foreground mt-0.5 text-pretty text-xs">
              {row.detail}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
