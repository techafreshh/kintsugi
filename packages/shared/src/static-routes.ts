/**
 * Shared static-export route contract for the failure detail screen (issue
 * #105). Dynamic `/app/failures/[id]` routes are exported once under the
 * placeholder id `unknown`; both static hosts resolve any single-segment
 * detail URL (and its HTML/RSC variants) to that shell. Pure string rules: no
 * Node builtins, framework imports, or I/O.
 */

export const FAILURE_DETAIL_SHELL_ID = "unknown";
export const FAILURE_DETAIL_ROUTE_PREFIX = "/app/failures/";

export type FailureDetailShellKind = "html" | "rsc";

export interface FailureDetailShell {
  kind: FailureDetailShellKind;
  /** POSIX-style relative path of the exported shell inside a web root. */
  shellPath: string;
}

const HTML_SUFFIX = "/index.html";
const RSC_SUFFIX = "/index.txt";

/** True when a decoded URL segment is safe as a single failure id. */
function isSafeIdSegment(value: string): boolean {
  if (value === "" || value === "." || value === "..") return false;
  return !value.includes("/") && !value.includes("\\") && !value.includes("\0");
}

/**
 * Resolve `/app/failures/<id>` (with optional trailing slash, `/index.html`,
 * or `/index.txt`) to the exported failure detail shell. Returns null for the
 * list route, deeper paths, reserved index files, traversal attempts, and
 * every other route.
 */
export function resolveFailureDetailShell(
  pathname: string,
): FailureDetailShell | null {
  if (typeof pathname !== "string") return null;
  if (!pathname.startsWith(FAILURE_DETAIL_ROUTE_PREFIX)) return null;
  const rest = pathname.slice(FAILURE_DETAIL_ROUTE_PREFIX.length);
  if (rest === "") return null;

  let kind: FailureDetailShellKind = "html";
  let rawId = rest;
  if (rest.endsWith(RSC_SUFFIX)) {
    kind = "rsc";
    rawId = rest.slice(0, -RSC_SUFFIX.length);
  } else if (rest.endsWith(HTML_SUFFIX)) {
    rawId = rest.slice(0, -HTML_SUFFIX.length);
  } else if (rest.endsWith("/")) {
    rawId = rest.slice(0, -1);
  }
  // `/app/failures/index.html` and `/index.txt` belong to the list route.
  if (rawId === "index.html" || rawId === "index.txt") return null;
  if (rawId === "" || rawId.includes("/")) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawId);
  } catch {
    return null;
  }
  if (!isSafeIdSegment(decoded)) return null;

  return {
    kind,
    shellPath: `app/failures/${FAILURE_DETAIL_SHELL_ID}/${kind === "rsc" ? "index.txt" : "index.html"}`,
  };
}
