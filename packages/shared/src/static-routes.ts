/**
 * Shared static-export route contract for both static hosts: authenticated
 * `(app)` page prefixes (issue #342) and the failure detail shell (issue
 * #105). Dynamic `/app/failures/[id]` routes are exported once under the
 * placeholder id `unknown`; both hosts resolve any single-segment detail URL
 * (and its HTML/RSC variants) to that shell. Pure string rules: no Node
 * builtins, framework imports, or I/O.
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
const INDEX_RSC_SUFFIX = "/index.txt";
const RSC_EXTENSION = ".txt";
const NEXT_PAYLOAD_PREFIX = "__next.";

/** Authenticated `(app)` page prefixes guarded by both static hosts. */
const AUTHENTICATED_PAGE_PREFIXES = [
  "/app",
  "/failures",
  "/instances",
  "/audit",
  "/reports",
  "/settings",
] as const;

/**
 * True for authenticated app page paths (exact, trailing-slash, or nested)
 * such as `/app`, `/failures`, `/instances`, `/audit`, `/reports`, and
 * `/settings`; false for public routes, API/hook paths, and near-prefixes.
 */
export function isAuthenticatedPagePath(pathname: string): boolean {
  if (typeof pathname !== "string" || pathname === "") return false;
  return AUTHENTICATED_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** Public entry pages that start an anonymous read-only demo preview (issue #374). */
export function isDemoPreviewEntryPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/demo" || pathname === "/demo/";
}

/** One authenticated screen visited by the guarded-route preview tour (issue #377). */
export interface GuardedRouteTourEntry {
  /** Guarded route path opened in the browser; dynamic detail uses the exported `unknown` shell. */
  path: string;
  /** Human-readable screen title paired with the path in tour evidence. */
  label: string;
}

/**
 * Every guarded screen the preview visual tour exercises (issue #377):
 * aliases included so route-split hosts cannot miss an `(app)` screen, and
 * every entry satisfies `isAuthenticatedPagePath`. Display labels only; page
 * readiness selectors stay in the E2E fixture.
 */
export const GUARDED_ROUTE_TOUR: readonly GuardedRouteTourEntry[] = [
  { path: "/app", label: "Overview" },
  { path: "/failures", label: "Failures" },
  { path: "/app/failures", label: "Failures" },
  { path: "/app/failures/unknown", label: "Failure detail" },
  { path: "/app/approvals", label: "Approvals" },
  { path: "/instances", label: "Instances" },
  { path: "/app/instances", label: "Instances" },
  { path: "/audit", label: "Audit" },
  { path: "/app/audit", label: "Audit" },
  { path: "/reports", label: "Reports" },
  { path: "/app/reports", label: "Reports" },
  { path: "/settings", label: "Settings" },
];

/** True when a decoded URL segment is safe as a single failure id. */
function isSafeIdSegment(value: string): boolean {
  if (value === "" || value === "." || value === "..") return false;
  return !value.includes("/") && !value.includes("\\") && !value.includes("\0");
}

function decodeIdSegment(rawId: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawId);
  } catch {
    return null;
  }
  if (!isSafeIdSegment(decoded)) return null;
  // List-route metadata files and reserved index files are never failure ids.
  if (
    decoded === "index.html" ||
    decoded === "index.txt" ||
    decoded.startsWith(NEXT_PAYLOAD_PREFIX)
  ) {
    return null;
  }
  return decoded;
}

/** Next's exported RSC metadata files (`__next._tree.txt`, `__next.!*.__PAGE__.txt`). */
function parseNextPayloadFile(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!decoded.startsWith(NEXT_PAYLOAD_PREFIX) || !decoded.endsWith(RSC_EXTENSION)) {
    return null;
  }
  if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0")) {
    return null;
  }
  if (decoded === "." || decoded === "..") return null;
  return decoded;
}

function detailShellPath(file: string): string {
  return `app/failures/${FAILURE_DETAIL_SHELL_ID}/${file}`;
}

/**
 * Resolve `/app/failures/<id>` (with optional trailing slash, `/index.html`,
 * `/index.txt`) plus the RSC payload forms the exported Next client requests
 * (`<id>.txt`, `<id>/__next._tree.txt`, `<id>/__next.!*.__PAGE__.txt`) to the
 * exported failure detail shell. Returns null for the list route, deeper
 * paths, reserved files, traversal attempts, and every other route.
 */
export function resolveFailureDetailShell(
  pathname: string,
): FailureDetailShell | null {
  if (typeof pathname !== "string") return null;
  if (!pathname.startsWith(FAILURE_DETAIL_ROUTE_PREFIX)) return null;
  const rest = pathname.slice(FAILURE_DETAIL_ROUTE_PREFIX.length);
  if (rest === "") return null;
  if (
    rest === "index.html" ||
    rest === "index.txt" ||
    rest.startsWith(NEXT_PAYLOAD_PREFIX)
  ) {
    return null;
  }

  let kind: FailureDetailShellKind = "html";
  let shellFile = "index.html";
  let rawId = rest;

  if (rest.endsWith(INDEX_RSC_SUFFIX)) {
    kind = "rsc";
    shellFile = "index.txt";
    rawId = rest.slice(0, -INDEX_RSC_SUFFIX.length);
  } else if (rest.endsWith(HTML_SUFFIX)) {
    rawId = rest.slice(0, -HTML_SUFFIX.length);
  } else if (rest.endsWith("/")) {
    rawId = rest.slice(0, -1);
  } else if (rest.includes("/")) {
    const slash = rest.indexOf("/");
    const rawCandidateId = rest.slice(0, slash);
    const payloadFile = parseNextPayloadFile(rest.slice(slash + 1));
    if (payloadFile === null || rawCandidateId === "") return null;
    if (decodeIdSegment(rawCandidateId) === null) return null;
    return { kind: "rsc", shellPath: detailShellPath(payloadFile) };
  } else if (rest.endsWith(RSC_EXTENSION)) {
    kind = "rsc";
    shellFile = "index.txt";
    rawId = rest.slice(0, -RSC_EXTENSION.length);
  }

  if (rawId === "" || rawId.includes("/")) return null;
  if (decodeIdSegment(rawId) === null) return null;
  return { kind, shellPath: detailShellPath(shellFile) };
}
