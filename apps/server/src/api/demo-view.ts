/**
 * Public demo projections (issue #109): explicit snake_case wire shapes for
 * `/api/demo` and `/api/demo/failures/:id`. Only safe failure fields leave the
 * server — no tenant id, artifact keys, audit events, LLM traces, or raw
 * payload/publish metadata.
 */
import type { FailureDetailEntry, FailureListEntry } from "../failures/index.js";
import type { DemoOverviewOutcome } from "../demo/types.js";
import {
  serializeDiagnosis,
  serializeFailure,
  serializePatch,
} from "./failures.js";
import { serializeReplay } from "./replay-view.js";

type JsonRecord = Record<string, unknown>;

const PATCH_OMIT_KEYS = [
  "tenant_id",
  "snapshot_artifact_key",
  "snapshot_version_id",
  "published_version_id",
  "published_at",
  "rolled_back_at",
  "restored_version_id",
] as const;

const REPLAY_OMIT_KEYS = [
  "tenant_id",
  "logs_object_key",
  "result",
] as const;

const DIAGNOSIS_OMIT_KEYS = ["tenant_id", "failure_id"] as const;

function omitKeys(record: JsonRecord, keys: readonly string[]): JsonRecord {
  const projected: JsonRecord = {};
  for (const [key, value] of Object.entries(record)) {
    if (!keys.includes(key)) projected[key] = value;
  }
  return projected;
}

export interface DemoFailureSummaryView {
  id: string;
  status: string;
  instance_id: string | null;
  workflow_id: string | null;
  execution_id: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  fingerprint: string;
}

export interface DemoOverviewView {
  ok: true;
  tenant: { slug: string; name: string };
  failures: DemoFailureSummaryView[];
}

function summaryFor(entry: FailureListEntry): DemoFailureSummaryView {
  const failure = entry.failure;
  return {
    id: failure.id,
    status: failure.status,
    instance_id: failure.instanceId,
    workflow_id: failure.workflowId,
    execution_id: failure.executionId,
    error_message: failure.errorMessage,
    created_at: failure.createdAt,
    updated_at: failure.updatedAt,
    fingerprint: entry.fingerprint,
  };
}

export function serializeDemoOverview(
  outcome: Extract<DemoOverviewOutcome, { ok: true }>,
): DemoOverviewView {
  return {
    ok: true,
    tenant: {
      slug: outcome.tenant.slug,
      name: outcome.tenant.name,
    },
    failures: outcome.failures.map(summaryFor),
  };
}

export function serializeDemoFailureDetail(
  entry: FailureDetailEntry,
): JsonRecord {
  const base = serializeFailure(entry.failure);
  return {
    ok: true,
    id: base.id,
    instance_id: base.instance_id,
    workflow_id: base.workflow_id,
    execution_id: base.execution_id,
    status: base.status,
    error_message: base.error_message,
    patch_refusal_reason: base.patch_refusal_reason,
    refusal_reason: base.refusal_reason,
    verified_at: base.verified_at,
    verified_execution_id: base.verified_execution_id,
    mttr_ms: base.mttr_ms,
    mttr_seconds: base.mttr_seconds,
    created_at: base.created_at,
    updated_at: base.updated_at,
    fingerprint: entry.fingerprint,
    timeline: base.timeline,
    diagnosis:
      entry.diagnosis === null
        ? null
        : omitKeys(serializeDiagnosis(entry.diagnosis), DIAGNOSIS_OMIT_KEYS),
    patches: entry.patches.map((patch) =>
      omitKeys(serializePatch(patch), PATCH_OMIT_KEYS),
    ),
    replays: entry.replays.map((replay) =>
      omitKeys(serializeReplay(replay), REPLAY_OMIT_KEYS),
    ),
  };
}
