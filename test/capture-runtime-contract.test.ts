import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startFakeN8n } from "../apps/server/test/reliability/support/fake-n8n.js";
import {
  buildReceiverEnv,
  freePort,
  killIfRunning,
  sleep,
  spawnReceiver,
  waitForHealthy,
} from "./support/spawned-runtime.js";

/**
 * Issue #343 black-box contract: the shipped unified receiver entrypoint issues
 * hook credentials, enforces signed hook intake (401/400/413, idempotent
 * created:false), exposes the synthetic test-failure route, and runs the
 * capture/redaction/timeline pipeline through its embedded worker.
 */

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface RegisteredTenant {
  status: number;
  token: string;
  tenant_id: string;
}

interface CreatedInstance {
  id: string;
  status: string;
  hook_url: string;
  webhook_token: string;
  webhook_secret: string;
}

interface HookAck {
  ok: boolean;
  failure_id: string;
  created: boolean;
}

interface FailureDiagnosis {
  failure_class: string | null;
  rule_hits: string[];
  evidence: unknown[];
}

interface FailurePatch {
  status: string;
  risk_level?: string | null;
  ops?: Array<Record<string, unknown>> | null;
}

interface FailureDetail {
  id: string;
  status: string;
  timeline: Array<{
    name: string;
    type: string;
    status: string;
    error_message?: string | null;
  }> | null;
  payload: unknown;
  diagnosis?: FailureDiagnosis | null;
  patches?: FailurePatch[];
}

interface FailureList {
  failures: Array<{ id: string }>;
}

interface AuditEvent {
  action: string;
  actor: string | null;
  target: string | null;
  payload: Record<string, unknown>;
}

interface AuditList {
  events: AuditEvent[];
  audit_events: AuditEvent[];
}

describe("signed capture intake and synthetic test failure on the unified runtime", () => {
  it("issues hook credentials, enforces capture errors/idempotency, and runs capture through the worker", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(join(tmpdir(), "kintsugi-capture-contract-artifacts-"));
    const webRoot = mkdtempSync(join(tmpdir(), "kintsugi-capture-contract-web-"));
    const apiKey = ["capture-runtime", "-n8n-", "api-key"].join("");
    const fakeN8n = await startFakeN8n({ apiKey });
    const spawned = spawnReceiver(
      buildReceiverEnv({
        port,
        pgPort,
        artifactsDir,
        webRoot,
        overrides: {
          KINTSUGI_SEED_DEMO: "0",
          KINTSUGI_HOOK_MAX_BYTES: "1024",
          KINTSUGI_HOOK_RATE_LIMIT: "100",
          KINTSUGI_HOOK_RATE_WINDOW_MS: "60000",
        },
      }),
    );
    const base = `http://127.0.0.1:${port}`;
    try {
      await waitForHealthy(spawned, port);

      const registerResponse = await fetch(`${base}/api/auth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "capture-contract@example.test",
          password: "capture-contract-password",
          tenant_name: "Capture Contract",
          tenant_slug: "capture-contract",
        }),
      });
      expect(registerResponse.status).toBe(201);
      const setCookie = registerResponse.headers.get("set-cookie") ?? "";
      const tokenMatch = /kintsugi_session=([^;]+)/.exec(setCookie);
      const registered = await readJson<RegisteredTenant>(registerResponse);
      expect(registered.tenant_id).not.toBe("");
      expect(tokenMatch?.[1]).toBeTruthy();
      const sessionCookie = `kintsugi_session=${tokenMatch?.[1] ?? ""}`;

      const createResponse = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
        },
        body: JSON.stringify({
          label: "Capture Contract n8n",
          base_url: fakeN8n.url,
          api_key: apiKey,
        }),
      });
      expect(createResponse.status).toBe(201);
      const created = await readJson<CreatedInstance>(createResponse);
      expect(created.id).not.toBe("");
      expect(created.status).toBe("active");
      expect(created.hook_url).toContain(`/hooks/${created.webhook_token}`);
      expect(created.webhook_token).not.toBe("");
      expect(created.webhook_secret).not.toBe("");
      expect(JSON.stringify(created)).not.toContain(apiKey);

      const hookUrl = `${base}/hooks/${created.webhook_token}`;
      const hookHeaders = {
        "content-type": "application/json",
        "x-kintsugi-secret": created.webhook_secret,
      };
      const authBody = JSON.stringify({ execution_id: "exec-auth-probe" });

      const wrongSecret = await fetch(hookUrl, {
        method: "POST",
        headers: { ...hookHeaders, "x-kintsugi-secret": "wrong-secret" },
        body: authBody,
      });
      expect(wrongSecret.status).toBe(401);
      expect(await wrongSecret.json()).toEqual({ error: "unauthorized" });

      const missingSecret = await fetch(hookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: authBody,
      });
      expect(missingSecret.status).toBe(401);
      expect(await missingSecret.json()).toEqual({ error: "unauthorized" });

      const malformed = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: "{bad json",
      });
      expect(malformed.status).toBe(400);
      expect(await malformed.json()).toEqual({ error: "invalid_request" });

      const oversizeBody = JSON.stringify({
        execution_id: "exec-oversize",
        pad: "x".repeat(2048),
      });
      expect(Buffer.byteLength(oversizeBody)).toBeGreaterThan(1024);

      const unauthOversize = await fetch(hookUrl, {
        method: "POST",
        headers: { ...hookHeaders, "x-kintsugi-secret": "wrong-secret" },
        body: oversizeBody,
      });
      expect(unauthOversize.status).toBe(401);
      expect(await unauthOversize.json()).toEqual({ error: "unauthorized" });

      const unknownOversize = await fetch(
        `${base}/hooks/whk_unknown_oversize_token`,
        {
          method: "POST",
          headers: hookHeaders,
          body: oversizeBody,
        },
      );
      expect(unknownOversize.status).toBe(404);
      expect(await unknownOversize.json()).toEqual({ error: "not_found" });

      const oversize = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: oversizeBody,
      });
      expect(oversize.status).toBe(413);
      expect(await oversize.json()).toEqual({ error: "payload_too_large" });

      const rawSecretValue = "raw-hook-secret-value-9431";
      const hookPayload = JSON.stringify({
        execution_id: "exec-capture-contract-1",
        workflow: { id: fakeN8n.workflowId },
        error: { message: "Request failed with status code 401" },
        api_key: rawSecretValue,
        credentials: { http: { token: "nested-credentials-secret" } },
      });
      const firstHook = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: hookPayload,
      });
      expect(firstHook.status).toBe(200);
      const firstAck = await readJson<HookAck>(firstHook);
      expect(firstAck.ok).toBe(true);
      expect(firstAck.created).toBe(true);
      expect(firstAck.failure_id).not.toBe("");

      const duplicateHook = await fetch(hookUrl, {
        method: "POST",
        headers: hookHeaders,
        body: hookPayload,
      });
      expect(duplicateHook.status).toBe(200);
      expect(await duplicateHook.json()).toEqual({
        ok: true,
        failure_id: firstAck.failure_id,
        created: false,
      });

      const unauthTestFailure = await fetch(
        `${base}/api/instances/${created.id}/test-failure`,
        { method: "POST" },
      );
      expect(unauthTestFailure.status).toBe(401);
      expect(await unauthTestFailure.json()).toEqual({ error: "unauthorized" });

      const malformedTestFailure = await fetch(
        `${base}/api/instances/not-a-uuid/test-failure`,
        { method: "POST", headers: { cookie: sessionCookie } },
      );
      expect(malformedTestFailure.status).toBe(404);
      expect(await malformedTestFailure.json()).toEqual({ error: "not_found" });

      const testFailure = await fetch(
        `${base}/api/instances/${created.id}/test-failure`,
        { method: "POST", headers: { cookie: sessionCookie } },
      );
      expect(testFailure.status).toBe(200);
      const testAck = await readJson<HookAck>(testFailure);
      expect(testAck.ok).toBe(true);
      expect(testAck.created).toBe(true);
      expect(testAck.failure_id).not.toBe("");
      expect(testAck.failure_id).not.toBe(firstAck.failure_id);

      const auditResponse = await fetch(`${base}/api/audit`, {
        headers: { cookie: sessionCookie },
      });
      expect(auditResponse.status).toBe(200);
      const auditList = await readJson<AuditList>(auditResponse);
      expect(auditList.events).toEqual(auditList.audit_events);
      const instanceCreatedEvent = auditList.events.find(
        (event) =>
          event.action === "instance_created" && event.target === created.id,
      );
      expect(instanceCreatedEvent).toMatchObject({
        action: "instance_created",
        target: created.id,
        payload: { instance_id: created.id },
      });
      const captureEvents = auditList.events.filter(
        (event) =>
          event.action === "failure_captured" &&
          event.payload.failure_id === firstAck.failure_id,
      );
      expect(captureEvents).toHaveLength(1);
      expect(captureEvents[0]).toMatchObject({
        action: "failure_captured",
        target: firstAck.failure_id,
        actor: "webhook",
        payload: {
          failure_id: firstAck.failure_id,
          instance_id: created.id,
          execution_id: "exec-capture-contract-1",
          workflow_id: fakeN8n.workflowId,
          event: "failure_captured",
          action: "capture_failure",
          stage: "capture",
          actor: "webhook",
          source: "webhook",
        },
      });
      const serializedCaptureEvent = JSON.stringify(captureEvents[0]);
      expect(serializedCaptureEvent).not.toContain(rawSecretValue);
      expect(serializedCaptureEvent).not.toContain("credentials");
      const testFailureEvent = auditList.events.find(
        (event) =>
          event.action === "test_failure_created" &&
          event.payload.failure_id === testAck.failure_id,
      );
      expect(testFailureEvent).toMatchObject({
        action: "test_failure_created",
        target: testAck.failure_id,
        payload: {
          failure_id: testAck.failure_id,
          instance_id: created.id,
          synthetic: true,
          action: "create_test_failure",
          event: "test_failure_created",
          stage: "capture",
        },
      });
      expect(testFailureEvent?.actor).not.toBeNull();
      const verifyResponse = await fetch(`${base}/api/audit/verify`, {
        headers: { cookie: sessionCookie },
      });
      expect(verifyResponse.status).toBe(200);
      expect(await verifyResponse.text()).toBe('{"valid":true}');

      const testFailureDetail = await fetch(
        `${base}/api/failures/${testAck.failure_id}`,
        { headers: { cookie: sessionCookie } },
      );
      expect(testFailureDetail.status).toBe(200);

      let detail: FailureDetail | null = null;
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        const response = await fetch(
          `${base}/api/failures/${firstAck.failure_id}`,
          { headers: { cookie: sessionCookie } },
        );
        expect(response.status).toBe(200);
        const candidate = await readJson<FailureDetail>(response);
        if (
          (candidate.status === "diagnosed" || candidate.status === "patched") &&
          Array.isArray(candidate.timeline) &&
          candidate.timeline.length > 0
        ) {
          detail = candidate;
          break;
        }
        await sleep(200);
      }
      expect(
        detail,
        `failure did not reach diagnosed/patched with a timeline:\n${spawned.logs()}`,
      ).not.toBeNull();
      const settled = detail as FailureDetail;
      expect(settled.id).toBe(firstAck.failure_id);
      expect(["diagnosed", "patched"]).toContain(settled.status);
      expect(Array.isArray(settled.timeline)).toBe(true);
      expect(settled.timeline?.some((node) => node.name === "HTTP Request")).toBe(true);

      const payloadText = JSON.stringify(settled.payload);
      expect(payloadText).not.toContain(rawSecretValue);
      expect(payloadText).not.toContain('"credentials"');
      expect(payloadText).toContain("[REDACTED]");

      const listResponse = await fetch(`${base}/api/failures`, {
        headers: { cookie: sessionCookie },
      });
      expect(listResponse.status).toBe(200);
      const list = await readJson<FailureList>(listResponse);
      expect(
        list.failures.filter((failure) => failure.id === firstAck.failure_id),
      ).toHaveLength(1);

      let syntheticDetail: FailureDetail | null = null;
      const syntheticDeadline = Date.now() + 25_000;
      while (Date.now() < syntheticDeadline) {
        const response = await fetch(
          `${base}/api/failures/${testAck.failure_id}`,
          { headers: { cookie: sessionCookie } },
        );
        expect(response.status).toBe(200);
        const candidate = await readJson<FailureDetail>(response);
        if (
          candidate.status === "patched" &&
          candidate.diagnosis !== null &&
          candidate.diagnosis !== undefined &&
          Array.isArray(candidate.patches) &&
          candidate.patches.length > 0
        ) {
          syntheticDetail = candidate;
          break;
        }
        await sleep(200);
      }
      expect(
        syntheticDetail,
        `synthetic test failure did not reach patched with diagnosis/patches:\n${spawned.logs()}`,
      ).not.toBeNull();
      const synthetic = syntheticDetail as FailureDetail;
      expect(synthetic.status).toBe("patched");
      expect(
        synthetic.timeline?.some(
          (node) =>
            node.name === "HTTP Request" &&
            node.status === "error" &&
            (node.error_message ?? "").includes("429"),
        ),
      ).toBe(true);
      expect(synthetic.diagnosis?.failure_class).toBe("rate_limit");
      expect(synthetic.diagnosis?.rule_hits).toContain("http_429");
      expect(synthetic.diagnosis?.evidence.length ?? 0).toBeGreaterThan(0);
      expect(
        synthetic.patches?.some((patch) =>
          (patch.ops ?? []).some(
            (op) => op.op === "set_retry" && op.nodeId === "HTTP Request",
          ),
        ),
      ).toBe(true);

      const snapshot = fakeN8n.snapshot();
      expect(snapshot.executionFetches).toBeGreaterThanOrEqual(1);
      expect(snapshot.workflowReads).toBeGreaterThanOrEqual(1);
    } finally {
      await killIfRunning(spawned);
      await fakeN8n.close();
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
