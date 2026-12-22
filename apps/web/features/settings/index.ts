/** Public barrel for the workspace settings feature (issue #351). */

export { SettingsPage } from "./settings-page";
export { fetchSettings, SETTINGS_API_PATH } from "./client";
export {
  apiMessageFrom,
  DEFAULT_MAX_PAYLOAD_BYTES,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_POLL_TIMEOUT_MS,
  DEFAULT_RATE_LIMIT,
  DEFAULT_RATE_WINDOW_MS,
  DEFAULT_RETENTION_DAYS,
  parseSettingsPayload,
} from "./parse";
export {
  channelBadgeVariant,
  channelLabel,
  formatBytes,
  formatCount,
  formatPollMs,
  formatRateLimit,
  formatRateWindow,
  formatRetentionDays,
  roleBadgeVariant,
  roleLabel,
  type SettingsBadgeVariant,
} from "./format";
export { PolicyCard } from "./policy-card";
export { WorkspaceCard } from "./workspace-card";
export { InstancesCard } from "./instances-card";
export { NotificationsCard } from "./notifications-card";
export { LimitsCard } from "./limits-card";
export { SettingsErrorState, SettingsLoadingState } from "./settings-states";
export type {
  FetchSettingsResult,
  SettingsArtifactSettings,
  SettingsCaptureLimits,
  SettingsLoadErrorKind,
  SettingsLoadState,
  SettingsNotificationChannel,
  SettingsNotifications,
  SettingsPublishSettings,
  SettingsWorkspace,
  WorkspaceSettings,
} from "./types";
