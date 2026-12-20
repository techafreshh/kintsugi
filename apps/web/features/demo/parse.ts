/**
 * Tolerant normalization of public demo payloads (issue #109): overview
 * summaries accept snake/camel aliases and drop malformed entries; detail
 * payloads reuse the failure-detail parser directly.
 */
import { parseFailureDetail } from "@/features/failures/detail/parse";
import {
  firstString,
  isRecord,
  stringFrom,
} from "@/features/failures/detail/parse-values";
import type {
  DemoDetail,
  DemoFailureListItem,
  DemoOverview,
  DemoTenant,
} from "./types.js";

function parseTenant(value: unknown): DemoTenant {
  if (!isRecord(value)) return { slug: "demo", name: "Demo workspace" };
  return {
    slug: firstString(value, ["slug", "tenant_slug", "tenantSlug"]) ?? "demo",
    name:
      firstString(value, ["name", "tenant_name", "tenantName"]) ??
      "Demo workspace",
  };
}

function parseFailureSummary(value: unknown): DemoFailureListItem | null {
  if (!isRecord(value)) return null;
  const id = firstString(value, ["id", "failure_id", "failureId"]);
  if (id === null) return null;
  return {
    id,
    status: firstString(value, ["status"]) ?? "unknown",
    instanceId: stringFrom([value], ["instance_id", "instanceId"]),
    workflowId: stringFrom([value], ["workflow_id", "workflowId"]),
    executionId: stringFrom([value], ["execution_id", "executionId"]),
    errorMessage: stringFrom([value], ["error_message", "errorMessage"]),
    createdAt: stringFrom([value], ["created_at", "createdAt"]),
    updatedAt: stringFrom([value], ["updated_at", "updatedAt"]),
    fingerprint: firstString(value, ["fingerprint"]) ?? "",
  };
}

/** Parses `/api/demo` payloads; returns null when the failures array is absent. */
export function parseDemoOverviewPayload(value: unknown): DemoOverview | null {
  if (!isRecord(value)) return null;
  if (!Array.isArray(value.failures)) return null;
  const failures: DemoFailureListItem[] = [];
  for (const entry of value.failures) {
    const parsed = parseFailureSummary(entry);
    if (parsed !== null) failures.push(parsed);
  }
  return {
    tenant: parseTenant(isRecord(value.tenant) ? value.tenant : value),
    failures,
  };
}

/** Parses `/api/demo/failures/:id` payloads with the shared detail parser. */
export function parseDemoDetailPayload(value: unknown): DemoDetail | null {
  return parseFailureDetail(value);
}
