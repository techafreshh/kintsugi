/**
 * Workspace settings domain contracts (issue #351): read-only effective
 * server limits and workspace identity returned by `GET /api/settings`.
 * No SQL, HTTP, or framework imports.
 */
import type { AuthContext } from "../auth/service.js";

export interface SettingsCaptureLimits {
  maxPayloadBytes: number;
  rateLimit: number;
  rateWindowMs: number;
}

export interface SettingsArtifactLimits {
  retentionDays: number;
}

export interface SettingsPublishLimits {
  pollIntervalMs: number;
  pollTimeoutMs: number;
}

export interface SettingsNotifications {
  auditLogEnabled: boolean;
  channels: string[];
}

export interface SettingsSnapshot {
  workspace: {
    tenantId: string;
    userId: string;
    role: string;
  };
  capture: SettingsCaptureLimits;
  artifacts: SettingsArtifactLimits;
  publish: SettingsPublishLimits;
  notifications: SettingsNotifications;
}

export type SettingsEnv = Record<string, string | undefined>;

export interface SettingsService {
  snapshot(auth: AuthContext): SettingsSnapshot;
}

export interface SettingsServiceOptions {
  env?: SettingsEnv;
}
