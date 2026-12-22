/**
 * Dependency-free static server for the Next.js static export (`apps/web/out`).
 * `next start` refuses to run with `output: "export"`, so `npm run start:web`
 * serves the exported files directly on `$PORT` (default 3000, all interfaces).
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
// Node 22 strips erasable type annotations natively, so the shared pure CSP
// contract is imported directly from source with no npm/build dependency.
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
  htmlContentSecurityPolicyForHtml,
} from "../../../packages/shared/src/security.ts";
import {
  demoPreviewSetCookie,
  hasDemoPreviewCookie,
  hasSessionCookie,
  hasSessionHintCookie,
  sessionHintSetCookie,
} from "../../../packages/shared/src/session.ts";
import {
  isAuthenticatedPagePath,
  isDemoPreviewEntryPath,
  resolveFailureDetailShell,
} from "../../../packages/shared/src/static-routes.ts";
import {
  createApiProxy,
  isApiProxyPath,
  resolveApiProxyTarget,
} from "./api-proxy.mjs";

const DEFAULT_ROOT = fileURLToPath(new URL("../out/", import.meta.url));

/** CSP SHA-256 source token for one exact inline block body. */
function sha256SourceToken(content) {
  return `'sha256-${createHash("sha256").update(content).digest("base64")}'`;
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** Resolve the export root: `KINTSUGI_WEB_EXPORT_DIR` override, else `../out`. */
export function resolveExportRoot(env = process.env) {
  const override = env.KINTSUGI_WEB_EXPORT_DIR?.trim();
  return override ? resolve(override) : DEFAULT_ROOT;
}

/** Map one URL pathname to a file inside `root`, or null when it is unsafe. */
function resolveFile(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;
  const segments = decoded.split("/").filter((segment) => segment !== "");
  if (segments.some((segment) => segment === "." || segment === "..")) return null;
  const base = resolve(root, ...segments);
  if (base !== root && !base.startsWith(root + sep)) return null;
  const candidates = segments.length === 0 ? [join(base, "index.html")] : [
    base,
    join(base, "index.html"),
    `${base}.html`,
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const stats = statSync(candidate);
    if (stats.isFile()) return candidate;
  }
  const shell = resolveFailureDetailShell(pathname);
  if (shell === null) return null;
  const shellPath = resolve(root, ...shell.shellPath.split("/"));
  if (shellPath !== root && !shellPath.startsWith(root + sep)) return null;
  if (!existsSync(shellPath)) return null;
  return statSync(shellPath).isFile() ? shellPath : null;
}

function requestIsSecure(req) {
  const forwarded = (req.headers["x-forwarded-proto"] ?? "")
    .toString()
    .split(",")[0]
    .trim()
    .toLowerCase();
  return forwarded === "https";
}

function appendSetCookie(res, value) {
  const existing = res.getHeader("set-cookie");
  if (existing === undefined) {
    res.setHeader("set-cookie", value);
  } else if (Array.isArray(existing)) {
    res.setHeader("set-cookie", [...existing.map(String), value]);
  } else {
    res.setHeader("set-cookie", [String(existing), value]);
  }
}

/** Serve exported files for one request; 404 plain text for anything missing. */
export function createExportServer(root = DEFAULT_ROOT, env = process.env) {
  const resolvedRoot = resolve(root);
  const proxyApi = createApiProxy(resolveApiProxyTarget(env));
  return createServer((req, res) => {
    let pathname;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      res.writeHead(400, {
        "content-type": "text/plain; charset=utf-8",
        [CONTENT_SECURITY_POLICY_HEADER]: API_CONTENT_SECURITY_POLICY,
      });
      res.end("Bad Request");
      return;
    }
    if (isApiProxyPath(pathname)) {
      proxyApi(req, res);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, {
        "content-type": "text/plain; charset=utf-8",
        [CONTENT_SECURITY_POLICY_HEADER]: API_CONTENT_SECURITY_POLICY,
      });
      res.end("Method Not Allowed");
      return;
    }
    const cookie = req.headers.cookie;
    const secure = requestIsSecure(req);
    if (isAuthenticatedPagePath(pathname)) {
      const hasCredentials =
        hasSessionCookie(cookie) ||
        hasSessionHintCookie(cookie) ||
        hasDemoPreviewCookie(cookie);
      if (!hasCredentials) {
        res.writeHead(302, {
          location: "/login",
          "cache-control": "no-store",
          [CONTENT_SECURITY_POLICY_HEADER]: API_CONTENT_SECURITY_POLICY,
        });
        res.end();
        return;
      }
      if (
        (hasSessionCookie(cookie) || hasDemoPreviewCookie(cookie)) &&
        !hasSessionHintCookie(cookie)
      ) {
        appendSetCookie(res, sessionHintSetCookie(secure));
      }
    }
    const file = resolveFile(resolvedRoot, pathname);
    if (file === null) {
      res.writeHead(404, {
        "content-type": "text/plain; charset=utf-8",
        [CONTENT_SECURITY_POLICY_HEADER]: API_CONTENT_SECURITY_POLICY,
      });
      res.end("Not Found");
      return;
    }
    const type =
      pathname === "/healthz" || pathname === "/healthz/"
        ? "application/json; charset=utf-8"
        : (CONTENT_TYPES[extname(file)] ?? "application/octet-stream");
    if (type.startsWith("text/html")) {
      const html = readFileSync(file, "utf8");
      if (
        req.method === "GET" &&
        isDemoPreviewEntryPath(pathname) &&
        !hasSessionCookie(cookie) &&
        !hasSessionHintCookie(cookie) &&
        !hasDemoPreviewCookie(cookie)
      ) {
        appendSetCookie(res, demoPreviewSetCookie(secure));
        appendSetCookie(res, sessionHintSetCookie(secure));
      }
      res.writeHead(200, {
        "content-type": type,
        [CONTENT_SECURITY_POLICY_HEADER]: htmlContentSecurityPolicyForHtml(html, {
          hash: sha256SourceToken,
        }),
      });
      if (req.method === "HEAD") res.end();
      else res.end(html);
      return;
    }
    res.writeHead(200, {
      "content-type": type,
      [CONTENT_SECURITY_POLICY_HEADER]: API_CONTENT_SECURITY_POLICY,
    });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  });
}

/** Bind the export server to `$PORT` (default 3000) on all interfaces. */
export function startExportServer(env = process.env) {
  const port = Number.parseInt(env.PORT?.trim() || "", 10) || 3000;
  const server = createExportServer(resolveExportRoot(env), env);
  server.listen(port, "0.0.0.0", () => {
    console.log(`kintsugi web export listening on port ${port}`);
  });
  return server;
}

// Run only when executed directly (`node scripts/serve-export.mjs`).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startExportServer();
}
