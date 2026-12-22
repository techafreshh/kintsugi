/**
 * Workspace settings use case (issue #351): capture effective env-driven
 * capture, artifact-retention, and publish-poll limits once at composition
 * time and combine them with the authenticated workspace identity. No
 * filesystem, database, or secret env values are exposed.
 */
import { resolveRetentionDays } from "../artifacts/config.js";
import { loadHookCaptureSettings } from "../capture/config.js";
import { loadPublishPollSettings } from "../publish/config.js";
import type { AuthContext } from "../auth/service.js";
import type {
  SettingsEnv,
  SettingsService,
  SettingsServiceOptions,
  SettingsSnapshot,
} from "./types.js";

export function createSettingsService(
  options: SettingsServiceOptions = {},
): SettingsService {
  const env = options.env ?? process.env;
  const capture = loadHookCaptureSettings(env);
  const retentionDays = resolveRetentionDays(env);
  const publish = loadPublishPollSettings(env);

  return {
    snapshot(auth: AuthContext): SettingsSnapshot {
      return {
        workspace: {
          tenantId: auth.tenantId,
          userId: auth.userId,
          role: auth.role,
        },
        capture: {
          maxPayloadBytes: capture.maxPayloadBytes,
          rateLimit: capture.rateLimit,
          rateWindowMs: capture.rateWindowMs,
        },
        artifacts: {
          retentionDays,
        },
        publish: {
          pollIntervalMs: publish.pollIntervalMs,
          pollTimeoutMs: publish.pollTimeoutMs,
        },
        notifications: {
          auditLogEnabled: true,
          channels: [],
        },
      };
    },
  };
}
