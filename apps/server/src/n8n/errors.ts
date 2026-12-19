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

export class N8nHttpError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  readonly attempts: number;

  constructor(input: {
    status: number;
    method: string;
    path: string;
    attempts: number;
  }) {
    super(
      `n8n request failed: ${input.method} ${input.path} -> HTTP ${input.status} after ${input.attempts} attempt(s)`,
    );
    this.name = "N8nHttpError";
    this.status = input.status;
    this.method = input.method;
    this.path = input.path;
    this.attempts = input.attempts;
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
