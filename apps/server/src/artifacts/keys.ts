/**
 * Pure artifact-key rules (issue #88): tenant-prefixed, opaque object keys
 * shaped `tenant/<tenantId>/<artifactId>` with safe path segments only.
 */
import { randomUUID } from "node:crypto";

export const ARTIFACT_KEY_PREFIX = "tenant";

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export interface ParsedArtifactKey {
  tenantId: string;
  artifactId: string;
}

/** True when `value` is one safe path segment (never `.`/`..` or traversal). */
export function isSafeArtifactSegment(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value === "." || value === "..") return false;
  return SAFE_SEGMENT.test(value);
}

/** Returns the segment or throws so storage callers never build unsafe paths. */
export function assertSafeArtifactSegment(value: unknown, label: string): string {
  if (!isSafeArtifactSegment(value)) {
    throw new Error(`invalid artifact ${label}`);
  }
  return value;
}

/** Generates an opaque artifact id (UUID) that is always a safe segment. */
export function generateArtifactId(): string {
  return randomUUID();
}

/** Builds the tenant-prefixed opaque object key for an artifact. */
export function buildArtifactKey(tenantId: string, artifactId: string): string {
  const tenant = assertSafeArtifactSegment(tenantId, "tenant id");
  const id = assertSafeArtifactSegment(artifactId, "artifact id");
  return `${ARTIFACT_KEY_PREFIX}/${tenant}/${id}`;
}

/** Alias kept for callers that prefer a verb-style key helper name. */
export const createArtifactKey = buildArtifactKey;

/** Parses a full `tenant/<tenantId>/<artifactId>` key, or null when invalid. */
export function parseArtifactKey(key: unknown): ParsedArtifactKey | null {
  if (typeof key !== "string") return null;
  const parts = key.split("/");
  if (parts.length !== 3) return null;
  const [prefix, tenantId, artifactId] = parts;
  if (prefix !== ARTIFACT_KEY_PREFIX) return null;
  if (!isSafeArtifactSegment(tenantId) || !isSafeArtifactSegment(artifactId)) return null;
  return { tenantId, artifactId };
}
