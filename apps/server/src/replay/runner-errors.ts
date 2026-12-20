/** Typed errors for the server-side runner client and signed job protocol. */
export type RunnerClientErrorCode =
  | "missing_secret"
  | "missing_url"
  | "http_error"
  | "unauthorized"
  | "timeout"
  | "network_error"
  | "invalid_response";

export class RunnerClientError extends Error {
  readonly code: RunnerClientErrorCode;
  readonly status: number | null;
  readonly body?: unknown;

  constructor(
    message: string,
    options: { code?: RunnerClientErrorCode; status?: number | null; body?: unknown } = {},
  ) {
    super(message);
    this.name = "RunnerClientError";
    this.code = options.code ?? "http_error";
    this.status = options.status ?? null;
    this.body = options.body;
  }
}
