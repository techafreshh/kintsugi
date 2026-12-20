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
