import type React from "react";
import SettingsForm3 from "@/components/techa/app-ui/settings-form/SettingsForm3";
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

/** Read-only effective server limits reported by the API (Teacha `SettingsForm3`). */
export function LimitsCard({
  capture,
  artifacts,
  publish,
}: {
  capture: SettingsCaptureLimits;
  artifacts: SettingsArtifactSettings;
  publish: SettingsPublishSettings;
}): React.ReactElement {
  return (
    <SettingsForm3
      rows={[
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
      ]}
    />
  );
}
