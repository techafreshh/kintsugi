/**
 * Minimal n8n connection probe (issue #89): one authenticated
 * `GET /api/v1/workflows?limit=1` request records deployment class, scopes,
 * and reachability. Results never contain the API key.
 */
import { normalizeInstanceScopes } from "@kintsugi/shared";
import { buildN8nHeaders } from "../n8n/headers.js";

export type DeploymentType = "cloud" | "self_hosted";

export interface ProbeInput {
  baseUrl: string;
  apiKey: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface ProbeResult {
  ok: boolean;
  deploymentType: DeploymentType;
  scopes: string[];
  httpStatus: number | null;
}

const DEFAULT_TIMEOUT_MS = 2000;

/** Classifies `*.n8n.cloud` hosts as `cloud`, everything else as `self_hosted`. */
export function detectDeploymentType(baseUrl: string): DeploymentType {
  try {
    const hostname = new URL(baseUrl.trim()).hostname.toLowerCase();
    return hostname === "n8n.cloud" || hostname.endsWith(".n8n.cloud")
      ? "cloud"
      : "self_hosted";
  } catch {
    return "self_hosted";
  }
}

/** Builds the bounded workflows probe URL, preserving any base-path prefix. */
export function buildWorkflowsProbeUrl(baseUrl: string): string {
  const url = new URL(baseUrl.trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("unsupported_protocol");
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/api/v1/workflows`;
  url.search = "limit=1";
  url.hash = "";
  return url.toString();
}

function parseScopeHeader(value: string | null): string[] {
  if (value === null) return [];
  const trimmedValue = value.trim();
  if (trimmedValue === "") return [];
  let raw: string[];
  if (trimmedValue.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmedValue);
      if (!Array.isArray(parsed)) return [];
      raw = parsed.filter((item): item is string => typeof item === "string");
    } catch {
      return [];
    }
  } else {
    raw = trimmedValue.split(/[,\s]+/);
  }
  const unique = new Set<string>();
  for (const item of raw) {
    const scope = item.trim();
    if (scope !== "") unique.add(scope);
  }
  return [...unique];
}

function parseScopes(header: string | null, body: unknown): string[] {
  const fromHeader = parseScopeHeader(header);
  if (fromHeader.length > 0) return normalizeInstanceScopes(fromHeader);
  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    const scopes = (body as Record<string, unknown>).scopes;
    if (Array.isArray(scopes)) {
      const unique = new Set<string>();
      for (const item of scopes) {
        if (typeof item !== "string") continue;
        const trimmedScope = item.trim();
        if (trimmedScope !== "") unique.add(trimmedScope);
      }
      if (unique.size > 0) return normalizeInstanceScopes([...unique]);
    }
  }
  // Empty scopes mean legacy instances or full-access keys whose scopes were
  // never captured; the instances UI surfaces this as a warning.
  return [];
}

function readHeader(headers: unknown, name: string): string | null {
  if (typeof headers !== "object" || headers === null) return null;
  const getter = (headers as { get?: unknown }).get;
  if (typeof getter === "function") {
    const value = (getter as (key: string) => unknown).call(headers, name);
    return typeof value === "string" ? value : null;
  }
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === name && typeof value === "string") return value;
  }
  return null;
}

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    if (typeof response.json === "function") return await response.json();
    if (typeof response.text === "function") {
      const text = await response.text();
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function failure(deploymentType: DeploymentType): ProbeResult {
  return { ok: false, deploymentType, scopes: [], httpStatus: null };
}

/**
 * Probes one instance with its API key and bounded timeout. Network errors,
 * non-2xx responses, and timeouts resolve to `ok: false` instead of throwing
 * so onboarding can still record an unreachable instance.
 */
export async function probeInstance(input: ProbeInput): Promise<ProbeResult> {
  const deploymentType = detectDeploymentType(input.baseUrl);
  let probeUrl: string;
  try {
    probeUrl = buildWorkflowsProbeUrl(input.baseUrl);
  } catch {
    return failure(deploymentType);
  }
  if (typeof input.apiKey !== "string" || input.apiKey === "") {
    return failure(deploymentType);
  }
  const fetchFn = input.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== "function") return failure(deploymentType);

  const timeoutMs =
    input.timeoutMs !== undefined &&
    Number.isFinite(input.timeoutMs) &&
    input.timeoutMs > 0
      ? input.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("probe_timeout"));
    }, timeoutMs);
  });

  const operation = (async (): Promise<ProbeResult> => {
    const response = await fetchFn(probeUrl, {
      method: "GET",
      headers: buildN8nHeaders({ apiKey: input.apiKey }),
      signal: controller.signal,
    });
    const status =
      typeof response.status === "number" ? response.status : null;
    const ok =
      typeof response.ok === "boolean"
        ? response.ok
        : status !== null && status >= 200 && status < 300;
    if (!ok) return { ok: false, deploymentType, scopes: [], httpStatus: status };
    const body = await readJsonBody(response);
    const scopes = parseScopes(
      readHeader(response.headers, "x-n8n-scopes"),
      body,
    );
    return { ok: true, deploymentType, scopes, httpStatus: status };
  })();

  try {
    return await Promise.race([operation, timeout]);
  } catch {
    return failure(deploymentType);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
