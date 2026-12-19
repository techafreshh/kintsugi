/**
 * Deterministic failure fingerprinting (issue #93): SHA-256 over workflow id,
 * last executed node, and normalized error class. Pure domain helpers; no
 * database or framework dependencies.
 */
import { createHash } from "node:crypto";
import type { TimelineNode } from "../pipeline/timeline.js";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

/** Lowercases and strips non-alphanumerics so error-class spellings match. */
export function normalizeErrorClass(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Finds the last executed timeline node, falling back to payload metadata. */
export function extractLastNodeName(
  timeline: TimelineNode[] | null | undefined,
  payload?: unknown,
): string | null {
  if (Array.isArray(timeline)) {
    for (let index = timeline.length - 1; index >= 0; index -= 1) {
      const node = timeline[index];
      if (node === undefined) continue;
      if (node.status === "not_run") continue;
      const name = nonEmptyString(node.name);
      if (name !== null) return name;
    }
    for (let index = timeline.length - 1; index >= 0; index -= 1) {
      const node = timeline[index];
      if (node === undefined) continue;
      const name = nonEmptyString(node.name);
      if (name !== null) return name;
    }
  }
  if (isRecord(payload)) {
    for (const key of [
      "lastNodeExecuted",
      "last_node_executed",
      "lastNode",
      "last_node",
    ]) {
      const value = nonEmptyString(payload[key]);
      if (value !== null) return value;
    }
  }
  return null;
}

function firstString(record: UnknownRecord, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = nonEmptyString(record[key]);
    if (value !== null) return value;
  }
  return null;
}

/** Extracts an error-class field from the capture payload when present. */
export function extractPayloadErrorClass(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  const direct = firstString(payload, [
    "failure_class",
    "failureClass",
    "error_class",
    "errorClass",
    "error_class_name",
    "errorClassName",
  ]);
  if (direct !== null) return direct;
  const error = payload.error;
  if (isRecord(error)) {
    return firstString(error, [
      "class",
      "name",
      "type",
      "kind",
      "error_class",
      "errorClass",
    ]);
  }
  return null;
}

/** Prefers latest diagnosis class, then payload error class, then message. */
export function resolveErrorClass(
  diagnosisFailureClass: unknown,
  payload: unknown,
  errorMessage: unknown,
): string | null {
  const diagnosis = nonEmptyString(diagnosisFailureClass);
  if (diagnosis !== null) return diagnosis;
  const payloadClass = extractPayloadErrorClass(payload);
  if (payloadClass !== null) return payloadClass;
  return nonEmptyString(errorMessage);
}

export interface FailureFingerprintInput {
  workflowId: string | null | undefined;
  lastNode: string | null | undefined;
  errorClass: string | null | undefined;
}

/** Returns a stable hex SHA-256 digest for a failure's identifying inputs. */
export function computeFailureFingerprint(input: FailureFingerprintInput): string {
  const workflowId = typeof input.workflowId === "string" ? input.workflowId.trim() : "";
  const lastNode = typeof input.lastNode === "string" ? input.lastNode.trim() : "";
  const errorClass = normalizeErrorClass(input.errorClass ?? "");
  return createHash("sha256")
    .update(JSON.stringify([workflowId, lastNode, errorClass]))
    .digest("hex");
}
