/**
 * Typed errors for the v2 n8n client. Messages carry only method, path,
 * status/counts, and schema issue summaries — never response bodies, request
 * headers, or API keys. Secret text is redacted before errors are constructed.
 */

export interface N8nSchemaIssue {
  path: string;
  message: string;
}

/** Replaces every exact occurrence of `secret` with `[redacted]`. */
export function redactSecret(text: string, secret: string): string {
  if (secret === "") return text;
  return text.split(secret).join("[redacted]");
}

/** Bounds diagnostic text so errors stay compact in logs and assertions. */
export function truncate(text: string, maxLength = 240): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 3))}...`;
}

export interface N8nErrorBodyDetail {
  detail: string | null;
  reason: string | null;
}

function firstString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

/**
 * Extracts redacted, bounded diagnostic text from a non-2xx n8n body. JSON
 * bodies contribute `message`/`error` as detail and `reason` separately;
 * plain text becomes detail. The API key is always scrubbed before returning.
 */
export function parseN8nErrorBody(
  bodyText: string | null | undefined,
  apiKey: string,
): N8nErrorBodyDetail {
  if (typeof bodyText !== "string" || bodyText.trim() === "") {
    return { detail: null, reason: null };
  }
  const safe = (value: string): string =>
    truncate(redactSecret(value, apiKey));
  let detail: string | null = null;
  let reason: string | null = null;
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      detail = firstString(record, ["message", "error", "detail", "errorMessage"]);
      if (detail === null && typeof record.error === "object" && record.error !== null) {
        detail = firstString(
          record.error as Record<string, unknown>,
          ["message", "detail"],
        );
      }
      reason = firstString(record, ["reason", "code", "errorCode"]);
      if (reason === null && typeof record.error === "object" && record.error !== null) {
        reason = firstString(
          record.error as Record<string, unknown>,
          ["reason", "code", "errorCode"],
        );
      }
    } else if (typeof parsed === "string" && parsed.trim() !== "") {
      detail = parsed.trim();
    }
  } catch {
    detail = bodyText.trim();
  }
  return {
    detail: detail === null ? null : safe(detail),
    reason: reason === null ? null : safe(reason),
  };
}

export class N8nHttpError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  readonly attempts: number;
  readonly detail: string | null;
  readonly reason: string | null;

  constructor(input: {
    status: number;
    method: string;
    path: string;
    attempts: number;
    detail?: string | null;
    reason?: string | null;
  }) {
    super(
      `n8n request failed: ${input.method} ${input.path} -> HTTP ${input.status} after ${input.attempts} attempt(s)`,
    );
    this.name = "N8nHttpError";
    this.status = input.status;
    this.method = input.method;
    this.path = input.path;
    this.attempts = input.attempts;
    this.detail = input.detail ?? null;
    this.reason = input.reason ?? null;
  }
}

export class N8nSchemaError extends Error {
  readonly method: string;
  readonly path: string;
  readonly issues: N8nSchemaIssue[];

  constructor(input: {
    method: string;
    path: string;
    issues: N8nSchemaIssue[];
    summary?: string;
  }) {
    const summary =
      input.summary ??
      input.issues
        .slice(0, 3)
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("; ");
    super(
      `n8n response schema validation failed for ${input.method} ${input.path}${summary === "" ? "" : `: ${truncate(summary)}`}`,
    );
    this.name = "N8nSchemaError";
    this.method = input.method;
    this.path = input.path;
    this.issues = input.issues;
  }
}

export class N8nTransportError extends Error {
  readonly method: string;
  readonly path: string;
  readonly attempts: number;
  readonly reason: "network" | "timeout";

  constructor(input: {
    method: string;
    path: string;
    attempts: number;
    reason: "network" | "timeout";
    detail?: string;
  }) {
    const detail = input.detail ? `: ${truncate(input.detail)}` : "";
    const kind =
      input.reason === "timeout" ? "timed out" : "transport failure";
    super(
      `n8n request ${kind}: ${input.method} ${input.path} after ${input.attempts} attempt(s)${detail}`,
    );
    this.name = "N8nTransportError";
    this.method = input.method;
    this.path = input.path;
    this.attempts = input.attempts;
    this.reason = input.reason;
  }
}
