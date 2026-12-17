/**
 * Non-UI readiness probe for the web origin: `GET /healthz` answers 200 with
 * the compact body `{"ok":true}`, mirroring `packages/shared/src/health.ts`.
 * The literal is inlined so `dev:web` works on a clean clone before any build
 * (the workspace package resolves to `dist/`). Touches no external service.
 */
export const dynamic = "force-static";

export function GET(): Response {
  return Response.json({ ok: true });
}
