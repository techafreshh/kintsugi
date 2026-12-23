/**
 * Persistent instance-controls fixture (issue #486): owns the active-row
 * Error Workflow installer and Send test failure assertions after a reload of
 * `/app/instances/`. Extracted verbatim from `e2e/vertical-slice.spec.ts` so
 * the vertical-slice spec stays within the 1005-line test soft budget.
 */
import { expect, type Page } from "@playwright/test";
import type { E2eState } from "./state.js";

export async function assertPersistentInstanceControls(
  page: Page,
  state: E2eState,
  instanceId: string,
): Promise<void> {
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
        `${state.baseUrl}/api/instances/${instanceId}/error-workflow` &&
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
  expect(
    workflowResponse.status(),
    "GET /api/instances/:id/error-workflow status",
  ).toBe(200);
  const workflowBody = (await workflowResponse.json()) as {
    nodes: unknown[];
  };
  expect(workflowBody.nodes.length).toBeGreaterThanOrEqual(2);
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("kintsugi-error-workflow.json");
  await expect(
    instanceSection.getByText("Error Workflow JSON downloaded.", {
      exact: true,
    }),
  ).toBeVisible();

  const testResponsePromise = page.waitForResponse(
    (response) =>
      response.url() ===
        `${state.baseUrl}/api/instances/${instanceId}/test-failure` &&
      response.request().method() === "POST",
  );
  await instanceSection
    .getByRole("button", { name: "Send test failure", exact: true })
    .click();
  const testResponse = await testResponsePromise;
  expect(
    testResponse.status(),
    "POST /api/instances/:id/test-failure status",
  ).toBe(200);
  const testBody = (await testResponse.json()) as {
    ok: boolean;
    failure_id: string;
    created: boolean;
  };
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
}
