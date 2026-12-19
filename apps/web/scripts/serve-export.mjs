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

const DEFAULT_ROOT = fileURLToPath(new URL("../out/", import.meta.url));

/** CSP contract mirrored from `packages/shared/src/security.ts` (kept inline: this server has no workspace runtime dependency). */
const CSP_HEADER = "Content-Security-Policy";
const API_CSP =
  "default-src 'self'; " +
  "script-src 'self'; " +
  "style-src 'self'; " +
  "img-src 'self'; " +
  "font-src 'self'; " +
  "connect-src 'self'; " +
  "media-src 'none'; " +
  "object-src 'none'; " +
  "base-uri 'none'; " +
  "form-action 'none'; " +
  "frame-ancestors 'none'";

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const INLINE_STYLE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
const SRC_ATTRIBUTE = /(?:^|\s)src\s*=/i;

/** CSP SHA-256 source token for one exact inline block body. */
function sha256SourceToken(content) {
  return `'sha256-${createHash("sha256").update(content).digest("base64")}'`;
}

/** Deduplicate CSP source tokens while preserving order. */
function uniqueTokens(tokens) {
  return [...new Set(tokens)];
}

/** Hash inline script/style blocks, skipping external `<script src=...>`. */
function inlineHashes(html) {
  const scriptHashes = [];
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    if (SRC_ATTRIBUTE.test(match[1] ?? "")) continue;
    scriptHashes.push(sha256SourceToken(match[2] ?? ""));
  }
  const styleHashes = [];
  for (const match of html.matchAll(INLINE_STYLE)) {
    styleHashes.push(sha256SourceToken(match[2] ?? ""));
  }
  return {
    scriptHashes: uniqueTokens(scriptHashes),
    styleHashes: uniqueTokens(styleHashes),
  };
}

/** HTML policy: exact inline hashes only, no unsafe keywords or wildcards. */
function htmlCsp(html) {
  const { scriptHashes, styleHashes } = inlineHashes(html);
  return (
    "default-src 'self'; " +
    `script-src ${["'self'", ...scriptHashes].join(" ")}; ` +
    `style-src ${["'self'", ...styleHashes].join(" ")}; ` +
    "img-src 'self' data:; " +
    "font-src 'self'; " +
    "connect-src 'self'; " +
    "media-src 'none'; " +
    "object-src 'none'; " +
    "base-uri 'self'; " +
    "form-action 'self'; " +
    "frame-ancestors 'none'"
  );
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
  return null;
}

/** Serve exported files for one request; 404 plain text for anything missing. */
export function createExportServer(root = DEFAULT_ROOT) {
  const resolvedRoot = resolve(root);
  return createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "content-type": "text/plain; charset=utf-8", [CSP_HEADER]: API_CSP });
      res.end("Method Not Allowed");
      return;
    }
    let pathname;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8", [CSP_HEADER]: API_CSP });
      res.end("Bad Request");
      return;
    }
    const file = resolveFile(resolvedRoot, pathname);
    if (file === null) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8", [CSP_HEADER]: API_CSP });
      res.end("Not Found");
      return;
    }
    const type =
      pathname === "/healthz" || pathname === "/healthz/"
        ? "application/json; charset=utf-8"
        : (CONTENT_TYPES[extname(file)] ?? "application/octet-stream");
    if (type.startsWith("text/html")) {
      const html = readFileSync(file, "utf8");
      res.writeHead(200, { "content-type": type, [CSP_HEADER]: htmlCsp(html) });
      if (req.method === "HEAD") res.end();
      else res.end(html);
      return;
    }
    res.writeHead(200, { "content-type": type, [CSP_HEADER]: API_CSP });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  });
}

/** Bind the export server to `$PORT` (default 3000) on all interfaces. */
export function startExportServer(env = process.env) {
  const port = Number.parseInt(env.PORT?.trim() || "", 10) || 3000;
  const server = createExportServer(resolveExportRoot(env));
  server.listen(port, "0.0.0.0", () => {
    console.log(`kintsugi web export listening on port ${port}`);
  });
  return server;
}

// Run only when executed directly (`node scripts/serve-export.mjs`).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  startExportServer();
}
