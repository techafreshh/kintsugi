/**
 * Workflow snapshot artifact helpers (issue #101): deterministic tenant-
 * prefixed snapshot id/key, redacted snapshot document construction, and
 * tolerant snapshot reads for rollback.
 */
import { buildArtifactKey } from "../artifacts/keys.js";
import { redactJson } from "../security/redact.js";
import {
  extractSnapshotVersionId,
  extractWorkflowFromDocument,
  looksLikeWorkflow,
  parseMaybeJson,
} from "../publish/workflow.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function snapshotArtifactId(patchId: string): string {
  return `snapshot-${patchId}`;
}

export function snapshotArtifactKey(tenantId: string, patchId: string): string {
  return buildArtifactKey(tenantId, snapshotArtifactId(patchId));
}

export interface BuildSnapshotInput {
  tenantId: string;
  patchId: string;
  failureId: string | null;
  workflowId: string | null;
  instanceId: string | null;
  workflow: unknown;
  versionId: string | null;
  capturedAt: string;
}

export function buildSnapshotDocument(input: BuildSnapshotInput): UnknownRecord {
  const workflow = redactJson(input.workflow);
  return {
    kind: "workflow_snapshot",
    version: 1,
    snapshot: true,
    tenant_id: input.tenantId,
    patch_id: input.patchId,
    failure_id: input.failureId,
    workflow_id: input.workflowId,
    instance_id: input.instanceId,
    version_id: input.versionId,
    versionId: input.versionId,
    snapshot_version_id: input.versionId,
    captured_at: input.capturedAt,
    created_at: input.capturedAt,
    workflow,
    snapshot_data: {
      workflow,
      version_id: input.versionId,
      captured_at: input.capturedAt,
    },
  };
}

export interface ExtractedSnapshot {
  workflow: UnknownRecord | null;
  versionId: string | null;
}

export function extractSnapshotDocument(document: unknown): ExtractedSnapshot {
  const parsed = parseMaybeJson(document);
  if (!isRecord(parsed)) return { workflow: null, versionId: null };
  const versionId = extractSnapshotVersionId(parsed);
  let workflow: UnknownRecord | null = null;
  if (looksLikeWorkflow(parsed)) {
    workflow = parsed;
  } else if (looksLikeWorkflow(parsed.workflow)) {
    workflow = parsed.workflow as UnknownRecord;
  } else if (isRecord(parsed.snapshot) && looksLikeWorkflow(parsed.snapshot.workflow)) {
    workflow = parsed.snapshot.workflow as UnknownRecord;
  } else if (isRecord(parsed.snapshot_data) && looksLikeWorkflow(parsed.snapshot_data.workflow)) {
    workflow = parsed.snapshot_data.workflow as UnknownRecord;
  } else if (looksLikeWorkflow(parsed.snapshot)) {
    workflow = parsed.snapshot as UnknownRecord;
  } else {
    workflow = extractWorkflowFromDocument(parsed);
  }
  return { workflow, versionId };
}
