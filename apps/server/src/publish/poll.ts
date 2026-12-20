/**
 * Publication-status polling (issue #101): bounded wait for n8n post-publish
 * trigger activation. Still-`in_progress` after the budget and unreadable
 * status endpoints degrade to a successful outcome so an accepted publish is
 * never reported as an n8n conflict; definitive failed statuses stay 409.
 */
import {
  DEFAULT_PUBLISH_POLL_INTERVAL_MS,
  DEFAULT_PUBLISH_POLL_TIMEOUT_MS,
} from "./config.js";
import {
  publicationStatusConflict,
  publishErrorStatus,
} from "./errors.js";
import type {
  PublishClient,
  PublishConflictOutcome,
  PublishSequenceOptions,
} from "./types.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function positiveNumber(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function statusFrom(value: unknown): string {
  if (!isRecord(value)) return "unknown";
  return typeof value.status === "string"
    ? value.status.trim().toLowerCase()
    : "unknown";
}

export interface PublicationCheck {
  ok: true;
  status: string;
  versionId: string | null;
}

export type PublicationCheckOutcome = PublicationCheck | PublishConflictOutcome;

export async function checkPublicationStatus(
  client: PublishClient,
  workflowId: string,
  fallbackVersionId: string | null,
  options: PublishSequenceOptions,
): Promise<PublicationCheckOutcome> {
  if (typeof client.getPublicationStatus !== "function") {
    return { ok: true, status: "unknown", versionId: fallbackVersionId };
  }
  const sleep = options.sleep ?? defaultSleep;
  const pollIntervalMs = positiveNumber(
    options.pollIntervalMs,
    DEFAULT_PUBLISH_POLL_INTERVAL_MS,
  );
  const pollTimeoutMs = positiveNumber(
    options.pollTimeoutMs,
    DEFAULT_PUBLISH_POLL_TIMEOUT_MS,
  );
  const maxPolls = Math.max(
    1,
    options.maxPolls ?? Math.ceil(pollTimeoutMs / pollIntervalMs),
  );

  for (let poll = 0; poll < maxPolls; poll += 1) {
    let last: unknown;
    try {
      last = await client.getPublicationStatus(workflowId);
    } catch (error) {
      const status = publishErrorStatus(error);
      if (status === 404 || status === 405) {
        return { ok: true, status: "unknown", versionId: fallbackVersionId };
      }
      if (poll < maxPolls - 1) {
        await sleep(pollIntervalMs);
        continue;
      }
      return { ok: true, status: "unknown", versionId: fallbackVersionId };
    }
    const status = statusFrom(last);
    if (status === "in_progress") {
      if (poll < maxPolls - 1) {
        await sleep(pollIntervalMs);
        continue;
      }
      return { ok: true, status: "in_progress", versionId: fallbackVersionId };
    }
    if (
      status === "failed" ||
      status === "partial" ||
      status === "not_published"
    ) {
      return publicationStatusConflict(status, isRecord(last) ? last : {});
    }
    const record = isRecord(last) ? last : {};
    const versionId =
      (typeof record.versionId === "string" && record.versionId.trim() !== ""
        ? record.versionId
        : null) ??
      (typeof record.liveVersionId === "string" &&
      record.liveVersionId.trim() !== ""
        ? record.liveVersionId
        : null) ??
      fallbackVersionId;
    return {
      ok: true,
      status: status === "unknown" ? "unknown" : status,
      versionId,
    };
  }
  return { ok: true, status: "unknown", versionId: fallbackVersionId };
}
