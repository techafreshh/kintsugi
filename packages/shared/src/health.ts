/**
 * Pinned health contract shared by the v2 API route and its contract tests:
 * `GET /healthz` answers 200 with a compact body exactly `{"ok":true}`.
 */
export const HEALTH_PATH = "/healthz";

export interface HealthResponse {
  ok: true;
}

export const HEALTH_RESPONSE: HealthResponse = { ok: true };
