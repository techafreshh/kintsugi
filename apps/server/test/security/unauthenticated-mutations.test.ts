/**
 * Unauthenticated mutation contract (issue #114): every authenticated
 * mutating route rejects both missing and invalid sessions with 401 JSON and
 * never touches any service.
 */
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import type { ArtifactStore } from "../../src/artifacts/store.js";
import type { ApprovalService } from "../../src/approvals/index.js";
import type { AuditService } from "../../src/audit/index.js";
import type {
  TestFailureService,
  WebhookCaptureService,
} from "../../src/capture/index.js";
import type { DemoService } from "../../src/demo/index.js";
import type { FailureService } from "../../src/failures/index.js";
import type { InstanceService } from "../../src/instances/service.js";
import type { DiagnosisService } from "../../src/pipeline/diagnose.js";
import type { PatchPlanService } from "../../src/pipeline/patch-plan.js";
import type { RegistrationService } from "../../src/auth/registration.js";
import type { ReplayService } from "../../src/replay/index.js";
import type { ReportsService } from "../../src/reports/index.js";
import type { VerifyProdService } from "../../src/verify-prod/index.js";
import {
  APPROVAL_A,
  FAILURE_A,
  INSTANCE_A,
  PATCH_A,
  createSecurityAuth,
} from "./fixtures.js";

interface MutationRoute {
  method: string;
  path: string;
  body?: string;
}

function trapService<T extends object>(name: string, calls: string[]): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      if (typeof prop === "symbol") return undefined;
      const label = `${name}.${String(prop)}`;
      calls.push(label);
      return () => {
        calls.push(`${label}()`);
        throw new Error(`unexpected service call: ${label}`);
      };
    },
  });
}

function makeApp() {
  const calls: string[] = [];
  const artifacts = {
    open(tenantId: string, id: string): never {
      calls.push(`artifacts.open(${tenantId}, ${id})`);
      throw new Error("unexpected service call: artifacts.open");
    },
  } as unknown as ArtifactStore;
  const app = createApp({
    auth: createSecurityAuth(),
    registration: trapService<RegistrationService>("registration", calls),
    artifacts,
    instances: trapService<InstanceService>("instances", calls),
    capture: trapService<WebhookCaptureService>("capture", calls),
    testFailure: trapService<TestFailureService>("testFailure", calls),
    failures: trapService<FailureService>("failures", calls),
    diagnosis: trapService<DiagnosisService>("diagnosis", calls),
    patchPlanning: trapService<PatchPlanService>("patchPlanning", calls),
    replay: trapService<ReplayService>("replay", calls),
    approval: trapService<ApprovalService>("approval", calls),
    verifyProd: trapService<VerifyProdService>("verifyProd", calls),
    audit: trapService<AuditService>("audit", calls),
    demo: trapService<DemoService>("demo", calls),
    reports: trapService<ReportsService>("reports", calls),
  });
  return { app, calls };
}

const patchBody = JSON.stringify({ patch_id: PATCH_A });
const failureTransitionBody = JSON.stringify({ status: "dismissed" });

const MUTATION_ROUTES: MutationRoute[] = [
  { method: "POST", path: `/api/failures/${FAILURE_A}/dismiss` },
  { method: "POST", path: `/api/failures/${FAILURE_A}/diagnose` },
  {
    method: "POST",
    path: `/api/failures/${FAILURE_A}/transition`,
    body: failureTransitionBody,
  },
  {
    method: "PATCH",
    path: `/api/failures/${FAILURE_A}`,
    body: failureTransitionBody,
  },
  {
    method: "PUT",
    path: `/api/failures/${FAILURE_A}`,
    body: failureTransitionBody,
  },
  {
    method: "POST",
    path: `/api/failures/${FAILURE_A}/status`,
    body: failureTransitionBody,
  },
  { method: "POST", path: `/api/failures/${FAILURE_A}/patch` },
  { method: "POST", path: `/api/failures/${FAILURE_A}/patch-plan` },
  { method: "POST", path: `/api/failures/${FAILURE_A}/plan-patch` },
  { method: "POST", path: `/api/failures/${FAILURE_A}/patches` },
  { method: "POST", path: `/api/patches/${PATCH_A}/approve` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/approve` },
  { method: "POST", path: `/api/patches/${PATCH_A}/rollback` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/rollback` },
  { method: "POST", path: `/api/patches/${PATCH_A}/send-back` },
  { method: "POST", path: `/api/patches/${PATCH_A}/send_back` },
  { method: "POST", path: `/api/patches/${PATCH_A}/sendback` },
  { method: "POST", path: `/api/patches/${PATCH_A}/request-changes` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/send-back` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/send_back` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/request-changes` },
  { method: "POST", path: `/api/patches/${PATCH_A}/dismiss` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/dismiss` },
  { method: "POST", path: `/api/patches/${PATCH_A}/reject` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/reject` },
  { method: "POST", path: `/api/patches/${PATCH_A}/replay` },
  { method: "POST", path: `/api/patches/${PATCH_A}/verify` },
  { method: "POST", path: `/api/patches/${PATCH_A}/verify-prod` },
  { method: "POST", path: `/api/patches/${PATCH_A}/verify-production` },
  { method: "POST", path: `/api/patches/${PATCH_A}/verification` },
  { method: "POST", path: `/api/patches/${PATCH_A}/verify-poll` },
  { method: "POST", path: `/api/approvals/${APPROVAL_A}/verify` },
  { method: "POST", path: `/api/verify-prod/${PATCH_A}` },
  { method: "POST", path: `/api/failures/${FAILURE_A}/verify` },
  { method: "POST", path: `/api/failures/${FAILURE_A}/verify-prod` },
  { method: "POST", path: `/api/failures/${FAILURE_A}/verify-production` },
  { method: "POST", path: "/api/verify-prod", body: patchBody },
  {
    method: "POST",
    path: "/api/instances",
    body: JSON.stringify({
      label: "Security instance",
      base_url: "https://n8n.security.test",
      api_key: "n8n-security-api-key",
    }),
  },
  {
    method: "POST",
    path: `/api/instances/${INSTANCE_A}/rotate-key`,
    body: JSON.stringify({}),
  },
  { method: "DELETE", path: `/api/instances/${INSTANCE_A}` },
  { method: "POST", path: `/api/instances/${INSTANCE_A}/test-failure` },
  { method: "POST", path: "/api/auth/logout" },
  {
    method: "POST",
    path: "/api/users",
    body: JSON.stringify({
      email: "member@example.test",
      password: "member-password",
    }),
  },
];

async function assertAllRoutesReject(
  headers: Record<string, string>,
): Promise<void> {
  const { app, calls } = makeApp();
  for (const route of MUTATION_ROUTES) {
    const response = await app.request(route.path, {
      method: route.method,
      headers:
        route.body === undefined
          ? headers
          : { ...headers, "content-type": "application/json" },
      ...(route.body === undefined ? {} : { body: route.body }),
    });
    const label = `${route.method} ${route.path}`;
    expect(response.status, label).toBe(401);
    expect(response.headers.get("content-type"), label).toContain(
      "application/json",
    );
    expect(await response.json(), label).toEqual({ error: "unauthorized" });
    expect(calls, label).toEqual([]);
  }
}

describe("unauthenticated mutations", () => {
  it("rejects every mutating route without a session and never calls services", async () => {
    await assertAllRoutesReject({});
  });

  it("rejects every mutating route with an invalid session and never calls services", async () => {
    await assertAllRoutesReject({
      cookie: "kintsugi_session=invalid-security-session-token",
    });
  });
});
