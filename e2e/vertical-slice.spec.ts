/**
 * Playwright vertical-slice E2E (issue #112): drives the real built v2 API,
 * worker, and static web export through one loopback origin. It logs in,
 * onboards an instance through the UI, sends a signed test failure through
 * `POST /hooks/:token`, waits for deterministic capture/diagnosis/patch
 * planning, runs a runner replay through a signed-token fake, approves and
 * publishes against the fake n8n API (exactly one publish), waits for the
 * follow-up successful execution to mark the failure verified, and captures
 * desktop + 390px screenshots of the approvals and verified failure detail.
 */
import { test, expect, type Page } from "@playwright/test";
import {
  createErrorTriggerPayload,
  EXPECTED_ASSERTION_NAMES,
  EXPECTED_PATCH_TARGET,
} from "./fixtures/fixture-data.js";
import {
  assertScreenshotArtifact,
  captureViewportScreenshot,
  screenshotPath,
  SCREENSHOT_FILES,
} from "./fixtures/screenshots.js";
import {
  fetchFakeState,
  pollUntil,
  readE2eState,
  type FakeN8nSnapshot,
  type FakeRunnerSnapshot,
} from "./fixtures/state.js";

interface FailureDiagnosisBody {
  failure_class: string | null;
  root_cause: string | null;
  confidence: number | null;
  rule_hits: string[];
  affected_nodes: string[];
  recommended_fix: string | null;
  evidence: Array<{
    kind: string;
    node: string | null;
    path: string;
    quote: string;
  }>;
}

interface FailurePatchBody {
  id: string;
  status: string;
  risk_level: string | null;
  ops: Array<Record<string, unknown>> | null;
  diff: {
    changed?: Array<{
      name?: string;
      leafPath?: string;
      path?: string;
      before?: unknown;
      after?: unknown;
    }>;
  } | null;
}

interface FailureReplayBody {
  id?: string;
  replay_id?: string;
  status: string;
  outcome: string | null;
  runner_type: string;
  assertions?: Array<{ name: string; type?: string; passed: boolean }>;
  mocked_calls?: number;
  violations?: number;
}

interface FailureDetailBody {
  id: string;
  status: string;
  verified_at: string | null;
  verified_execution_id: string | null;
  mttr_ms: number | null;
  diagnosis: FailureDiagnosisBody | null;
  patches: FailurePatchBody[];
  replays: FailureReplayBody[];
}

interface CreateInstanceBody {
  id: string;
  label: string;
  base_url: string;
  status: string;
  deployment_type: string | null;
  health_status: string | null;
  hook_url: string;
  webhook_secret: string;
  webhook_token?: string;
  created?: boolean;
}

interface ApproveBody {
  ok: boolean;
  status: string;
  patch_status: string;
  failure_status: string | null;
  snapshot_version_id: string | null;
  published_version_id: string | null;
  publication_status: string | null;
}

interface VerificationBody {
  status: string;
  verified: boolean;
  verified_execution_id: string | null;
  mttr_ms: number | null;
  verified_at: string | null;
}

interface ApprovalDetailBody {
  patch_status: string;
  approval_status: string | null;
  status: string;
}

interface JsonResponseLike {
  status(): number;
  json(): Promise<unknown>;
}

async function jsonBody<T>(
  response: JsonResponseLike,
  expectedStatus: number,
  label: string,
): Promise<T> {
  expect(response.status(), `${label} status`).toBe(expectedStatus);
  return (await response.json()) as T;
}

async function readFailureDetail(
  page: Page,
  baseUrl: string,
  failureId: string,
): Promise<FailureDetailBody> {
  const response = await page.request.get(
    `${baseUrl}/api/failures/${failureId}`,
  );
  return jsonBody<FailureDetailBody>(
    response,
    200,
    "GET /api/failures/:id",
  );
}

test.describe.configure({ mode: "serial" });

test("onboarding → capture → replay → approve → verified", async ({ page }) => {
  test.setTimeout(180_000);
  const state = readE2eState();
  const browserRequests: string[] = [];
  page.on("request", (request) => {
    browserRequests.push(request.url());
  });

  await test.step("login through /login", async () => {
    await page.goto(`${state.baseUrl}/login/`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.getByRole("heading", { name: "Sign in", exact: true }),
    ).toBeVisible();

    const loginResponsePromise = page.waitForResponse(
      (response) =>
        response.url() === `${state.baseUrl}/api/auth/login` &&
        response.request().method() === "POST",
    );
    await page.locator("#login-email").fill(state.login.email);
    await page.locator("#login-password").fill(state.login.password);
    await page.locator("#login-tenant-slug").fill(state.login.tenantSlug);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const loginResponse = await loginResponsePromise;
    expect(loginResponse.status(), "POST /api/auth/login status").toBe(200);

    await page.waitForURL(
      (url) =>
        url.origin === state.gatewayOrigin &&
        (url.pathname === "/app" || url.pathname === "/app/"),
    );
    // Read the authenticated identity after the login redirect: the login
    // response body can already be evicted once the client navigates to /app.
    const meResponse = await page.request.get(`${state.baseUrl}/api/auth/me`);
    const auth = await jsonBody<{
      tenant_id: string;
      user_id: string;
      role: string;
    }>(meResponse, 200, "GET /api/auth/me");
    expect(auth).toMatchObject({
      tenant_id: state.login.tenantId,
      user_id: state.login.userId,
      role: "owner",
    });
    await expect(
      page.getByRole("navigation", { name: "Primary", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(state.login.tenantId, { exact: true }),
    ).toBeVisible();
  });

  let failureId = "";
  let patchId = "";
  let replayId = "";
  let createBody: CreateInstanceBody;

  await test.step("onboard an n8n instance through /app/instances", async () => {
    await page.goto(`${state.baseUrl}/app/instances/`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.getByRole("heading", { name: "Instances", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Add instance", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Connect an n8n instance",
        exact: true,
      }),
    ).toBeVisible();

    const createResponsePromise = page.waitForResponse(
      (response) =>
        response.url() === `${state.baseUrl}/api/instances` &&
        response.request().method() === "POST",
    );
    await page.locator("#instance-label").fill(state.instance.label);
    await page.locator("#instance-base-url").fill(state.instance.baseUrl);
    await page.locator("#instance-api-key").fill(state.instance.apiKey);
    await page
      .getByRole("button", { name: "Connect instance", exact: true })
      .click();
    const createResponse = await createResponsePromise;
    createBody = await jsonBody<CreateInstanceBody>(
      createResponse,
      201,
      "POST /api/instances",
    );
    expect(createBody.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(createBody.label).toBe(state.instance.label);
    expect(createBody.base_url).toBe(state.instance.baseUrl);
    expect(createBody.status).toBe("active");
    expect(createBody.health_status).toBe("healthy");
    expect(createBody.deployment_type).toBe("self_hosted");
    expect(createBody.hook_url.startsWith(`${state.baseUrl}/hooks/`)).toBe(
      true,
    );
    expect(createBody.webhook_secret.length).toBeGreaterThan(16);

    await expect(
      page.getByRole("heading", { name: "Instance connected", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Save these credentials now", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(createBody.hook_url, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(createBody.webhook_secret, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Send test failure", exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      page.getByRole("heading", {
        name: "Connect an n8n instance",
        exact: true,
      }),
    ).toHaveCount(0);

    const instanceSection = page.locator(
      'section[aria-label="Connected instances"]',
    );
    await expect(instanceSection).toBeVisible();
    await expect(
      instanceSection.getByRole("heading", {
        name: state.instance.label,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      instanceSection.getByText("active", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      instanceSection.getByText("healthy", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      instanceSection.getByText("self_hosted", { exact: true }).first(),
    ).toBeVisible();
  });

  await test.step("persistent Error Workflow installer and test failure after reload", async () => {
    await page.goto(`${state.baseUrl}/app/instances/`, {
      waitUntil: "domcontentloaded",
    });
    const instanceSection = page.locator(
      'section[aria-label="Connected instances"]',
    );
    await expect(instanceSection).toBeVisible();
    await expect(
      instanceSection.getByRole("heading", {
        name: state.instance.label,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      instanceSection.getByRole("heading", {
        name: "Install the Error Workflow",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      instanceSection.getByRole("button", {
        name: "Download Error Workflow JSON",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      instanceSection.getByRole("button", {
        name: "Copy Error Workflow JSON",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      instanceSection.getByRole("heading", {
        name: "Send a test failure",
        exact: true,
      }),
    ).toBeVisible();

    const workflowResponsePromise = page.waitForResponse(
      (response) =>
        response.url() ===
          `${state.baseUrl}/api/instances/${createBody.id}/error-workflow` &&
        response.request().method() === "GET",
    );
    const downloadPromise = page.waitForEvent("download");
    await instanceSection
      .getByRole("button", {
        name: "Download Error Workflow JSON",
        exact: true,
      })
      .click();
    const workflowResponse = await workflowResponsePromise;
    const workflowBody = await jsonBody<{ nodes: unknown[] }>(
      workflowResponse,
      200,
      "GET /api/instances/:id/error-workflow",
    );
    expect(workflowBody.nodes.length).toBeGreaterThanOrEqual(2);
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(
      "kintsugi-error-workflow.json",
    );
    await expect(
      instanceSection.getByText("Error Workflow JSON downloaded.", {
        exact: true,
      }),
    ).toBeVisible();

    const testResponsePromise = page.waitForResponse(
      (response) =>
        response.url() ===
          `${state.baseUrl}/api/instances/${createBody.id}/test-failure` &&
        response.request().method() === "POST",
    );
    await instanceSection
      .getByRole("button", { name: "Send test failure", exact: true })
      .click();
    const testResponse = await testResponsePromise;
    const testBody = await jsonBody<{
      ok: boolean;
      failure_id: string;
      created: boolean;
    }>(testResponse, 200, "POST /api/instances/:id/test-failure");
    expect(testBody.ok).toBe(true);
    expect(testBody.failure_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    await expect(
      instanceSection.getByText("Test failure sent", { exact: true }),
    ).toBeVisible();
    await expect(
      instanceSection.getByText(testBody.failure_id, { exact: true }),
    ).toBeVisible();
    await expect(
      instanceSection.getByRole("link", { name: "View failure", exact: true }),
    ).toBeVisible();
  });

  await test.step("signed error hook → capture → diagnosis → patch", async () => {
    const payload = createErrorTriggerPayload();
    const unauthorized = await page.request.post(createBody.hook_url, {
      headers: { "x-kintsugi-secret": "wrong-secret" },
      data: payload,
    });
    expect(unauthorized.status(), "wrong hook secret").toBe(401);
    expect(await unauthorized.json()).toEqual({ error: "unauthorized" });

    const deliveredResponse = await page.request.post(createBody.hook_url, {
      headers: { "x-kintsugi-secret": createBody.webhook_secret },
      data: payload,
    });
    const delivered = await jsonBody<{
      ok: boolean;
      failure_id: string;
      created: boolean;
    }>(deliveredResponse, 200, "POST /hooks/:token");
    expect(delivered.ok).toBe(true);
    expect(delivered.created).toBe(true);
    expect(delivered.failure_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    failureId = delivered.failure_id;

    const patched = await pollUntil(
      async () => {
        const detail = await readFailureDetail(
          page,
          state.baseUrl,
          failureId,
        );
        if (
          detail.status === "patched" &&
          detail.diagnosis?.failure_class === state.expected.failureClass &&
          detail.patches.length === 1 &&
          detail.patches[0]?.status === state.expected.patchStatus
        ) {
          return detail;
        }
        return null;
      },
      {
        timeoutMs: 45_000,
        intervalMs: 200,
        label: "capture, diagnosis, and patch planning",
      },
    );
    expect(patched.status).toBe("patched");
    expect(patched.diagnosis?.failure_class).toBe(
      state.expected.failureClass,
    );
    expect(patched.diagnosis?.rule_hits).toContain("http_429");
    expect(patched.diagnosis?.root_cause).toContain("429");
    expect(patched.diagnosis?.affected_nodes).toContain(EXPECTED_PATCH_TARGET);
    expect(patched.diagnosis?.recommended_fix).toEqual(
      expect.stringMatching(/retry|backoff/i),
    );
    expect(patched.diagnosis?.evidence.length ?? 0).toBeGreaterThan(0);
    expect(patched.patches).toHaveLength(1);
    const patch = patched.patches[0]!;
    expect(patch.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(patch.status).toBe(state.expected.patchStatus);
    expect(patch.risk_level).toBe("low");
    expect(patch.ops).toEqual([
      expect.objectContaining({
        op: state.expected.patchOp,
        nodeId: EXPECTED_PATCH_TARGET,
        retryOnFail: true,
      }),
    ]);
    const changedPaths = (patch.diff?.changed ?? []).map(
      (entry) => entry.leafPath ?? entry.path ?? "",
    );
    expect(
      changedPaths.some((path) =>
        path.includes(`${EXPECTED_PATCH_TARGET}.retryOnFail`),
      ),
    ).toBe(true);
    patchId = patch.id;

    await page.goto(`${state.baseUrl}/app/failures/${failureId}`, {
      waitUntil: "domcontentloaded",
    });
    const main = page.locator("main");
    await expect(
      main.getByRole("heading", { name: "Failure detail", exact: true }),
    ).toBeVisible();
    await expect(
      main.getByText("patch_ready", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      main.getByText(state.expected.failureClass, { exact: true }),
    ).toBeVisible();
    await expect(main.getByText("http_429", { exact: true })).toBeVisible();
    const patchCard = main
      .locator('[data-slot="card"]')
      .filter({
        has: page.getByRole("heading", { name: "Patch", exact: true }),
      });
    await expect(
      patchCard.getByText(state.expected.patchStatus, { exact: true }),
    ).toBeVisible();
    await expect(patchCard.getByText("low", { exact: true })).toBeVisible();
    await expect(
      patchCard.getByText("nodes.HTTP Request.retryOnFail", { exact: true }),
    ).toBeVisible();
    const reviewLink = main.getByRole("link", {
      name: "Review in approvals",
      exact: true,
    });
    await expect(reviewLink).toBeVisible();
    await expect(reviewLink).toHaveAttribute(
      "href",
      new RegExp(`/app/approvals/?\\?patch=${patchId}`),
    );
    const replayCard = main
      .locator('[data-slot="card"]')
      .filter({
        has: page.getByRole("heading", { name: "Replay report", exact: true }),
      });
    await expect(
      replayCard.getByText(/No replay has been recorded yet/),
    ).toBeVisible();
  });

  await test.step("runner replay through the fake runner", async () => {
    const replayResponse = await page.request.post(
      `${state.baseUrl}/api/patches/${patchId}/replay`,
      { data: { strategy: "runner" } },
    );
    const queued = await jsonBody<FailureReplayBody>(
      replayResponse,
      202,
      "POST /api/patches/:id/replay",
    );
    expect(queued.runner_type).toBe("runner");
    expect(queued.status).toBe("queued");
    const id = queued.id ?? queued.replay_id;
    expect(typeof id).toBe("string");
    replayId = id ?? "";

    const report = await pollUntil(
      async () => {
        const response = await page.request.get(
          `${state.baseUrl}/api/patches/${patchId}/replay`,
        );
        if (response.status() === 404) return null;
        const body = await jsonBody<FailureReplayBody>(
          response,
          200,
          "GET /api/patches/:id/replay",
        );
        return body.outcome === "passed" &&
          body.status === "passed" &&
          body.runner_type === "runner"
          ? body
          : null;
      },
      {
        timeoutMs: 30_000,
        intervalMs: 200,
        label: "runner replay passed",
      },
    );
    expect(report.outcome).toBe("passed");
    expect(report.status).toBe("passed");
    expect(report.runner_type).toBe("runner");
    expect(report.assertions).toHaveLength(5);
    expect(
      report.assertions?.every((assertion) => assertion.passed === true),
    ).toBe(true);
    expect(report.mocked_calls).toBe(1);
    expect(report.violations).toBe(0);

    const runnerState = await fetchFakeState<FakeRunnerSnapshot>(
      state.fakeRunnerStateUrl,
    );
    expect(runnerState.invalidTokens).toBe(0);
    expect(runnerState.jobs).toHaveLength(1);
    expect(runnerState.jobs[0]).toMatchObject({
      replayId,
      patchId,
      runnerType: "runner",
      failingNode: EXPECTED_PATCH_TARGET,
      tokenVerified: true,
    });
  });

  await test.step("approve and publish once through /app/approvals", async () => {
    const reviewLink = page
      .getByRole("main")
      .getByRole("link", { name: "Review in approvals", exact: true });
    await expect(reviewLink).toBeVisible();
    await reviewLink.click();
    await expect(page).toHaveURL(
      new RegExp(`/app/approvals/?\\?patch=${patchId}`),
    );
    await expect(
      page.getByRole("heading", { name: "Approvals", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Showing patch", { exact: false })).toBeVisible();
    const queue = page.locator('section[aria-label="Approvals queue"]');
    await expect(queue).toBeVisible();
    const row = queue
      .locator('[data-slot="card"]')
      .filter({
        has: page.getByRole("heading", { name: patchId, exact: true }),
      });
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-state", "selected");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(
      new RegExp(`/app/approvals/?\\?patch=${patchId}`),
    );
    await expect(page.getByText("Showing patch", { exact: false })).toBeVisible();
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-state", "selected");
    await expect(
      page.getByRole("link", { name: "Show all patches", exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText(state.expected.patchStatus, { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText("Replay passed", { exact: true }),
    ).toBeVisible();
    await expect(row.getByText("low", { exact: true })).toBeVisible();
    await expect(
      row.getByText("set_retry · HTTP Request", { exact: true }),
    ).toBeVisible();
    for (const heading of [
      "Diagnosis",
      "Evidence",
      "Side-by-side diff",
      "Replay report",
      "Assertions",
    ]) {
      await expect(
        row.getByRole("heading", { name: heading, exact: true }),
      ).toBeVisible();
    }
    await expect(
      row.getByText(state.expected.failureClass, { exact: true }),
    ).toBeVisible();
    await expect(row.getByText("Quote", { exact: true })).toBeVisible();
    for (const assertionName of EXPECTED_ASSERTION_NAMES) {
      await expect(
        row.getByText(assertionName, { exact: true }).first(),
      ).toBeVisible();
    }

    const approveButton = row.getByRole("button", {
      name: "Approve & publish",
      exact: true,
    });
    await expect(approveButton).toBeVisible();
    await approveButton.click();
    await expect(
      page.getByRole("heading", {
        name: "Approve and publish this patch?",
        exact: true,
      }),
    ).toBeVisible();

    const approveResponsePromise = page.waitForResponse(
      (response) =>
        response.url() === `${state.baseUrl}/api/patches/${patchId}/approve` &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", {
        name: "Confirm approve & publish",
        exact: true,
      })
      .click();
    const approveResponse = await approveResponsePromise;
    const approved = await jsonBody<ApproveBody>(
      approveResponse,
      200,
      "POST /api/patches/:id/approve",
    );
    expect(approved).toMatchObject({
      ok: true,
      status: "published",
      patch_status: "published",
      failure_status: "published",
      snapshot_version_id: "v1",
      published_version_id: "v2",
      publication_status: "published",
    });

    await expect(
      row.getByText("published", { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText("Replay passed", { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByRole("button", { name: "Rollback", exact: true }),
    ).toBeVisible();
    await expect(
      row.getByRole("button", { name: "Approve & publish", exact: true }),
    ).toHaveCount(0);

    const n8nState = await fetchFakeState<FakeN8nSnapshot>(
      state.fakeN8nStateUrl,
    );
    expect(n8nState.updateWorkflow).toBe(1);
    expect(n8nState.publishWorkflow).toBe(1);
    expect(n8nState.invalidAuth).toBe(0);
    expect(n8nState.publicationStatus).toBeGreaterThanOrEqual(1);
    expect(n8nState.published).toBe(true);
    expect(n8nState.versions.publishedVersionId).toBe("v2");
    expect(n8nState.versions.active).toBe("v2");

    await captureViewportScreenshot(page, {
      path: screenshotPath(state.screenshotDir, "approvalsDesktop"),
      width: 1280,
      height: 720,
    });
    const approvalsMobile = await captureViewportScreenshot(page, {
      path: screenshotPath(state.screenshotDir, "approvalsMobile"),
      width: 390,
      height: 844,
      assertNoHorizontalOverflow: true,
    });
    expect(approvalsMobile.scrollWidth).toBeLessThanOrEqual(
      approvalsMobile.clientWidth,
    );

    await page.goto(
      `${state.baseUrl}/app/approvals/?patch=missing-${patchId}`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(
      page.getByText("is not in the current queue", { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: patchId, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Show all patches", exact: true })
      .click();
    await expect(page).not.toHaveURL(/[?&]patch=/);
    await expect(
      page.getByText("is not in the current queue", { exact: false }),
    ).toHaveCount(0);
  });

  await test.step("follow-up success marks the failure verified", async () => {
    const verified = await pollUntil(
      async () => {
        const response = await page.request.get(
          `${state.baseUrl}/api/failures/${failureId}`,
        );
        if (response.status() !== 200) return null;
        const body = (await response.json()) as FailureDetailBody;
        return body.status === state.expected.verifiedStatus &&
          body.verified_execution_id ===
            state.expected.followupExecutionId
          ? body
          : null;
      },
      {
        timeoutMs: 45_000,
        intervalMs: 250,
        label: "post-publish verification",
      },
    );
    expect(verified.status).toBe("verified");
    expect(verified.verified_execution_id).toBe(
      state.expected.followupExecutionId,
    );
    expect(verified.verified_at).not.toBeNull();
    expect(verified.mttr_ms).not.toBeNull();
    expect(verified.mttr_ms ?? -1).toBeGreaterThanOrEqual(0);
    expect(verified.patches[0]).toMatchObject({
      id: patchId,
      status: "verified",
    });

    const verificationResponse = await page.request.get(
      `${state.baseUrl}/api/patches/${patchId}/verification`,
    );
    const verification = await jsonBody<VerificationBody>(
      verificationResponse,
      200,
      "GET /api/patches/:id/verification",
    );
    expect(verification).toMatchObject({
      status: "verified",
      verified: true,
      verified_execution_id: state.expected.followupExecutionId,
    });

    const approvalResponse = await page.request.get(
      `${state.baseUrl}/api/patches/${patchId}`,
    );
    const approval = await jsonBody<ApprovalDetailBody>(
      approvalResponse,
      200,
      "GET /api/patches/:id",
    );
    expect(approval).toMatchObject({
      status: "verified",
      patch_status: "verified",
      approval_status: "verified",
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${state.baseUrl}/app/failures/${failureId}`, {
      waitUntil: "domcontentloaded",
    });
    const main = page.locator("main");
    await expect(
      main.getByRole("heading", { name: "Failure detail", exact: true }),
    ).toBeVisible();
    await expect(
      main.getByText("verified", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      main.getByText(state.expected.followupExecutionId, { exact: true }),
    ).toBeVisible();

    const diagnosisCard = main
      .locator('[data-slot="card"]')
      .filter({
        has: page.getByRole("heading", { name: "Diagnosis", exact: true }),
      });
    await expect(
      diagnosisCard.getByText(state.expected.failureClass, { exact: true }),
    ).toBeVisible();
    await expect(
      diagnosisCard.getByText("http_429", { exact: true }),
    ).toBeVisible();
    await expect(
      diagnosisCard.getByText(/HTTP 429/).first(),
    ).toBeVisible();
    await expect(
      diagnosisCard.getByRole("heading", { name: "Recommended fix", exact: true }),
    ).toBeVisible();
    await expect(
      diagnosisCard.getByText(/retry with backoff/i).first(),
    ).toBeVisible();
    await expect(
      diagnosisCard.getByText("Affected nodes", { exact: true }),
    ).toBeVisible();
    await expect(
      diagnosisCard
        .locator('dt:has-text("Affected nodes") + dd')
        .getByText(EXPECTED_PATCH_TARGET, { exact: true }),
    ).toBeVisible();

    const patchCard = main
      .locator('[data-slot="card"]')
      .filter({
        has: page.getByRole("heading", { name: "Patch", exact: true }),
      });
    await expect(
      patchCard.getByText("verified", { exact: true }),
    ).toBeVisible();
    await expect(patchCard.getByText("low", { exact: true })).toBeVisible();
    await expect(
      patchCard.getByText("nodes.HTTP Request.retryOnFail", { exact: true }),
    ).toBeVisible();

    const replayCard = main
      .locator('[data-slot="card"]')
      .filter({
        has: page.getByRole("heading", { name: "Replay report", exact: true }),
      });
    await expect(
      replayCard.getByRole("table", { name: "Replay assertions" }),
    ).toBeVisible();
    await expect(
      replayCard.getByText("passed", { exact: true }).first(),
    ).toBeVisible();
    for (const assertionName of EXPECTED_ASSERTION_NAMES) {
      await expect(
        replayCard.getByText(assertionName, { exact: true }).first(),
      ).toBeVisible();
    }
    await expect(
      replayCard.getByText("passed", { exact: true }),
    ).toHaveCount(6);

    await captureViewportScreenshot(page, {
      path: screenshotPath(state.screenshotDir, "failureDetailDesktop"),
      width: 1280,
      height: 720,
    });
    const detailMobile = await captureViewportScreenshot(page, {
      path: screenshotPath(state.screenshotDir, "failureDetailMobile"),
      width: 390,
      height: 844,
      assertNoHorizontalOverflow: true,
    });
    expect(detailMobile.scrollWidth).toBeLessThanOrEqual(
      detailMobile.clientWidth,
    );
  });

  await test.step("weekly reports screen", async () => {
    const reportResponsePromise = page.waitForResponse(
      (response) =>
        response.url() === `${state.baseUrl}/api/reports/weekly` &&
        response.request().method() === "GET",
    );
    await page.goto(`${state.baseUrl}/reports/`, {
      waitUntil: "domcontentloaded",
    });
    const reportResponse = await reportResponsePromise;
    expect(reportResponse.status(), "GET /api/reports/weekly").toBe(200);

    await expect(
      page.getByRole("heading", { name: "Reports", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Weekly report summary" }),
    ).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Weekly breakdown" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Download CSV", exact: true }),
    ).toBeEnabled();

    const csvResponse = await page.request.get(
      `${state.baseUrl}/api/reports/weekly.csv`,
    );
    expect(csvResponse.status(), "GET /api/reports/weekly.csv").toBe(200);
    expect(csvResponse.headers()["content-type"] ?? "").toContain(
      "text/csv",
    );
    expect(csvResponse.headers()["content-disposition"] ?? "").toContain(
      'filename="weekly-report.csv"',
    );
    const csvText = await csvResponse.text();
    expect(csvText.split("\n")[0]).toBe(
      "week,failures,fix_rate,mttr_minutes",
    );
  });

  await test.step("settings screen", async () => {
    const settingsResponsePromise = page.waitForResponse(
      (response) =>
        response.url() === `${state.baseUrl}/api/settings` &&
        response.request().method() === "GET",
    );
    await page.goto(`${state.baseUrl}/settings/`, {
      waitUntil: "domcontentloaded",
    });
    const settingsResponse = await settingsResponsePromise;
    expect(settingsResponse.status(), "GET /api/settings").toBe(200);
    const settingsBody = (await settingsResponse.json()) as {
      ok: boolean;
      workspace: { tenant_id: string; user_id: string; role: string };
      notifications: { audit_log_enabled: boolean; channels: unknown[] };
    };
    expect(settingsBody.ok).toBe(true);
    expect(settingsBody.workspace).toEqual({
      tenant_id: state.login.tenantId,
      user_id: state.login.userId,
      role: "owner",
    });
    expect(settingsBody.notifications).toEqual({
      audit_log_enabled: true,
      channels: [],
    });

    await expect(
      page.getByRole("heading", { name: "Settings", exact: true }),
    ).toBeVisible();
    for (const heading of [
      "Workspace",
      "Instances and tokens",
      "Notification channels",
      "Server limits",
      "Repair policy",
    ]) {
      await expect(
        page.getByRole("heading", { name: heading, exact: true }),
      ).toBeVisible();
    }
    await expect(
      page.getByText("Approval-only", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Human approval is the only write gate.", { exact: true }),
    ).toBeVisible();
    const settingsText = await page.locator("main").innerText();
    for (const legacy of [
      "auto-promote",
      "flag-only",
      "escalate",
      "applied automatically",
    ]) {
      expect(
        settingsText,
        `legacy repair tier copy ${legacy} must be absent from /settings`,
      ).not.toContain(legacy);
    }
    await expect(
      page
        .getByRole("navigation", { name: "Primary", exact: true })
        .getByRole("link", { name: "Settings", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("button", { name: "Sign out", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator("main").getByText(state.login.tenantId, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Configuration options will be available here"),
    ).toHaveCount(0);
    await expect(
      page.getByText("will be available here"),
    ).toHaveCount(0);

    await captureViewportScreenshot(page, {
      path: screenshotPath(state.screenshotDir, "settingsDesktop"),
      width: 1280,
      height: 720,
    });
    const settingsMobile = await captureViewportScreenshot(page, {
      path: screenshotPath(state.screenshotDir, "settingsMobile"),
      width: 390,
      height: 844,
      assertNoHorizontalOverflow: true,
    });
    expect(settingsMobile.scrollWidth).toBeLessThanOrEqual(
      settingsMobile.clientWidth,
    );
  });

  await test.step("screenshots and loopback-only network audit", async () => {
    for (const key of Object.keys(SCREENSHOT_FILES) as Array<
      keyof typeof SCREENSHOT_FILES
    >) {
      assertScreenshotArtifact(screenshotPath(state.screenshotDir, key));
    }
    expect(browserRequests.length).toBeGreaterThan(0);
    const offOrigin = browserRequests.filter((rawUrl) => {
      if (!/^https?:\/\//i.test(rawUrl)) return false;
      try {
        return new URL(rawUrl).origin !== state.gatewayOrigin;
      } catch {
        return true;
      }
    });
    expect(
      offOrigin,
      `browser requests must stay on the loopback gateway origin: ${offOrigin.join(", ")}`,
    ).toEqual([]);
  });
});
