/**
 * Dependency-free reverse proxy from the standalone web export host to the
 * Kintsugi API. Forwards `/api`, `/api/*`, `/hooks`, `/hooks/*`, and `/metrics` for every
 * HTTP method while preserving method, path+query, body, end-to-end headers
 * (including the inbound `Host` so API-built hook URLs point back at the web
 * origin), status, and response headers.
 */
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  API_CONTENT_SECURITY_POLICY,
  CONTENT_SECURITY_POLICY_HEADER,
} from "../../../packages/shared/src/security.ts";
import { METRICS_PATH } from "../../../packages/shared/src/metrics.ts";

export const DEFAULT_API_PROXY_TARGET = "http://127.0.0.1:8080";

const TARGET_ENV_KEYS = [
  "KINTSUGI_API_URL",
  "KINTSUGI_API_PROXY_URL",
  "KINTSUGI_API_BASE_URL",
  "API_PROXY_TARGET",
  "API_URL",
];

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/**
 * Resolve the API proxy origin from the first valid `http`/`https` env value;
 * blank, invalid, or non-HTTP values fall through to the next alias, and a
 * fully blank/invalid environment falls back to the local API port.
 */
export function resolveApiProxyTarget(env = process.env) {
  for (const key of TARGET_ENV_KEYS) {
    const raw = env[key];
    if (typeof raw !== "string") continue;
    const candidate = raw.trim();
    if (candidate === "") continue;
    let parsed;
    try {
      parsed = new URL(candidate);
    } catch {
      continue;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
    if (parsed.hostname === "") continue;
    return candidate;
  }
  return DEFAULT_API_PROXY_TARGET;
}

/** Exact `/metrics` or exact/slash-delimited `/api` and `/hooks` paths belong to the API. */
export function isApiProxyPath(pathname) {
  return (
    pathname === METRICS_PATH ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/hooks" ||
    pathname.startsWith("/hooks/")
  );
}

/** Drop hop-by-hop headers and any headers named by `Connection`. */
function stripHopByHop(headers) {
  const connection = headers.connection;
  const connectionValue = Array.isArray(connection)
    ? connection.join(",")
    : connection;
  const connectionTokens = new Set();
  if (typeof connectionValue === "string") {
    for (const token of connectionValue.split(",")) {
      const name = token.trim().toLowerCase();
      if (name !== "") connectionTokens.add(name);
    }
  }
  const cleaned = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const lower = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower) || connectionTokens.has(lower)) continue;
    cleaned[name] = value;
  }
  return cleaned;
}

/** Write the JSON 502 once, or abort the response if headers already went out. */
function writeBadGateway(res) {
  if (res.writableEnded || res.destroyed) return;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(502, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    [CONTENT_SECURITY_POLICY_HEADER]: API_CONTENT_SECURITY_POLICY,
  });
  res.end(JSON.stringify({ error: "bad_gateway" }));
}

/** Create a request handler that streams one proxied request to `target`. */
export function createApiProxy(target = DEFAULT_API_PROXY_TARGET) {
  const parsed = new URL(target);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`unsupported API proxy target protocol: ${parsed.protocol}`);
  }
  const isHttps = parsed.protocol === "https:";
  const request = isHttps ? httpsRequest : httpRequest;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  const port = parsed.port ? Number(parsed.port) : undefined;

  return function proxyApiRequest(req, res) {
    const upstream = request(
      {
        hostname,
        port,
        method: req.method,
        path: req.url ?? "/",
        headers: stripHopByHop(req.headers),
        agent: false,
      },
      (upstreamRes) => {
        const responseHeaders = stripHopByHop(upstreamRes.headers);
        const hasCsp = Object.keys(responseHeaders).some(
          (name) => name.toLowerCase() === "content-security-policy",
        );
        if (!hasCsp) {
          responseHeaders[CONTENT_SECURITY_POLICY_HEADER] =
            API_CONTENT_SECURITY_POLICY;
        }
        res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders);
        upstreamRes.on("error", () => {
          res.destroy();
        });
        upstreamRes.pipe(res);
      },
    );
    upstream.on("error", () => {
      writeBadGateway(res);
    });
    req.on("error", () => {
      upstream.destroy();
    });
    res.on("close", () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.pipe(upstream);
  };
}
