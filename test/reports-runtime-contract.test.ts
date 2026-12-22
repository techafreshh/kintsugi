import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startFakeN8n } from "../apps/server/test/reliability/support/fake-n8n.js";
import {
  buildReceiverEnv,
  freePort,
  killIfRunning,
  spawnReceiver,
  waitForHealthy,
} from "./support/spawned-runtime.js";

/**
 * Issue #348 black-box contract: the shipped unified receiver serves
 * tenant-scoped weekly reliability JSON/CSV (authenticated, empty and
 * populated shapes, cross-tenant isolation) and guards the `/reports` shell
 * behind the session/hint cookie contract.
 */

const WEEKLY_CSV_HEADER = "week,failures,fix_rate,mttr_minutes";

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface RegisteredTenant {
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

interface WeeklyTopWorkflow {
  workflow_id: string;
  workflowId: string;
  name: string;
  failures: number;
  count: number;
}

interface WeeklyBucket {
  week: string;
  week_start: string;
  failures: number;
  fix_rate: number;
  mttr_minutes: number;
}

interface WeeklyReportBody {
  ok: boolean;
  week: string;
  week_start: string;
  failures: number;
  fixed_failures: number;
  fix_rate: number;
  mttr_minutes: number;
  replay_accuracy: number;
  top_workflows: WeeklyTopWorkflow[];
  weeks: WeeklyBucket[];
}

async function registerTenant(
  base: string,
  input: { email: string; password: string; name: string; slug: string },
): Promise<{ tenantId: string; token: string; response: Response }> {
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      password: input.password,
      tenant_name: input.name,
      tenant_slug: input.slug,
    }),
  });
  const setCookie = response.headers.get("set-cookie") ?? "";
  const token = /kintsugi_session=([^;]+)/.exec(setCookie)?.[1] ?? "";
  const registered = await readJson<RegisteredTenant>(response);
  return { tenantId: registered.tenant_id, token, response };
}

describe("weekly reports and /reports shell on the unified runtime", () => {
  it("serves tenant-scoped weekly JSON/CSV and guards the exported reports shell", async () => {
    const port = await freePort();
    const pgPort = await freePort();
    const artifactsDir = mkdtempSync(
      join(tmpdir(), "kintsugi-reports-contract-artifacts-"),
    );
    const webRoot = mkdtempSync(
      join(tmpdir(), "kintsugi-reports-contract-web-"),
    );
    mkdirSync(join(webRoot, "reports"), { recursive: true });
    writeFileSync(
      join(webRoot, "reports", "index.html"),
      "<!DOCTYPE html><html><head><title>Kintsugi reports</title></head><body>weekly reports shell</body></html>",
    );
    const apiKey = ["reports-runtime", "-n8n-", "api-key"].join("");
    const fakeN8n = await startFakeN8n({
      apiKey,
      failure: { statusCode: 429, message: "Request failed with status code 429" },
    });
    const spawned = spawnReceiver(
      buildReceiverEnv({
        port,
        pgPort,
        artifactsDir,
        webRoot,
        overrides: {
          KINTSUGI_SEED_DEMO: "0",
          KINTSUGI_HOOK_MAX_BYTES: "4096",
          KINTSUGI_HOOK_RATE_LIMIT: "100",
          KINTSUGI_HOOK_RATE_WINDOW_MS: "60000",
        },
      }),
    );
    const base = `http://127.0.0.1:${port}`;
    try {
      await waitForHealthy(spawned, port);

      for (const path of ["/api/reports/weekly", "/api/reports/weekly.csv"]) {
        const unauthenticated = await fetch(`${base}${path}`);
        expect(unauthenticated.status, path).toBe(401);
        expect(await unauthenticated.json(), path).toEqual({
          error: "unauthorized",
        });
      }

      const tenantA = await registerTenant(base, {
        email: "reports-contract-a@example.test",
        password: "reports-contract-password-a",
        name: "Reports Contract A",
        slug: "reports-contract-a",
      });
      expect(tenantA.response.status).toBe(201);
      expect(tenantA.tenantId).not.toBe("");
      expect(tenantA.token).not.toBe("");
      const sessionA = `kintsugi_session=${tenantA.token}`;

      const emptyResponse = await fetch(`${base}/api/reports/weekly`, {
        headers: { cookie: sessionA },
      });
      expect(emptyResponse.status).toBe(200);
      const empty = await readJson<WeeklyReportBody>(emptyResponse);
      expect(empty.ok).toBe(true);
      expect(empty.week).toMatch(/^\d{4}-W\d{2}$/);
      expect(empty.week_start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(empty).toMatchObject({
        failures: 0,
        fixed_failures: 0,
        fix_rate: 0,
        mttr_minutes: 0,
        replay_accuracy: 0,
        top_workflows: [],
        weeks: [],
      });

      const emptyCsvResponse = await fetch(`${base}/api/reports/weekly.csv`, {
        headers: { cookie: sessionA },
      });
      expect(emptyCsvResponse.status).toBe(200);
      expect(emptyCsvResponse.headers.get("content-type") ?? "").toContain(
        "text/csv",
      );
      expect(
        emptyCsvResponse.headers.get("content-disposition") ?? "",
      ).toContain('filename="weekly-report.csv"');
      expect(await emptyCsvResponse.text()).toBe(
        `${WEEKLY_CSV_HEADER}\n${empty.week},0,0,0\n`,
      );

      const createResponse = await fetch(`${base}/api/instances`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: sessionA },
        body: JSON.stringify({
          label: "Reports Contract n8n",
          base_url: fakeN8n.url,
          api_key: apiKey,
        }),
      });
      expect(createResponse.status).toBe(201);
      const created = await readJson<CreatedInstance>(createResponse);
      expect(created.status).toBe("active");
      expect(created.hook_url).toContain(`/hooks/${created.webhook_token}`);
      expect(created.webhook_token).not.toBe("");
      expect(created.webhook_secret).not.toBe("");

      const workflowName = "Reports Contract Flow";
      const hookResponse = await fetch(
        `${base}/hooks/${created.webhook_token}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-kintsugi-secret": created.webhook_secret,
          },
          body: JSON.stringify({
            execution_id: "exec-reports-contract-1",
            workflow_id: fakeN8n.workflowId,
            workflow_name: workflowName,
            workflow: { id: fakeN8n.workflowId, name: workflowName },
            error: { message: "Request failed with status code 429" },
            error_message: "Request failed with status code 429",
          }),
        },
      );
      expect(hookResponse.status).toBe(200);
      const ack = await readJson<HookAck>(hookResponse);
      expect(ack.ok).toBe(true);
      expect(ack.created).toBe(true);
      expect(ack.failure_id).not.toBe("");

      const populatedResponse = await fetch(`${base}/api/reports/weekly`, {
        headers: { cookie: sessionA },
      });
      expect(populatedResponse.status).toBe(200);
      const populated = await readJson<WeeklyReportBody>(populatedResponse);
      expect(populated).toMatchObject({
        ok: true,
        failures: 1,
        fixed_failures: 0,
        fix_rate: 0,
        replay_accuracy: 0,
      });
      expect(populated.top_workflows).toContainEqual({
        workflow_id: fakeN8n.workflowId,
        workflowId: fakeN8n.workflowId,
        name: workflowName,
        failures: 1,
        count: 1,
      });
      expect(populated.weeks).toHaveLength(1);
      expect(populated.weeks[0]).toMatchObject({
        week: populated.week,
        failures: 1,
      });
      expect(populated.weeks[0]?.week_start).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const populatedCsvResponse = await fetch(
        `${base}/api/reports/weekly.csv`,
        { headers: { cookie: sessionA } },
      );
      expect(populatedCsvResponse.status).toBe(200);
      expect(populatedCsvResponse.headers.get("content-type") ?? "").toContain(
        "text/csv",
      );
      expect(await populatedCsvResponse.text()).toBe(
        `${WEEKLY_CSV_HEADER}\n${populated.week},1,0,0\n`,
      );

      const tenantB = await registerTenant(base, {
        email: "reports-contract-b@example.test",
        password: "reports-contract-password-b",
        name: "Reports Contract B",
        slug: "reports-contract-b",
      });
      expect(tenantB.response.status).toBe(201);
      expect(tenantB.tenantId).not.toBe(tenantA.tenantId);
      const sessionB = `kintsugi_session=${tenantB.token}`;
      const tenantBResponse = await fetch(`${base}/api/reports/weekly`, {
        headers: { cookie: sessionB },
      });
      expect(tenantBResponse.status).toBe(200);
      const tenantBReport = await readJson<WeeklyReportBody>(tenantBResponse);
      expect(tenantBReport).toMatchObject({
        ok: true,
        failures: 0,
        fixed_failures: 0,
        fix_rate: 0,
        top_workflows: [],
        weeks: [],
      });
      const tenantBText = JSON.stringify(tenantBReport);
      expect(tenantBText).not.toContain(workflowName);
      expect(tenantBText).not.toContain(fakeN8n.workflowId);

      const reportsRedirect = await fetch(`${base}/reports`, {
        redirect: "manual",
      });
      expect(reportsRedirect.status).toBe(302);
      expect(reportsRedirect.headers.get("location")).toBe("/login");

      const reportsHintShell = await fetch(`${base}/reports`, {
        headers: { cookie: "kintsugi_session_hint=1" },
      });
      expect(reportsHintShell.status).toBe(200);
      expect(reportsHintShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(await reportsHintShell.text()).toContain("weekly reports shell");

      const reportsSessionShell = await fetch(`${base}/reports`, {
        headers: { cookie: sessionA },
      });
      expect(reportsSessionShell.status).toBe(200);
      expect(reportsSessionShell.headers.get("content-type") ?? "").toContain(
        "text/html",
      );
      expect(reportsSessionShell.headers.get("set-cookie") ?? "").toContain(
        "kintsugi_session_hint=1",
      );
      expect(await reportsSessionShell.text()).toContain("weekly reports shell");
    } finally {
      await killIfRunning(spawned);
      await fakeN8n.close();
      rmSync(artifactsDir, { recursive: true, force: true });
      rmSync(webRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
