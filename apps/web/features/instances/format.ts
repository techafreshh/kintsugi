/**
 * Presentation helpers for the instances screen (issue #107): canonical
 * lowercase status/type/health labels and DESIGN.md semantic badge variants.
 */
import { isLegacyPlaceholderScopes } from "@kintsugi/shared";
import { formatTimestamp } from "@/features/failures/format";
import {
  failureStatusBadgeVariant,
  failureStatusLabel,
} from "@/features/failures/list/status";
import type { InstanceItem, InstanceLastEvent } from "./types.js";

export type InstanceBadgeVariant =
  | "default"
  | "destructive"
  | "error"
  | "info"
  | "outline"
  | "secondary"
  | "success"
  | "warning";

function canonical(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

/** Raw canonical lowercase status (`active`, `disconnected`, ...). */
export function statusLabel(status: string): string {
  return canonical(status) ?? "unknown";
}

export function healthLabel(healthStatus: string | null): string {
  return canonical(healthStatus) ?? "unknown";
}

export function deploymentTypeLabel(deploymentType: string | null): string {
  return canonical(deploymentType) ?? "unknown";
}

export function statusBadgeVariantFor(status: string): InstanceBadgeVariant {
  const key = canonical(status);
  if (key === "active") return "success";
  if (key === "disconnected") return "secondary";
  return "outline";
}

export function healthBadgeVariant(
  healthStatus: string | null,
): InstanceBadgeVariant {
  const key = canonical(healthStatus);
  if (key === "healthy") return "success";
  if (key === "unreachable") return "error";
  return "outline";
}

export function deploymentBadgeVariant(
  deploymentType: string | null,
): InstanceBadgeVariant {
  const key = canonical(deploymentType);
  if (key === "cloud") return "info";
  return "outline";
}

export function lastCheckedLabel(value: string | null): string {
  return formatTimestamp(value);
}

export function lastEventStatusLabel(
  event: InstanceLastEvent | null,
): string {
  if (event === null) return "—";
  return failureStatusLabel(event.status);
}

export function lastEventTimestampLabel(
  event: InstanceLastEvent | null,
): string {
  return event === null ? "—" : formatTimestamp(event.createdAt);
}

export function lastEventBadgeVariant(
  event: InstanceLastEvent | null,
): InstanceBadgeVariant {
  return event === null ? "outline" : failureStatusBadgeVariant(event.status);
}

/** Label for the instance type row; null deployment maps to `unknown`. */
export function instanceTypeSummary(item: InstanceItem): string {
  return deploymentTypeLabel(item.deploymentType);
}

export function scopeSummary(scopes: readonly string[]): string {
  return scopes.length === 0 ? "—" : scopes.join(", ");
}

export type ScopeState = "recorded" | "empty" | "full_access";

export interface ScopeWarning {
  state: Exclude<ScopeState, "recorded">;
  title: string;
  description: string;
}

const FULL_ACCESS_SCOPES = new Set([
  "*",
  "all",
  "full-access",
  "full_access",
  "fullaccess",
  "unrestricted",
]);

function normalizedScopes(scopes: readonly string[]): string[] {
  return scopes
    .map((scope) => scope.trim())
    .filter((scope) => scope !== "");
}

/**
 * Classifies recorded scopes for the instances screen: any wildcard or
 * full-access token marks the key unrestricted, while a blank set means
 * scopes were never captured (legacy instance or unexposed full-access key).
 */
export function scopeState(scopes: readonly string[]): ScopeState {
  const normalized = normalizedScopes(scopes);
  if (normalized.length === 0) return "empty";
  if (isLegacyPlaceholderScopes(normalized)) return "empty";
  if (
    normalized.some((scope) => FULL_ACCESS_SCOPES.has(scope.toLowerCase()))
  ) {
    return "full_access";
  }
  return "recorded";
}

export function scopeWarning(
  scopes: readonly string[],
): ScopeWarning | null {
  const state = scopeState(scopes);
  if (state === "empty") {
    return {
      state,
      title: "No scopes recorded",
      description:
        "This may be an older instance with no recorded scopes, or it uses a full-access API key. Record a scoped n8n API key so the instance permissions are visible.",
    };
  }
  if (state === "full_access") {
    return {
      state,
      title: "Full-access API key",
      description:
        "This instance uses a full-access API key. Replace it with a least-privilege scoped n8n API key so it only has the permissions it needs.",
    };
  }
  return null;
}

export function scopeBadgeLabel(scopes: readonly string[]): string {
  const state = scopeState(scopes);
  if (state === "empty") return "No scopes recorded";
  if (state === "full_access") return "Full-access API key";
  return "Scopes recorded";
}
