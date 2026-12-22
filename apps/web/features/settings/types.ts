/**
 * View-model contracts for the workspace settings screen (issue #351).
 * Server payloads are normalized by `parse.ts` before reaching components.
 */

export interface SettingsWorkspace {
  tenantId: string;
  userId: string;
  role: string;
}

export interface SettingsCaptureLimits {
  maxPayloadBytes: number;
  rateLimit: number;
  rateWindowMs: number;
}

export interface SettingsArtifactSettings {
  retentionDays: number;
}

export interface SettingsPublishSettings {
  pollIntervalMs: number;
  pollTimeoutMs: number;
}

export interface SettingsNotificationChannel {
  name: string;
  enabled: boolean;
}

export interface SettingsNotifications {
  auditLogEnabled: boolean;
  channels: SettingsNotificationChannel[];
}

export interface WorkspaceSettings {
  workspace: SettingsWorkspace;
  capture: SettingsCaptureLimits;
  artifacts: SettingsArtifactSettings;
  publish: SettingsPublishSettings;
  notifications: SettingsNotifications;
}

export type SettingsLoadErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "server"
  | "malformed";

export type FetchSettingsResult =
  | { ok: true; settings: WorkspaceSettings }
  | { ok: false; error: SettingsLoadErrorKind; message: string };

export type SettingsLoadState =
  | { status: "loading" }
  | { status: "ready"; settings: WorkspaceSettings }
  | { status: "error"; message: string };
