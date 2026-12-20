/**
 * Presentation helpers for the instances screen (issue #107): canonical
 * lowercase status/type/health labels and DESIGN.md semantic badge variants.
 */
import { formatTimestamp } from "@/features/failures/format";
import { statusBadgeVariant } from "@/features/failures/list/status";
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
  return canonical(event.status) ?? "unknown";
}

export function lastEventTimestampLabel(
  event: InstanceLastEvent | null,
): string {
  return event === null ? "—" : formatTimestamp(event.createdAt);
}

export function lastEventBadgeVariant(
  event: InstanceLastEvent | null,
): InstanceBadgeVariant {
  return event === null ? "outline" : statusBadgeVariant(event.status);
}

/** Label for the instance type row; null deployment maps to `unknown`. */
export function instanceTypeSummary(item: InstanceItem): string {
  return deploymentTypeLabel(item.deploymentType);
}

export function scopeSummary(scopes: readonly string[]): string {
  return scopes.length === 0 ? "—" : scopes.join(", ");
}
