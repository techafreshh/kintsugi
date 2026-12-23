/**
 * Pure deterministic demo fixture (issue #109): one demo instance with a
 * verified failure, a patched failure, and an HTTP 401 credential-or-permission
 * failure refused by patch planning (`credentials`, no patch or replay).
 * Fixed ids and timestamps keep seeding idempotent; labels avoid mutation
 * terminology so the public preview renders as a read-only proof surface.
 */
import {
  DEMO_INSTANCE_ID,
  DEMO_TENANT_ID,
  DEMO_TENANT_NAME,
  DEMO_TENANT_SLUG,
} from "./ids.js";
import type { DemoFixture } from "./types.js";
import { DIAGNOSED_FAILURE } from "./fixtures/diagnosed-failure.js";
import { PATCHED_FAILURE } from "./fixtures/patched-failure.js";
import { VERIFIED_FAILURE } from "./fixtures/verified-failure.js";

/** Builds the fixed demo workspace fixture; pure and deterministic per call. */
export function buildDemoFixture(): DemoFixture {
  return {
    tenant: {
      id: DEMO_TENANT_ID,
      name: DEMO_TENANT_NAME,
      slug: DEMO_TENANT_SLUG,
      createdAt: "2026-03-01T09:00:00.000Z",
      updatedAt: "2026-03-10T09:00:00.000Z",
    },
    instance: {
      id: DEMO_INSTANCE_ID,
      name: "Demo Workspace n8n",
      baseUrl: "https://n8n.demo.kintsugi.test",
      status: "active",
      deploymentType: "cloud",
      scopes: ["workflow:read", "workflow:write", "execution:read"],
      healthStatus: "healthy",
      lastCheckedAt: "2026-03-10T09:00:00.000Z",
      createdAt: "2026-03-01T09:00:00.000Z",
      updatedAt: "2026-03-10T09:00:00.000Z",
    },
    failures: [
      structuredClone(VERIFIED_FAILURE),
      structuredClone(PATCHED_FAILURE),
      structuredClone(DIAGNOSED_FAILURE),
    ],
  };
}
