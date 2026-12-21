/** Route contracts for the failure detail screen and its approvals target (issue #105). */

export const FAILURES_BACK_PATH = "/failures";
export const APPROVALS_APP_PATH = "/app/approvals";

/** Builds the approvals target, carrying the patch id when one exists. */
export function approvalsPath(patchId?: string | null): string {
  const trimmed = patchId?.trim() ?? "";
  if (trimmed === "") return APPROVALS_APP_PATH;
  return `${APPROVALS_APP_PATH}?patch=${encodeURIComponent(trimmed)}`;
}

/**
 * Extracts the failure id from `/app/failures/<id>` (optional trailing slash,
 * `/index.html`, or `/index.txt`). Decodes one URL segment; returns null for
 * every other path or an unsafe segment.
 */
export function parseFailureIdFromPath(
  pathname: string | null | undefined,
): string | null {
  if (typeof pathname !== "string" || pathname === "") return null;
  const normalized = pathname.replace(/\/index\.(?:html|txt)$/, "");
  const match = /^\/app\/failures\/([^/]+)\/?$/.exec(normalized);
  if (match === null) return null;
  const raw = match[1] ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const trimmed = decoded.trim();
  if (trimmed === "" || trimmed === "." || trimmed === "..") return null;
  return trimmed;
}

const SAFE_ARTIFACT_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function isSafeArtifactSegment(value: string): boolean {
  return (
    value !== "." && value !== ".." && SAFE_ARTIFACT_SEGMENT.test(value)
  );
}

/**
 * Extracts a safe artifact id from a bare segment or a
 * `tenant/<tenantId>/<artifactId>` key; rejects traversal and other shapes.
 */
export function artifactIdFromKey(key: unknown): string | null {
  if (typeof key !== "string" || key === "") return null;
  const parts = key.split("/");
  if (parts.length === 1) {
    return isSafeArtifactSegment(key) ? key : null;
  }
  if (parts.length !== 3) return null;
  const [prefix, tenantId, artifactId] = parts;
  if (prefix !== "tenant") return null;
  if (
    tenantId === undefined ||
    artifactId === undefined ||
    !isSafeArtifactSegment(tenantId) ||
    !isSafeArtifactSegment(artifactId)
  ) {
    return null;
  }
  return artifactId;
}

/** Same-origin authenticated streaming path for one artifact id. */
export function artifactApiPath(id: string): string {
  return `/api/artifacts/${encodeURIComponent(id)}`;
}
