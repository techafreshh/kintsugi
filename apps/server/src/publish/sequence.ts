/**
 * Publish sequencing (issue #101): safe approve publish (PUT with
 * publishIfActive=false -> POST publish with new versionId -> publication
 * status check) and snapshot-backed rollback republish with version fallback.
 */
import {
  buildConflictMessage,
  isConflictStatus,
  isVersionNotFoundError,
  publicationStatusConflict,
  publishErrorStatus,
  toPublishConflict,
  toPublishUpstreamError,
} from "./errors.js";
import type {
  ApprovePublishInput,
  ApprovePublishResult,
  PublishClient,
  PublishConflictOutcome,
  PublishOperation,
  PublishSequenceOptions,
  PublishUpstreamOutcome,
  RollbackPublishInput,
  RollbackPublishResult,
} from "./types.js";
import {
  buildWritableWorkflowPayload,
  extractWorkflowFromDocument,
  extractWorkflowVersionId,
} from "./workflow.js";

type UnknownRecord = Record<string, unknown>;

const DEFAULT_POLL_INTERVAL_MS = 100;
const DEFAULT_MAX_POLLS = 10;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function nowIso(now: (() => Date | string) | undefined): string {
  const value = (now ?? (() => new Date()))();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toISOString()
    : new Date().toISOString();
}

function errorToOutcome(
  error: unknown,
  operation: PublishOperation,
): PublishConflictOutcome | PublishUpstreamOutcome {
  return isConflictStatus(error)
    ? toPublishConflict(error, operation)
    : toPublishUpstreamError(error, operation);
}

function statusFrom(value: unknown): string {
  if (!isRecord(value)) return "unknown";
  return typeof value.status === "string"
    ? value.status.trim().toLowerCase()
    : "unknown";
}

interface PublicationCheck {
  ok: true;
  status: string;
  versionId: string | null;
}
type PublicationCheckOutcome =
  | PublicationCheck
  | PublishConflictOutcome
  | PublishUpstreamOutcome;

async function checkPublicationStatus(
  client: PublishClient,
  workflowId: string,
  fallbackVersionId: string | null,
  options: PublishSequenceOptions,
): Promise<PublicationCheckOutcome> {
  if (typeof client.getPublicationStatus !== "function") {
    return { ok: true, status: "unknown", versionId: fallbackVersionId };
  }
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const maxPolls = Math.max(1, options.maxPolls ?? DEFAULT_MAX_POLLS);
  let last: unknown = null;
  for (let poll = 0; poll < maxPolls; poll += 1) {
    try {
      last = await client.getPublicationStatus(workflowId);
    } catch (error) {
      const status = publishErrorStatus(error);
      if (status === 404 || status === 405) {
        return { ok: true, status: "unknown", versionId: fallbackVersionId };
      }
      return errorToOutcome(error, "publication_status");
    }
    const status = statusFrom(last);
    if (status === "in_progress") {
      if (poll < maxPolls - 1) {
        await sleep(pollIntervalMs);
        continue;
      }
      return {
        status: "conflict",
        httpStatus: 409,
        operation: "publication_status",
        message: "n8n publication is still in progress after polling (reason: publication_in_progress)",
        reason: "publication_in_progress",
        detail: "publication still in progress",
        n8nStatus: 409,
      };
    }
    if (status === "failed" || status === "partial" || status === "not_published") {
      return publicationStatusConflict(status, isRecord(last) ? last : {});
    }
    const record = isRecord(last) ? last : {};
    const versionId =
      (typeof record.versionId === "string" && record.versionId.trim() !== ""
        ? record.versionId
        : null) ??
      (typeof record.liveVersionId === "string" && record.liveVersionId.trim() !== ""
        ? record.liveVersionId
        : null) ??
      fallbackVersionId;
    return { ok: true, status: status === "unknown" ? "unknown" : status, versionId };
  }
  return { ok: true, status: "unknown", versionId: fallbackVersionId };
}

async function resolveVersionFromWorkflow(
  client: PublishClient,
  workflowId: string,
): Promise<string | null> {
  try {
    return extractWorkflowVersionId(await client.getWorkflow(workflowId));
  } catch {
    return null;
  }
}

export async function runApprovePublish(
  input: ApprovePublishInput,
): Promise<ApprovePublishResult> {
  const { client, workflowId } = input;
  const payload = buildWritableWorkflowPayload(
    input.patchedWorkflow,
    input.liveWorkflow,
  );
  let updated: unknown;
  try {
    updated = await client.updateWorkflow(workflowId, payload, {
      publishIfActive: false,
      idempotencyKey:
        input.idempotencyKey === undefined
          ? undefined
          : `${input.idempotencyKey}:update`,
    });
  } catch (error) {
    return errorToOutcome(error, "update_workflow");
  }
  let versionId = extractWorkflowVersionId(updated);
  if (versionId === null) {
    versionId = await resolveVersionFromWorkflow(client, workflowId);
  }
  if (versionId === null) {
    return {
      status: "upstream_error",
      httpStatus: null,
      operation: "update_workflow",
      message: "n8n did not return a workflow versionId after update",
      reason: null,
      detail: null,
    };
  }
  let published: unknown;
  try {
    published = await client.publishWorkflow(
      workflowId,
      { versionId },
      {
        idempotencyKey:
          input.idempotencyKey === undefined
            ? undefined
            : `${input.idempotencyKey}:publish`,
      },
    );
  } catch (error) {
    return errorToOutcome(error, "publish_workflow");
  }
  const publishedVersionId =
    extractWorkflowVersionId(published) ?? versionId;
  const publication = await checkPublicationStatus(
    client,
    workflowId,
    publishedVersionId,
    input,
  );
  if (!("ok" in publication)) return publication;
  const checked = publication;
  return {
    status: "published",
    workflowId,
    versionId,
    publishedVersionId: checked.versionId ?? publishedVersionId,
    publishedAt: nowIso(input.now),
    publicationStatus: checked.status,
  };
}

async function publishVersion(
  client: PublishClient,
  workflowId: string,
  versionId: string,
  idempotencyKey?: string,
): Promise<
  | { ok: true; result: unknown }
  | { ok: false; error: unknown }
> {
  try {
    const result = await client.publishWorkflow(
      workflowId,
      { versionId },
      { idempotencyKey },
    );
    return { ok: true, result };
  } catch (error) {
    return { ok: false, error };
  }
}

function snapshotVersionUnavailable(message: string): PublishUpstreamOutcome {
  return {
    status: "upstream_error",
    httpStatus: 502,
    operation: "publish_workflow",
    message: `snapshot_version_unavailable: ${message}`,
    reason: "snapshot_version_unavailable",
    detail: message,
  };
}

async function resolveVersionWorkflow(
  client: PublishClient,
  workflowId: string,
  versionId: string,
): Promise<UnknownRecord | null> {
  if (typeof client.getWorkflowVersion !== "function") return null;
  try {
    const version = await client.getWorkflowVersion(workflowId, versionId);
    const workflow = extractWorkflowFromDocument(version);
    if (workflow === null) return null;
    const sanitized: UnknownRecord = { ...workflow };
    // Version responses carry a nullable name; let the live workflow fill it.
    if (sanitized.name === null) delete sanitized.name;
    return sanitized;
  } catch {
    return null;
  }
}

export async function runRollbackPublish(
  input: RollbackPublishInput,
): Promise<RollbackPublishResult> {
  const { client, workflowId } = input;
  const snapshotVersionId =
    typeof input.snapshotVersionId === "string" &&
    input.snapshotVersionId.trim() !== ""
      ? input.snapshotVersionId.trim()
      : null;
  const key = (suffix: string): string | undefined =>
    input.idempotencyKey === undefined
      ? undefined
      : `${input.idempotencyKey}:${suffix}`;
  let published: { ok: true; result: unknown } | null = null;
  let candidate: string | null = null;

  // Publishing the stored snapshot version republishes the exact original
  // workflow (including credentials) without rewriting node parameters.
  if (snapshotVersionId !== null) {
    const direct = await publishVersion(
      client,
      workflowId,
      snapshotVersionId,
      key("publish"),
    );
    if (direct.ok) {
      published = direct;
      candidate = snapshotVersionId;
    } else if (!isVersionNotFoundError(direct.error)) {
      // Conflicts and transient upstream failures must not silently switch
      // rollback into a workflow rewrite.
      return errorToOutcome(direct.error, "publish_workflow");
    }
  }

  if (published === null) {
    // The stored snapshot artifact is redacted, so it must never be PUT back.
    // Only a version body fetched unredacted from n8n may be restored via PUT.
    if (snapshotVersionId === null) {
      return snapshotVersionUnavailable(
        "rollback requires a stored snapshot version id; the redacted snapshot artifact cannot be written back",
      );
    }
    const versionWorkflow = await resolveVersionWorkflow(
      client,
      workflowId,
      snapshotVersionId,
    );
    if (versionWorkflow === null) {
      return snapshotVersionUnavailable(
        `snapshot version ${snapshotVersionId} could not be fetched unredacted from n8n`,
      );
    }
    const payload = buildWritableWorkflowPayload(
      versionWorkflow,
      input.liveWorkflow,
    );
    let updated: unknown;
    try {
      updated = await client.updateWorkflow(workflowId, payload, {
        publishIfActive: false,
        idempotencyKey: key("update"),
      });
    } catch (error) {
      return errorToOutcome(error, "update_workflow");
    }
    let putVersionId = extractWorkflowVersionId(updated);
    if (putVersionId === null) {
      putVersionId = await resolveVersionFromWorkflow(client, workflowId);
    }
    if (putVersionId === null) {
      return snapshotVersionUnavailable(
        `n8n did not return a versionId while restoring snapshot version ${snapshotVersionId}`,
      );
    }
    const fallbackPublish = await publishVersion(
      client,
      workflowId,
      putVersionId,
      key("publish-fallback"),
    );
    if (!fallbackPublish.ok) {
      return errorToOutcome(fallbackPublish.error, "publish_workflow");
    }
    published = fallbackPublish;
    candidate = putVersionId;
  }
  const publishedVersionId =
    extractWorkflowVersionId(published.result) ?? candidate ?? snapshotVersionId;
  const publication = await checkPublicationStatus(
    client,
    workflowId,
    publishedVersionId,
    input,
  );
  if (!("ok" in publication)) return publication;
  const checked = publication;
  return {
    status: "rolled_back",
    workflowId,
    restoredVersionId: candidate,
    publishedVersionId: checked.versionId ?? publishedVersionId,
    rolledBackAt: nowIso(input.now),
    publicationStatus: checked.status,
  };
}

export { buildConflictMessage };
