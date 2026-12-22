/**
 * Failure API use cases (issue #93): list filters, detail assembly with
 * deterministic fingerprints, idempotent dismissal, and guarded transitions
 * over an injected `FailureRepository`. Framework- and SQL-free.
 */
import { scrubEvidencePointers } from "../pipeline/evidence.js";
import { computeFailureFingerprint, extractLastNodeName, resolveErrorClass } from "./fingerprint.js";
import {
  evaluateTransition,
  normalizeListStatusFilter,
  normalizeStatus,
} from "./state-machine.js";
import {
  isFailureId,
  type FailureDetailData,
  type FailureDetailEntry,
  type FailureDetailOutcome,
  type FailureListEntry,
  type FailureListFilters,
  type FailureListOutcome,
  type FailureListRow,
  type FailureMutationOutcome,
  type FailureRepository,
  type FailureService,
  type FailureStatus,
  type StatusTransitionResult,
} from "./types.js";

const INSTANCE_KEYS = ["instance", "instance_id", "instanceId"] as const;
const WORKFLOW_KEYS = ["workflow", "workflow_id", "workflowId"] as const;
const FROM_KEYS = [
  "from",
  "since",
  "start",
  "after",
  "created_after",
  "date_from",
  "from_date",
  "fromDate",
  "start_date",
] as const;
const TO_KEYS = [
  "to",
  "until",
  "end",
  "before",
  "created_before",
  "date_to",
  "to_date",
  "toDate",
  "end_date",
] as const;
const TARGET_KEYS = [
  "status",
  "to",
  "target",
  "next_status",
  "nextStatus",
  "new_status",
  "newStatus",
  "to_status",
  "toStatus",
  "state",
] as const;

function firstQueryValue(
  query: Record<string, string | undefined>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = query[key];
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed !== "") return trimmed;
  }
  return null;
}

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseDateBound(
  value: string,
  bound: "from" | "to",
): string | null {
  const trimmed = value.trim();
  let date: Date;
  if (DATE_ONLY_PATTERN.test(trimmed)) {
    date = new Date(`${trimmed}T00:00:00.000Z`);
    if (bound === "to" && Number.isFinite(date.getTime())) {
      date.setUTCHours(23, 59, 59, 999);
    }
  } else {
    date = new Date(trimmed);
  }
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

type ListQueryNormalization =
  | { ok: true; empty: true }
  | { ok: true; empty: false; filters: FailureListFilters }
  | { ok: false };

function normalizeListQuery(
  query: Record<string, string | undefined>,
): ListQueryNormalization {
  let statuses: FailureStatus[] | null = null;
  const rawStatus = firstQueryValue(query, ["status"]);
  if (rawStatus !== null) {
    const normalized = normalizeListStatusFilter(rawStatus);
    if (normalized === null) return { ok: true, empty: true };
    statuses = normalized;
  }

  let instanceId: string | null = null;
  const rawInstance = firstQueryValue(query, INSTANCE_KEYS);
  if (rawInstance !== null) {
    if (!isFailureId(rawInstance)) return { ok: true, empty: true };
    instanceId = rawInstance;
  }

  const workflowId = firstQueryValue(query, WORKFLOW_KEYS);

  const rawFrom = firstQueryValue(query, FROM_KEYS);
  const rawTo = firstQueryValue(query, TO_KEYS);
  let from: string | null = null;
  let to: string | null = null;
  if (rawFrom !== null) {
    from = parseDateBound(rawFrom, "from");
    if (from === null) return { ok: false };
  }
  if (rawTo !== null) {
    to = parseDateBound(rawTo, "to");
    if (to === null) return { ok: false };
  }

  return {
    ok: true,
    empty: false,
    filters: { statuses, instanceId, workflowId, from, to },
  };
}

type TransitionBodyNormalization =
  | { ok: true; to: string; stage: string | null }
  | { ok: false };

function normalizeTransitionBody(
  body: Record<string, unknown>,
): TransitionBodyNormalization {
  let rawTarget: unknown;
  let foundTarget = false;
  for (const key of TARGET_KEYS) {
    if (!(key in body) || body[key] === undefined) continue;
    rawTarget = body[key];
    foundTarget = true;
    break;
  }
  if (!foundTarget || typeof rawTarget !== "string") return { ok: false };
  const to = rawTarget.trim();
  if (to === "") return { ok: false };

  let stage: string | null = null;
  if ("stage" in body && body.stage !== undefined && body.stage !== null) {
    if (typeof body.stage !== "string") return { ok: false };
    const trimmed = body.stage.trim();
    stage = trimmed === "" ? null : trimmed;
  }
  return { ok: true, to, stage };
}

function enrichListRow(row: FailureListRow): FailureListEntry {
  const { latestDiagnosisClass, ...failure } = row;
  const fingerprint = computeFailureFingerprint({
    workflowId: failure.workflowId,
    lastNode: extractLastNodeName(failure.timeline, failure.payload),
    errorClass: resolveErrorClass(
      latestDiagnosisClass,
      failure.payload,
      failure.errorMessage,
    ),
  });
  return { failure, fingerprint };
}

function enrichDetail(data: FailureDetailData): FailureDetailEntry {
  const { diagnosis, patches, replays, auditEvents, traces, ...failure } = data;
  const scrubbedDiagnosis =
    diagnosis === null
      ? null
      : diagnosis.evidence === undefined
        ? diagnosis
        : { ...diagnosis, evidence: scrubEvidencePointers(diagnosis.evidence) };
  const fingerprint = computeFailureFingerprint({
    workflowId: failure.workflowId,
    lastNode: extractLastNodeName(failure.timeline, failure.payload),
    errorClass: resolveErrorClass(
      diagnosis?.failureClass ?? null,
      failure.payload,
      failure.errorMessage,
    ),
  });
  return {
    failure,
    fingerprint,
    diagnosis: scrubbedDiagnosis,
    patches,
    replays,
    auditEvents,
    traces: traces ?? [],
  };
}

function mutationOutcome(
  result: StatusTransitionResult,
  to: string,
): FailureMutationOutcome {
  if (result.status === "not_found") return { ok: false, error: "not_found" };
  if (result.status === "stale") {
    return {
      ok: false,
      error: "conflict",
      code: "invalid_transition",
      from: result.currentStatus,
      to,
    };
  }
  return { ok: true, failure: enrichDetail(result.failure) };
}

export interface FailureServiceOptions {
  repository: FailureRepository;
}

export function createFailureService(
  options: FailureServiceOptions,
): FailureService {
  const { repository } = options;

  return {
    async list(tenantId, query = {}): Promise<FailureListOutcome> {
      const normalized = normalizeListQuery(query);
      if (!normalized.ok) return { ok: false, error: "invalid_request" };
      if (normalized.empty) return { ok: true, failures: [] };
      const rows = await repository.list(tenantId, normalized.filters);
      return { ok: true, failures: rows.map(enrichListRow) };
    },

    async detail(tenantId, failureId): Promise<FailureDetailOutcome> {
      if (!isFailureId(failureId)) return { ok: false, error: "not_found" };
      const data = await repository.findDetail(tenantId, failureId);
      if (data === null) return { ok: false, error: "not_found" };
      return { ok: true, failure: enrichDetail(data) };
    },

    async dismiss(tenantId, failureId): Promise<FailureMutationOutcome> {
      if (!isFailureId(failureId)) return { ok: false, error: "not_found" };
      const current = await repository.findDetail(tenantId, failureId);
      if (current === null) return { ok: false, error: "not_found" };
      if (normalizeStatus(current.status) === "dismissed") {
        return { ok: true, failure: enrichDetail(current) };
      }
      const evaluation = evaluateTransition(current.status, "dismissed", "api");
      if (!evaluation.ok) {
        return {
          ok: false,
          error: "conflict",
          code: evaluation.code,
          from: evaluation.from,
          to: evaluation.to,
        };
      }
      const result = await repository.applyStatusTransition({
        tenantId,
        failureId,
        expectedStatus: current.status,
        nextStatus: evaluation.to,
        stage: evaluation.stage,
      });
      return mutationOutcome(result, evaluation.to);
    },

    async transition(tenantId, failureId, body): Promise<FailureMutationOutcome> {
      if (!isFailureId(failureId)) return { ok: false, error: "not_found" };
      const normalized = normalizeTransitionBody(body);
      if (!normalized.ok) return { ok: false, error: "invalid_request" };
      const current = await repository.findDetail(tenantId, failureId);
      if (current === null) return { ok: false, error: "not_found" };
      const evaluation = evaluateTransition(
        current.status,
        normalized.to,
        normalized.stage,
      );
      if (!evaluation.ok) {
        return {
          ok: false,
          error: "conflict",
          code: evaluation.code,
          from: evaluation.from,
          to: evaluation.to,
        };
      }
      const result = await repository.applyStatusTransition({
        tenantId,
        failureId,
        expectedStatus: current.status,
        nextStatus: evaluation.to,
        stage: evaluation.stage,
      });
      return mutationOutcome(result, evaluation.to);
    },
  };
}
