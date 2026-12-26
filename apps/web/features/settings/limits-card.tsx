import type React from "react";
import {
  Badge,
  Panel,
} from "@/components/techa/reui/kit";
import {
  formatBytes,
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
    },
    {
      label: "Hook rate limit",
      value: formatRateLimit(capture.rateLimit, capture.rateWindowMs),
    },
    {
      label: "Artifact retention",
      value: formatRetentionDays(artifacts.retentionDays),
    },
    {
      label: "Publish poll interval",
      value: formatPollMs(publish.pollIntervalMs),
    },
    {
      label: "Publish poll timeout",
      value: formatPollMs(publish.pollTimeoutMs),
    },
  ];
  return (
    <Panel
      title="Server limits"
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
          </div>
        ))}
      </dl>
    </Panel>
  );
}
