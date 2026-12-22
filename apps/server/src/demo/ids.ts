/**
 * Fixed demo workspace identity (issue #109). Deterministic UUIDs let the
 * seeder upsert idempotently and keep stable ids across reruns; the tenant id
 * also anchors the read-only mutation guard for any demo session.
 */

export const DEMO_TENANT_SLUG = "demo";
export const DEMO_TENANT_NAME = "Kintsugi Demo Workspace";

export const DEMO_TENANT_ID = "d0000000-0000-4000-8000-000000000001";
export const DEMO_PREVIEW_USER_ID = "d6000000-0000-4000-8000-000000000001";
export const DEMO_INSTANCE_ID = "d1000000-0000-4000-8000-000000000001";

export const DEMO_FAILURE_VERIFIED_ID = "d2000000-0000-4000-8000-000000000001";
export const DEMO_FAILURE_PATCHED_ID = "d2000000-0000-4000-8000-000000000002";
export const DEMO_FAILURE_DIAGNOSED_ID = "d2000000-0000-4000-8000-000000000003";

export const DEMO_DIAGNOSIS_VERIFIED_ID = "d3000000-0000-4000-8000-000000000001";
export const DEMO_DIAGNOSIS_PATCHED_ID = "d3000000-0000-4000-8000-000000000002";
export const DEMO_DIAGNOSIS_DIAGNOSED_ID = "d3000000-0000-4000-8000-000000000003";

export const DEMO_PATCH_VERIFIED_ID = "d4000000-0000-4000-8000-000000000001";
export const DEMO_PATCH_PATCHED_ID = "d4000000-0000-4000-8000-000000000002";
export const DEMO_PATCH_DIAGNOSED_ID = "d4000000-0000-4000-8000-000000000003";

export const DEMO_REPLAY_VERIFIED_ID = "d5000000-0000-4000-8000-000000000001";
export const DEMO_REPLAY_PATCHED_ID = "d5000000-0000-4000-8000-000000000002";
export const DEMO_REPLAY_DIAGNOSED_ID = "d5000000-0000-4000-8000-000000000003";

/** True only for the public read-only demo API routes (overview + one detail). */
export function isPublicDemoPath(path: string): boolean {
  return path === "/api/demo" || /^\/api\/demo\/failures\/[^/]+$/.test(path);
}
