import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEMO_FAILURE_DIAGNOSED_ID,
  DEMO_FAILURE_PATCHED_ID,
  DEMO_FAILURE_VERIFIED_ID,
  DEMO_PREVIEW_USER_ID,
  DEMO_TENANT_ID,
} from "../apps/server/src/demo/ids.js";
import {
  buildReceiverEnv,
  freePort,
  killIfRunning,
  spawnReceiver,
  stopWithSignal,
  waitForHealthy,
} from "./support/spawned-runtime.js";

/**
 * Unified runtime integration (issue #339): the real receiver source entrypoint
 * boots with forced embedded Postgres (no external database), applies
 * migrations/RLS, seeds the demo workspace, serves v2 session-scoped REST and
 * legacy routes on one port, and drains cleanly on SIGTERM.
 */

describe("unified receiver runtime", () => {
  it("serves the seeded v2 API and legacy routes over embedded Postgres and drains on SIGTERM", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-runtime-artifacts-"));
    const webRoot = mkdtempSync(join(tmpdir(), "kintsugi-runtime-web-"));
    writeFileSync(
      join(webRoot, "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi runtime</title></head><body>runtime web shell</body></html>",
    );
    mkdirSync(join(webRoot, "app"), { recursive: true });
    writeFileSync(
      join(webRoot, "app", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi app</title></head><body>authenticated app shell</body></html>",
    );
    mkdirSync(join(webRoot, "instances"), { recursive: true });
    writeFileSync(
      join(webRoot, "instances", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi instances</title></head><body>instances onboarding shell</body></html>",
    );
    mkdirSync(join(webRoot, "app", "approvals"), { recursive: true });
    writeFileSync(
      join(webRoot, "app", "approvals", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi approvals</title></head><body>approvals queue shell</body></html>",
    );
    mkdirSync(join(webRoot, "audit"), { recursive: true });
    writeFileSync(
      join(webRoot, "audit", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi audit</title></head><body>audit log shell</body></html>",
    );
    mkdirSync(join(webRoot, "demo"), { recursive: true });
    writeFileSync(
      join(webRoot, "demo", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi demo</title></head><body>Public demo Demo data</body></html>",
    );
    mkdirSync(join(webRoot, "failures"), { recursive: true });
    writeFileSync(
      join(webRoot, "failures", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi failures</title></head><body>failure queue shell</body></html>",
    );
    const detailDir = join(webRoot, "app", "failures", "unknown");
    mkdirSync(detailDir, { recursive: true });
    writeFileSync(
      join(detailDir, "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi failure detail</title></head><body>failure detail shell</body></html>",
    );
    mkdirSync(join(webRoot, "bench"), { recursive: true });
    writeFileSync(
      join(webRoot, "bench", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi bench</title></head><body>WorkflowBench shell</body></html>",
    );
    const spawned = spawnReceiver(
      buildReceiverEnv({ port, pgPort, artifactsDir, webRoot }),
    );
    const base = `http://127.0.0.1:${port}`;
    try {
      await waitForHealthy(spawned, port);

      const firstMetrics = await fetch(`${base}/metrics`);
      expect(firstMetrics.status).toBe(200);
      expect(firstMetrics.headers.get("content-type")).toBe(
        "text/plain; version=0.0.4; charset=utf-8",
      );
      const firstMetricsBody = await firstMetrics.text();
      expect(firstMetricsBody).toContain(
        "# TYPE kintsugi_http_requests_total counter",
      );
      const requestSample = 'kintsugi_http_requests_total{method="GET"}';
      const firstRequestCount = Number(
        firstMetricsBody
          .split("\n")
          .find((line) => line.startsWith(`${requestSample} `))
          ?.slice(requestSample.length + 1),
      );
      expect(Number.isFinite(firstRequestCount)).toBe(true);

      const healthAfterMetrics = await fetch(`${base}/healthz`);
      expect(healthAfterMetrics.status).toBe(200);
      const secondMetrics = await fetch(`${base}/metrics`);
      expect(secondMetrics.status).toBe(200);
      const secondMetricsBody = await secondMetrics.text();
      const secondRequestCount = Number(
        secondMetricsBody
          .split("\n")
          .find((line) => line.startsWith(`${requestSample} `))
          ?.slice(requestSample.length + 1),
      );
      expect(secondRequestCount).toBeGreaterThan(firstRequestCount);
      expect(secondMetricsBody).toContain(
        'kintsugi_http_responses_total{status="200"}',
      );

      const demoResponse = await fetch(`${base}/api/demo`);
      expect(demoResponse.status).toBe(200);
      const demo = (await demoResponse.json()) as {
        ok: boolean;
        tenant: { slug: string; name: string };
        failures: Array<{ id: string; status: string }>;
      };
      expect(demo.ok).toBe(true);
      expect(demo.tenant.slug).toBe("demo");
      expect(demo.failures).toHaveLength(3);
      expect(
        Object.fromEntries(
          demo.failures.map((failure) => [failure.id, failure.status]),
        ),
      ).toEqual({
        [DEMO_FAILURE_VERIFIED_ID]: "verified",
        [DEMO_FAILURE_PATCHED_ID]: "patched",
        [DEMO_FAILURE_DIAGNOSED_ID]: "diagnosed",
      });

      const detailResponse = await fetch(
        `${base}/api/demo/failures/${DEMO_FAILURE_VERIFIED_ID}`,
      );
      expect(detailResponse.status).toBe(200);
      const detail = (await detailResponse.json()) as {
        ok: boolean;
        id: string;
        diagnosis: { failure_class: string };
        patches: unknown[];
        replays: unknown[];
      };
      expect(detail.ok).toBe(true);
      expect(detail.id).toBe(DEMO_FAILURE_VERIFIED_ID);
      expect(detail.diagnosis.failure_class).toBe("rate_limit");
      expect(detail.patches).toHaveLength(1);
      expect(detail.replays).toHaveLength(1);
      const detailText = JSON.stringify(detail);
      for (const forbidden of [
        "tenant_id",
        "artifact_key",
        "audit_summary",
        '"traces"',
        '"llm_traces"',
      ]) {
        expect(detailText, forbidden).not.toContain(forbidden);
      }

      const refusedResponse = await fetch(
        `${base}/api/demo/failures/${DEMO_FAILURE_DIAGNOSED_ID}`,
      );
      expect(refusedResponse.status).toBe(200);
      const refused = (await refusedResponse.json()) as {
        ok: boolean;
        id: string;
        status: string;
        patch_refusal_reason: string | null;
        refusal_reason: string | null;
        diagnosis: { failure_class: string };
        patches: unknown[];
        replays: unknown[];
      };
      expect(refused).toMatchObject({
        ok: true,
        id: DEMO_FAILURE_DIAGNOSED_ID,
        status: "diagnosed",
        patch_refusal_reason: "credentials",
        refusal_reason: "credentials",
      });
      expect(refused.diagnosis.failure_class).toBe(
        "credential_or_permission",
      );
      expect(refused.patches).toEqual([]);
      expect(refused.replays).toEqual([]);

      const unknownDetail = await fetch(
        `${base}/api/demo/failures/00000000-0000-4000-8000-000000000099`,
      );
      expect(unknownDetail.status).toBe(404);
      expect(await unknownDetail.json()).toEqual({ error: "not_found" });

      const demoPost = await fetch(`${base}/api/demo`, { method: "POST" });
      expect(demoPost.status).toBe(405);
      expect(await demoPost.json()).toEqual({ error: "method_not_allowed" });

      for (const demoPath of ["/demo", "/demo/"]) {
        const demoHtml = await fetch(`${base}${demoPath}`, {
          redirect: "manual",
        });
        expect(demoHtml.status, demoPath).toBe(200);
        expect(demoHtml.headers.get("content-type") ?? "", demoPath).toContain(
          "text/html",
        );
        expect(await demoHtml.text(), demoPath).toContain("Demo data");
      }

      for (const path of [
        "/api/failures",
        "/api/instances",
        "/api/audit",
        "/api/reports/weekly",
        "/api/auth/me",
      ]) {
        const response = await fetch(`${base}${path}`);
        expect(response.status, path).toBe(401);
        expect(await response.json(), path).toEqual({ error: "unauthorized" });
      }

      const appRedirect = await fetch(`${base}/app`, { redirect: "manual" });
      expect(appRedirect.status).toBe(302);
      expect(appRedirect.headers.get("location")).toBe("/login");
      const instancesRedirect = await fetch(`${base}/instances`, {
        redirect: "manual",
      });
      expect(instancesRedirect.status).toBe(302);
      expect(instancesRedirect.headers.get("location")).toBe("/login");
      const approvalsRedirect = await fetch(`${base}/app/approvals`, {
        redirect: "manual",
      });
      expect(approvalsRedirect.status).toBe(302);
      expect(approvalsRedirect.headers.get("location")).toBe("/login");
      const auditRedirect = await fetch(`${base}/audit`, {
        redirect: "manual",
      });
      expect(auditRedirect.status).toBe(302);
      expect(auditRedirect.headers.get("location")).toBe("/login");
      const auditHintShell = await fetch(`${base}/audit`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(auditHintShell.status).toBe(200);
      expect(auditHintShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(await auditHintShell.text()).toContain("audit log shell");

      const appShell = await fetch(`${base}/app`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(appShell.status).toBe(200);
      expect(appShell.headers.get("content-type") ?? "").toContain("text/html");
      expect(await appShell.text()).toContain("authenticated app shell");

      const approvalsShell = await fetch(`${base}/app/approvals`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(approvalsShell.status).toBe(200);
      expect(approvalsShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(await approvalsShell.text()).toContain("approvals queue shell");

      const hintMe = await fetch(`${base}/api/auth/me`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(hintMe.status).toBe(401);
      expect(await hintMe.json()).toEqual({ error: "unauthorized" });

      for (const contentType of ["application/json", "application/x-www-form-urlencoded"]) {
        const malformedLogin = await fetch(`${base}/api/auth/login`, {
          method: "POST",
          headers: { "content-type": contentType },
          body: "{bad",
        });
        expect(malformedLogin.status, contentType).toBe(400);
        expect(await malformedLogin.json(), contentType).toEqual({ error: "invalid_request" });
      }

      const invalidLogin = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(invalidLogin.status).toBe(400);
      expect(await invalidLogin.json()).toEqual({ error: "invalid_request" });

      const wrongLogin = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "nobody@example.com", password: "wrong-password" }),
      });
      expect(wrongLogin.status).toBe(401);
      expect(await wrongLogin.json()).toEqual({ error: "invalid_credentials" });

      async function register(
        path: string,
        body: Record<string, unknown>,
      ): Promise<{
        status: number;
        token: string;
        cookies: string[];
        json: {
          tenant_id: string;
          tenant_slug: string;
          user_id: string;
          role: string;
          email: string;
        };
      }> {
        const response = await fetch(`${base}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await response.json()) as {
          tenant_id: string;
          tenant_slug: string;
          user_id: string;
          role: string;
          email: string;
        };
        const cookies = response.headers.getSetCookie();
        const setCookie = response.headers.get("set-cookie") ?? "";
        const match = /kintsugi_session=([^;]+)/.exec(setCookie);
        return {
          status: response.status,
          token: match?.[1] ?? "",
          cookies,
          json,
        };
      }

      const reservedDemo = await register("/api/auth/register", {
        email: "runtime-demo@example.test",
        password: "runtime-password-0",
        tenant_name: "Demo",
        tenant_slug: "demo",
      });
      expect(reservedDemo.status).toBe(409);
      expect(reservedDemo.token).toBe("");
      expect(reservedDemo.json).toEqual({ error: "tenant_exists" });

      const firstTenant = await register("/api/auth/register", {
        email: "runtime-one@example.test",
        password: "runtime-password-1",
        tenant_name: "Runtime One",
        tenant_slug: "runtime-one",
      });
      expect(firstTenant.status).toBe(201);
      expect(firstTenant.token).not.toBe("");
      expect(firstTenant.cookies).toHaveLength(2);
      expect(
        firstTenant.cookies.some((value) =>
          value.startsWith("kintsugi_session="),
        ),
      ).toBe(true);
      expect(
        firstTenant.cookies.some((value) =>
          value.startsWith("kintsugi_session_hint=1"),
        ),
      ).toBe(true);
      expect(firstTenant.json).toMatchObject({
        tenant_slug: "runtime-one",
        role: "owner",
        email: "runtime-one@example.test",
      });

      const firstAudit = await fetch(`${base}/api/audit`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(firstAudit.status).toBe(200);
      expect(firstAudit.headers.get("cache-control")).toBe("no-store");
      const firstAuditBody = (await firstAudit.json()) as {
        ok: boolean;
        events: Array<Record<string, unknown>>;
        audit_events: Array<Record<string, unknown>>;
      };
      expect(firstAuditBody.ok).toBe(true);
      expect(firstAuditBody.events).toHaveLength(1);
      expect(firstAuditBody.audit_events).toEqual(firstAuditBody.events);
      const firstAuditEvent = firstAuditBody.events[0];
      expect(firstAuditEvent).toMatchObject({
        tenant_id: firstTenant.json.tenant_id,
        actor: "runtime-one@example.test",
        action: "workspace_registered",
        target: firstTenant.json.tenant_id,
        prev_hash: "0".repeat(64),
      });
      expect(firstAuditEvent.hash).toMatch(/^[0-9a-f]{64}$/);
      const firstAuditEventId = String(firstAuditEvent.id);

      const firstVerify = await fetch(`${base}/api/audit/verify`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(firstVerify.status).toBe(200);
      expect(firstVerify.headers.get("cache-control")).toBe("no-store");
      expect(await firstVerify.text()).toBe('{"valid":true}');

      const secondTenant = await register("/api/auth/signup", {
        email: "runtime-two@example.test",
        password: "runtime-password-2",
        tenant_name: "Runtime Two",
        tenant_slug: "runtime-two",
      });
      expect(secondTenant.status).toBe(201);
      expect(secondTenant.json.tenant_id).not.toBe(firstTenant.json.tenant_id);

      const secondAudit = await fetch(`${base}/api/audit`, {
        headers: { cookie: `kintsugi_session=${secondTenant.token}` },
      });
      expect(secondAudit.status).toBe(200);
      expect(secondAudit.headers.get("cache-control")).toBe("no-store");
      const secondAuditBody = (await secondAudit.json()) as {
        events: Array<Record<string, unknown>>;
      };
      expect(secondAuditBody.events).toHaveLength(1);
      expect(secondAuditBody.events[0]).toMatchObject({
        tenant_id: secondTenant.json.tenant_id,
        actor: "runtime-two@example.test",
        action: "workspace_registered",
        target: secondTenant.json.tenant_id,
        prev_hash: "0".repeat(64),
      });
      expect(
        secondAuditBody.events.some((event) => event.id === firstAuditEventId),
      ).toBe(false);

      const firstAuditAfterSecond = await fetch(`${base}/api/audit`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      const firstEventsAfterSecond = (
        (await firstAuditAfterSecond.json()) as {
          events: Array<Record<string, unknown>>;
        }
      ).events;
      expect(firstEventsAfterSecond).toHaveLength(1);
      expect(
        firstEventsAfterSecond.some(
          (event) => event.tenant_id !== firstTenant.json.tenant_id,
        ),
      ).toBe(false);

      for (const token of [firstTenant.token, secondTenant.token]) {
        const verify = await fetch(`${base}/api/audit/verify`, {
          headers: { cookie: `kintsugi_session=${token}` },
        });
        expect(verify.status).toBe(200);
        expect(await verify.text()).toBe('{"valid":true}');
      }

      const auditSessionShell = await fetch(`${base}/audit`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(auditSessionShell.status).toBe(200);
      expect(await auditSessionShell.text()).toContain("audit log shell");
      expect(auditSessionShell.headers.get("set-cookie") ?? "").toContain(
        "kintsugi_session_hint=1",
      );

      for (const path of [
        "/api/failures",
        "/api/approvals",
        "/api/audit",
        "/api/reports/weekly",
      ]) {
        const response = await fetch(`${base}${path}`, {
          headers: { cookie: `kintsugi_session=${firstTenant.token}` },
        });
        expect(response.status, path).toBe(200);
      }
      const approvalsList = await fetch(`${base}/api/approvals`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(await approvalsList.json()).toEqual({
        ok: true,
        approvals: [],
        queue: [],
      });

      const firstMe = await fetch(`${base}/api/auth/me`, {
        headers: { cookie: `kintsugi_session=${firstTenant.token}` },
      });
      expect(firstMe.status).toBe(200);
      expect(await firstMe.json()).toEqual({
        tenant_id: firstTenant.json.tenant_id,
        user_id: firstTenant.json.user_id,
        role: "owner",
      });

      const secondMe = await fetch(`${base}/api/auth/me`, {
        headers: { cookie: `kintsugi_session=${secondTenant.token}` },
      });
      expect(secondMe.status).toBe(200);
      expect(await secondMe.json()).toEqual({
        tenant_id: secondTenant.json.tenant_id,
        user_id: secondTenant.json.user_id,
        role: "owner",
      });

      const registeredLogin = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "runtime-one@example.test",
          password: "runtime-password-1",
          tenant_slug: "runtime-one",
        }),
      });
      expect(registeredLogin.status).toBe(200);
      expect(await registeredLogin.json()).toEqual({
        tenant_id: firstTenant.json.tenant_id,
        user_id: firstTenant.json.user_id,
        role: "owner",
      });

      const sessionCookie = `kintsugi_session=${firstTenant.token}`;
      const missingPatchId = "99999999-9999-4999-8999-999999999991";
      const missingPatch = await fetch(`${base}/api/patches/${missingPatchId}`, {
        headers: { cookie: sessionCookie },
      });
      expect(missingPatch.status).toBe(404);
      expect(await missingPatch.json()).toEqual({ error: "not_found" });

      const malformedReject = await fetch(
        `${base}/api/patches/${missingPatchId}/reject`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
          },
          body: "{bad",
        },
      );
      expect(malformedReject.status).toBe(400);
      expect(await malformedReject.json()).toEqual({ error: "invalid_request" });

      const instanceList = await fetch(`${base}/api/instances`, {
        headers: { cookie: sessionCookie },
      });
      expect(instanceList.status).toBe(200);
      expect(await instanceList.json()).toEqual({ instances: [] });

      const runtimeApiKey = ["runtime", "-n8n-", "api-key"].join("");
      const instanceCreate = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({
          label: "Runtime n8n",
          base_url: base,
          api_key: runtimeApiKey,
        }),
      });
      expect(instanceCreate.status).toBe(201);
      const created = (await instanceCreate.json()) as {
        id: string;
        status: string;
        hook_url: string;
        webhook_token: string;
        webhook_secret: string;
        health_status: string;
      };
      expect(created.id).not.toBe("");
      expect(created.status).toBe("active");
      expect(created.health_status).toBe("unreachable");
      expect(created.hook_url).toContain(`/hooks/${created.webhook_token}`);
      expect(created.webhook_secret).not.toBe("");
      expect(JSON.stringify(created)).not.toContain(runtimeApiKey);

      const errorWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow`,
        { headers: { cookie: sessionCookie } },
      );
      expect(errorWorkflow.status).toBe(200);
      expect(errorWorkflow.headers.get("content-disposition")).toBe(
        'attachment; filename="kintsugi-error-workflow.json"',
      );
      const workflow = (await errorWorkflow.json()) as {
        nodes: Array<{ type: string; parameters: Record<string, unknown> }>;
      };
      expect(
        workflow.nodes.some(
          (node) => node.type === "n8n-nodes-base.errorTrigger",
        ),
      ).toBe(true);
      const placeholderHttp = workflow.nodes.find(
        (node) => node.type === "n8n-nodes-base.httpRequest",
      );
      expect(placeholderHttp?.parameters).toMatchObject({
        method: "POST",
        url: `${base}/hooks/REPLACE_WITH_WEBHOOK_TOKEN`,
      });

      const queriedWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow` +
          `?token=${created.webhook_token}&secret=${created.webhook_secret}`,
        { headers: { cookie: sessionCookie } },
      );
      expect(queriedWorkflow.status).toBe(200);
      const queriedRaw = await queriedWorkflow.text();
      expect(queriedRaw).not.toContain(created.webhook_token);
      expect(queriedRaw).not.toContain(created.webhook_secret);
      const queried = JSON.parse(queriedRaw) as {
        nodes: Array<{ type: string; parameters: Record<string, unknown> }>;
      };
      const queriedHttp = queried.nodes.find(
        (node) => node.type === "n8n-nodes-base.httpRequest",
      );
      expect(queriedHttp?.parameters).toMatchObject({
        url: `${base}/hooks/REPLACE_WITH_WEBHOOK_TOKEN`,
      });
      const queriedHeaders = queriedHttp?.parameters.headerParameters as {
        parameters: Array<{ name: string; value: string }>;
      };
      expect(queriedHeaders.parameters).toContainEqual({
        name: "x-kintsugi-secret",
        value: "REPLACE_WITH_WEBHOOK_SECRET",
      });

      const substitutedWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow`,
        {
          headers: {
            cookie: sessionCookie,
            "x-kintsugi-webhook-token": created.webhook_token,
            "x-kintsugi-webhook-secret": created.webhook_secret,
          },
        },
      );
      expect(substitutedWorkflow.status).toBe(200);
      const substituted = (await substitutedWorkflow.json()) as {
        nodes: Array<{ type: string; parameters: Record<string, unknown> }>;
      };
      const substitutedHttp = substituted.nodes.find(
        (node) => node.type === "n8n-nodes-base.httpRequest",
      );
      expect(substitutedHttp?.parameters).toMatchObject({
        url: `http://127.0.0.1:${port}/hooks/${created.webhook_token}`,
      });
      const headerParameters = substitutedHttp?.parameters.headerParameters as {
        parameters: Array<{ name: string; value: string }>;
      };
      expect(headerParameters.parameters).toContainEqual({
        name: "x-kintsugi-secret",
        value: created.webhook_secret,
      });

      const rotatedInstance = await fetch(
        `${base}/api/instances/${created.id}/rotate-key`,
        { method: "POST", headers: { cookie: sessionCookie } },
      );
      expect(rotatedInstance.status).toBe(200);
      const rotated = (await rotatedInstance.json()) as {
        rotated: boolean;
        webhook_secret: string;
      };
      expect(rotated.rotated).toBe(true);
      expect(rotated.webhook_secret).not.toBe(created.webhook_secret);

      const disconnectedInstance = await fetch(
        `${base}/api/instances/${created.id}`,
        { method: "DELETE", headers: { cookie: sessionCookie } },
      );
      expect(disconnectedInstance.status).toBe(200);
      expect(await disconnectedInstance.json()).toEqual({
        ok: true,
        id: created.id,
        status: "disconnected",
      });

      const disconnectedWorkflow = await fetch(
        `${base}/api/instances/${created.id}/error-workflow`,
        { headers: { cookie: sessionCookie } },
      );
      expect(disconnectedWorkflow.status).toBe(404);
      expect(await disconnectedWorkflow.json()).toEqual({ error: "not_found" });

      const instanceAuditResponse = await fetch(`${base}/api/audit`, {
        headers: { cookie: sessionCookie },
      });
      expect(instanceAuditResponse.status).toBe(200);
      const instanceAuditBody = (await instanceAuditResponse.json()) as {
        events: Array<{
          action: string;
          actor: string | null;
          target: string | null;
          payload: Record<string, unknown>;
        }>;
      };
      const instanceAuditActions = instanceAuditBody.events
        .filter((event) => event.target === created.id)
        .map((event) => event.action);
      expect(instanceAuditActions).toEqual(
        expect.arrayContaining([
          "instance_created",
          "instance_key_rotated",
          "instance_disconnected",
        ]),
      );
      const disconnectedAudit = instanceAuditBody.events.find(
        (event) =>
          event.action === "instance_disconnected" &&
          event.target === created.id,
      );
      expect(disconnectedAudit?.payload).toMatchObject({
        instance_id: created.id,
        from: "active",
        to: "disconnected",
        event: "instance_disconnected",
      });
      expect(disconnectedAudit?.actor).not.toBeNull();
      const instanceAuditVerify = await fetch(`${base}/api/audit/verify`, {
        headers: { cookie: sessionCookie },
      });
      expect(instanceAuditVerify.status).toBe(200);
      expect(await instanceAuditVerify.text()).toBe('{"valid":true}');

      const instancesShell = await fetch(`${base}/instances`, {
        headers: { cookie: sessionCookie },
      });
      expect(instancesShell.status).toBe(200);
      expect(instancesShell.headers.get("set-cookie") ?? "").toContain(
        "kintsugi_session_hint=1",
      );
      expect(await instancesShell.text()).toContain("instances onboarding shell");

      const unknownHook = await fetch(`${base}/hooks/unknown`, { method: "POST" });
      expect(unknownHook.status).toBe(404);
      expect(await unknownHook.json()).toEqual({ error: "not_found" });

      const landing = await fetch(`${base}/`);
      expect(landing.status).toBe(200);
      expect(landing.headers.get("content-type") ?? "").toContain("text/html");
      expect(await landing.text()).toContain("runtime web shell");
      const landingCookies = landing.headers.getSetCookie();
      expect(landingCookies).toHaveLength(2);
      expect(
        landingCookies.some((value) =>
          value.startsWith("kintsugi_demo_preview=1"),
        ),
      ).toBe(true);
      expect(
        landingCookies.some((value) =>
          value.startsWith("kintsugi_session_hint=1"),
        ),
      ).toBe(true);
      const previewCookie = landingCookies
        .map((value) => value.split(";")[0])
        .join("; ");

      const benchShell = await fetch(`${base}/bench`);
      expect(benchShell.status).toBe(200);
      expect(benchShell.headers.get("set-cookie")).toBeNull();

      for (const [path, expected] of [
        ["/app", "authenticated app shell"],
        ["/failures", "failure queue shell"],
        ["/app/failures/abc", "failure detail shell"],
      ] as const) {
        const response = await fetch(`${base}${path}`, {
          headers: { cookie: previewCookie },
          redirect: "manual",
        });
        expect(response.status, path).toBe(200);
        expect(response.headers.get("content-type") ?? "", path).toContain(
          "text/html",
        );
        expect(await response.text(), path).toContain(expected);
      }

      const previewMe = await fetch(`${base}/api/auth/me`, {
        headers: { cookie: previewCookie },
      });
      expect(previewMe.status).toBe(200);
      expect(await previewMe.json()).toEqual({
        tenant_id: DEMO_TENANT_ID,
        user_id: DEMO_PREVIEW_USER_ID,
        role: "member",
        preview: true,
      });

      const previewFailures = await fetch(`${base}/api/failures`, {
        headers: { cookie: previewCookie },
      });
      expect(previewFailures.status).toBe(200);
      const previewFailureBody = (await previewFailures.json()) as {
        failures: Array<{ id: string }>;
      };
      expect(previewFailureBody.failures).toHaveLength(3);
      expect(previewFailureBody.failures.map((failure) => failure.id)).toEqual(
        expect.arrayContaining([
          DEMO_FAILURE_VERIFIED_ID,
          DEMO_FAILURE_PATCHED_ID,
          DEMO_FAILURE_DIAGNOSED_ID,
        ]),
      );

      const previewDetail = await fetch(
        `${base}/api/failures/${DEMO_FAILURE_VERIFIED_ID}`,
        { headers: { cookie: previewCookie } },
      );
      expect(previewDetail.status).toBe(200);
      const previewDetailBody = (await previewDetail.json()) as {
        id: string;
        diagnosis: unknown;
        patches: unknown[];
        replays: unknown[];
      };
      expect(previewDetailBody.id).toBe(DEMO_FAILURE_VERIFIED_ID);
      expect(previewDetailBody.diagnosis).not.toBeNull();
      expect(previewDetailBody.patches).toHaveLength(1);
      expect(previewDetailBody.replays).toHaveLength(1);

      const previewMutation = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: previewCookie,
        },
        body: JSON.stringify({}),
      });
      expect(previewMutation.status).toBe(403);
      expect(await previewMutation.json()).toEqual({ error: "demo_read_only" });

      const previewLogout = await fetch(`${base}/api/auth/logout`, {
        method: "POST",
        headers: { cookie: previewCookie },
      });
      expect(previewLogout.status).toBe(200);
      expect(await previewLogout.json()).toEqual({ ok: true });
      const logoutCookies = previewLogout.headers.getSetCookie();
      for (const prefix of [
        "kintsugi_demo_preview=;",
        "kintsugi_session_hint=;",
        "kintsugi_session=;",
      ]) {
        expect(
          logoutCookies.some((value) => value.startsWith(prefix)),
          prefix,
        ).toBe(true);
      }

      const dashboard = await fetch(`${base}/dashboard`);
      expect(dashboard.status).toBe(200);
      expect(dashboard.headers.get("content-type") ?? "").toContain("text/html");
      expect(await dashboard.text()).toContain("kintsugi dashboard");

      const malformedHook = await fetch(`${base}/error-hook`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{broken",
      });
      expect(malformedHook.status).toBe(400);
      expect(await malformedHook.json()).toEqual({ ok: false, error: "invalid JSON" });

      const result = await stopWithSignal(spawned, "SIGTERM", 8000);
      expect(result.code).toBe(0);
      expect(result.signal).toBeNull();
      expect(result.logs).toContain("kintsugi receiver stopping (SIGTERM)");
      expect(result.logs).toContain('"database_mode":"embedded"');
    } finally {
      await killIfRunning(spawned);
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
