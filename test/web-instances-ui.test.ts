import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Static contracts for the instances routes, feature module boundaries,
 * approved coss primitives, one-time credential discipline, wizard/confirm
 * markup, responsive classes, UI ledger, AGENTS.md map, and README endpoint
 * (issue #107).
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

describe("instances route and UI contracts", () => {
  const featureDir = "apps/web/features/instances";
  const appRoute = "apps/web/app/(app)/app/instances/page.tsx";
  const navRoute = "apps/web/app/(app)/instances/page.tsx";

  it("composes the instances feature through thin /app/instances and /instances routes", () => {
    for (const route of [appRoute, navRoute]) {
      expect(existsSync(route), route).toBe(true);
      const source = read(route);
      expect(source).toContain('from "@/features/instances"');
      expect(source).toContain("<InstancesPage />");
      expect(source).not.toContain("SectionPlaceholder");
      expect(source).not.toMatch(/\b(fetch|useState|useEffect)\b/);
      expect(source).not.toContain("/api/");
      expect(source.split("\n").length).toBeLessThanOrEqual(40);
    }
  });

  it("ships the instances feature modules under apps/web/features/instances", () => {
    for (const file of [
      "types.ts",
      "parse.ts",
      "actions.ts",
      "format.ts",
      "error-workflow.ts",
      "state.ts",
      "client.ts",
      "instances-states.tsx",
      "instance-row.tsx",
      "error-workflow-installer.tsx",
      "send-test-failure-control.tsx",
      "one-time-credentials.tsx",
      "onboarding-dialog.tsx",
      "confirm-dialog.tsx",
      "instances-page.tsx",
      "index.ts",
    ]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const page = read(`${featureDir}/instances-page.tsx`);
    expect(page).toContain('"use client"');
    expect(page).toContain("fetchInstances");
    expect(page).toContain("fetchLastEvents");
    expect(page).toContain("rotateInstanceKey");
    expect(page).toContain("disconnectInstance");
    expect(page).toContain("applyInstanceUpdated");
    expect(page).toContain("applyDisconnectSuccess");
    expect(page).toContain("setRowFeedback");
    expect(page).toContain("<InstancesLoadingState");
    expect(page).toContain("<InstancesErrorState");
    expect(page).toContain("<InstancesEmptyState");
    expect(page).toContain("<InstanceRow");
    expect(page).toContain("<OnboardingDialog");
    expect(page).toContain("<ConfirmInstanceDialog");
    expect(page).toContain("Add instance");
    expect(page).toContain("Instances");
    expect(page).toContain("suppressActions={onboardingOpen}");
  });

  it("reuses approved coss primitives across rows, states, wizard, and dialogs", () => {
    const row = read(`${featureDir}/instance-row.tsx`);
    expect(row).toContain('from "@/components/ui/card"');
    expect(row).toContain('from "@/components/ui/badge"');
    expect(row).toContain('from "@/components/ui/button"');
    expect(row).toContain('from "@/components/ui/alert"');
    expect(row).toContain("<Card");
    expect(row).toContain("<Badge");
    expect(row).toContain("<Button");
    expect(row).toContain("<Alert");
    expect(row).toContain("<AlertTitle>");
    expect(row).toContain("<AlertDescription>");
    expect(row).toContain("failureDetailPath");
    expect(row).toContain("<Link");
    expect(row).toContain("New webhook secret (shown once)");
    expect(row).toContain("Copy secret");
    expect(row).toContain("disabled={anyPending}");
    expect(row).toContain("aria-live=\"polite\"");
    expect(row).toContain("This instance is disconnected.");
    expect(row).toContain('label="Scopes"');
    expect(row).toContain("scopeWarning");
    expect(row).toContain("scopeBadgeLabel");
    expect(row).toContain("data-scope-state");
    expect(row).toContain('variant="warning"');
    expect(row).toContain("Not recorded");
    expect(row).toContain("flex-col gap-2 sm:flex-row");
    expect(row).toContain("w-full sm:w-auto");
    expect(row).toContain("min-w-0");
    expect(row).not.toContain("<table");
    expect(row).not.toContain("<Table");

    const format = read(`${featureDir}/format.ts`);
    expect(format).toContain("formatTimestamp");
    expect(format).toContain("statusBadgeVariantFor");
    expect(format).toContain("healthBadgeVariant");
    expect(format).toContain("deploymentBadgeVariant");
    expect(format).toContain("scopeState");
    expect(format).toContain("scopeWarning");
    expect(format).toContain("scopeBadgeLabel");
    expect(format).toContain("@kintsugi/shared");
    expect(format).toContain("isLegacyPlaceholderScopes");
    expect(row).toContain("@kintsugi/shared");
    expect(row).toContain("normalizeInstanceScopes");
    expect(row).toContain("const scopes = normalizeInstanceScopes(item.scopes)");

    const states = read(`${featureDir}/instances-states.tsx`);
    expect(states).toContain("<Skeleton");
    expect(states).toContain("Loading…");
    expect(states).toContain("<Badge");
    expect(states).toContain('variant="secondary"');
    expect(states).toContain("<Alert");
    expect(states).toContain('variant="error"');
    expect(states).toContain("Retry");
    expect(states).toContain("Could not load instances");
  });

  it("normalizes the Last event status through the shared PRD failure vocabulary", () => {
    const format = read(`${featureDir}/format.ts`);
    expect(format).toContain('from "@/features/failures/list/status"');
    expect(format).toContain("failureStatusLabel");
    expect(format).toContain("failureStatusBadgeVariant");
    expect(format).toContain("return failureStatusLabel(event.status)");
    expect(format).toContain("failureStatusBadgeVariant(event.status)");
    expect(format).not.toContain("statusBadgeVariant(event.status)");
    const row = read(`${featureDir}/instance-row.tsx`);
    expect(row).toContain("variant={lastEventBadgeVariant(lastEvent)}");
    expect(row).toContain("{lastEventStatusLabel(lastEvent)}");
    expect(row).toContain(
      "aria-label={`View failure ${lastEvent.failureId} (${lastEventStatusLabel(lastEvent)})`}",
    );
  });

  it("shows one-time hook credentials only in the wizard success step and composes shared controls", () => {
    const oneTime = read(`${featureDir}/one-time-credentials.tsx`);
    expect(oneTime).toContain("Hook URL");
    expect(oneTime).toContain("Webhook secret");
    expect(oneTime).toContain("Copy hook URL");
    expect(oneTime).toContain("Copy webhook secret");
    expect(oneTime).toContain("Save these credentials now");
    expect(oneTime).toContain("<ErrorWorkflowInstaller");
    expect(oneTime).toContain("<SendTestFailureControl");
    expect(oneTime).toContain("instanceId={credentials.instanceId}");
    expect(oneTime).toContain("hookUrl={credentials.hookUrl}");
    expect(oneTime).toContain("webhookSecret={credentials.webhookSecret}");
    expect(oneTime).not.toContain("serializeErrorWorkflow");
    expect(oneTime).not.toContain("errorWorkflowFilename");
    expect(oneTime).not.toContain("Blob");
    expect(oneTime).not.toContain("sendTestFailure");
    expect(oneTime).not.toContain("dangerouslySetInnerHTML");

    const installer = read(`${featureDir}/error-workflow-installer.tsx`);
    expect(installer).toContain("Install the Error Workflow");
    expect(installer).toContain("Download Error Workflow JSON");
    expect(installer).toContain("Copy Error Workflow JSON");
    expect(installer).toContain("serializeErrorWorkflow");
    expect(installer).toContain("errorWorkflowFilename");
    expect(installer).toContain("Blob");
    expect(installer).toContain("fetchErrorWorkflow");
    expect(installer).toContain("ERROR_WORKFLOW_TOKEN_PLACEHOLDER");
    expect(installer).toContain("ERROR_WORKFLOW_SECRET_PLACEHOLDER");
    expect(installer).toContain("navigator.clipboard");
    expect(installer).toContain("aria-live=\"polite\"");
    expect(installer).toContain('role="status"');
    expect(installer).toContain('variant="outline"');
    expect(installer).not.toContain("dangerouslySetInnerHTML");

    const testControl = read(`${featureDir}/send-test-failure-control.tsx`);
    expect(testControl).toContain("Send a test failure");
    expect(testControl).toContain("Send test failure");
    expect(testControl).toContain("sendTestFailure");
    expect(testControl).toContain("Test failure sent");
    expect(testControl).toContain("Test failure failed");
    expect(testControl).toContain("failureId");
    expect(testControl).toContain("failureDetailPath");
    expect(testControl).toContain("<Link");
    expect(testControl).toContain('variant="success"');
    expect(testControl).toContain('variant="error"');
    expect(testControl).toContain("Sending test failure…");
    expect(testControl).toContain("aria-live=\"polite\"");
    expect(testControl).toContain("loading={sending}");
    expect(testControl).toContain("disabled={sending || disabled}");
    expect(testControl).not.toContain("dangerouslySetInnerHTML");

    const onboarding = read(`${featureDir}/onboarding-dialog.tsx`);
    expect(onboarding).toContain("OneTimeCredentials");
    expect(onboarding).toContain("Instance connected");
    expect(onboarding).toContain("Connect an n8n instance");
    expect(onboarding).toContain("setCredentials(null)");

    // No browser persistence or server-side secret re-display.
    for (const file of [
      "parse.ts",
      "client.ts",
      "instances-page.tsx",
      "onboarding-dialog.tsx",
      "one-time-credentials.tsx",
      "error-workflow-installer.tsx",
      "send-test-failure-control.tsx",
      "instance-row.tsx",
      "state.ts",
    ]) {
      const source = read(`${featureDir}/${file}`);
      expect(source, file).not.toContain("localStorage");
      expect(source, file).not.toContain("sessionStorage");
      expect(source, file).not.toContain("document.cookie");
      expect(source, file).not.toContain("encryptApiKey");
      expect(source, file).not.toContain("probeInstance");
      expect(source, file).not.toContain("node:crypto");
      expect(source, file).not.toContain("X-N8N-API-KEY");
    }
  });

  it("keeps the Error Workflow installer and Send test failure persistent on active rows", () => {
    const row = read(`${featureDir}/instance-row.tsx`);
    expect(row).toContain("<ErrorWorkflowInstaller");
    expect(row).toContain("<SendTestFailureControl");
    expect(row).toContain("isActiveInstance");
    expect(row).toContain(
      "isActiveInstance(item.status) && !suppressActions",
    );
    expect(row).toContain("webhookSecret={rotatedSecret}");
    expect(row).toContain('feedback.action === "rotate"');
    expect(row).toContain('feedback.kind === "success"');
    expect(row).toContain("This instance is disconnected.");
    expect(row).toContain("disabled={anyPending}");

    const index = read(`${featureDir}/index.ts`);
    expect(index).toContain("fetchErrorWorkflow");
    expect(index).toContain("errorWorkflowEndpoint");
    expect(index).toContain("ERROR_WORKFLOW_TOKEN_PLACEHOLDER");
    expect(index).toContain("ERROR_WORKFLOW_SECRET_PLACEHOLDER");
    expect(index).toContain("FetchErrorWorkflowResult");
    const actions = read(`${featureDir}/actions.ts`);
    expect(actions).toContain("errorWorkflowEndpoint");
    expect(actions).toContain("/error-workflow");
    const types = read(`${featureDir}/types.ts`);
    expect(types).toContain("FetchErrorWorkflowResult");
    expect(types).toContain("workflowJson");
  });

  it("builds a validated onboarding wizard with coss Dialog and accessible fields", () => {
    const dialog = read(`${featureDir}/onboarding-dialog.tsx`);
    expect(dialog).toContain('from "@/components/ui/dialog"');
    expect(dialog).toContain('from "@/components/ui/input"');
    expect(dialog).toContain("<Dialog");
    expect(dialog).toContain("<DialogContent");
    expect(dialog).toContain("<DialogTitle");
    expect(dialog).toContain("<DialogDescription");
    expect(dialog).toContain("<DialogPanel");
    expect(dialog).toContain("<DialogFooter");
    expect(dialog).toContain("<Input");
    expect(dialog).toContain("noValidate");
    expect(dialog).toContain('name="label"');
    expect(dialog).toContain('name="base_url"');
    expect(dialog).toContain('name="api_key"');
    expect(dialog).toContain('type="password"');
    expect(dialog).toContain("aria-invalid");
    expect(dialog).toContain("aria-describedby");
    expect(dialog).toContain('role="alert"');
    expect(dialog).toContain('variant="error"');
    expect(dialog).toContain("details.cancel()");
    expect(dialog).toContain("Connect instance");
    expect(dialog).toContain("Connecting…");
    expect(dialog).toContain("w-full sm:w-auto");
    expect(dialog).not.toContain("window.confirm");
    const actions = read(`${featureDir}/actions.ts`);
    expect(actions).toContain("validateOnboardingForm");
    expect(actions).toContain("isValidBaseUrl");
    expect(actions).toContain("Rotate key");
    expect(actions).toContain("Confirm rotate key");
    expect(actions).toContain("Confirm disconnect");
    expect(actions).toContain("INSTANCES_PATH = \"/app/instances\"");
  });

  it("uses the vendored coss Dialog for rotate/disconnect confirmation with pending guards", () => {
    const dialog = read(`${featureDir}/confirm-dialog.tsx`);
    expect(dialog).toContain('from "@/components/ui/dialog"');
    expect(dialog).toContain("<Dialog");
    expect(dialog).toContain("<DialogContent");
    expect(dialog).toContain("<DialogTitle");
    expect(dialog).toContain("<DialogFooter");
    expect(dialog).toContain("instanceActionCopy");
    expect(dialog).toContain("details.cancel()");
    expect(dialog).toContain("loading={pending}");
    expect(dialog).toContain("disabled={pending}");
    expect(dialog).toContain("Cancel");
    expect(dialog).toContain("confirmLabel");
    expect(dialog).not.toContain("window.confirm");
  });

  it("wires the browser transport only through instance API routes", () => {
    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("INSTANCES_API_PATH");
    expect(client).toContain("instanceEndpoint");
    expect(client).toContain("rotateKeyEndpoint");
    expect(client).toContain("testFailureEndpoint");
    expect(client).toContain("errorWorkflowEndpoint");
    expect(client).toContain("fetchErrorWorkflow");
    expect(client).toContain("isErrorWorkflowRecord");
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain('cache: "no-store"');
    expect(client).toContain('method: "GET"');
    expect(client).toContain('method: "POST"');
    expect(client).toContain('method: "DELETE"');
    expect(client).toContain("/api/failures");
    expect(client).not.toContain("/hooks/");
    const errorWorkflow = read(`${featureDir}/error-workflow.ts`);
    expect(errorWorkflow).toContain('from "@kintsugi/shared"');
    expect(errorWorkflow).toContain("buildErrorWorkflow");
    expect(errorWorkflow).toContain("serializeErrorWorkflow");
    expect(errorWorkflow).toContain("ERROR_WORKFLOW_TOKEN_PLACEHOLDER");
    expect(errorWorkflow).toContain("ERROR_WORKFLOW_SECRET_PLACEHOLDER");
    expect(errorWorkflow).not.toContain("n8n-nodes-base.errorTrigger");
    expect(errorWorkflow).not.toContain("n8n-nodes-base.httpRequest");
    expect(errorWorkflow).not.toContain("x-kintsugi-secret");
  });

  it("owns the Error Workflow JSON shape once in @kintsugi/shared", () => {
    const shared = read("packages/shared/src/error-workflow.ts");
    expect(shared).toContain("n8n-nodes-base.errorTrigger");
    expect(shared).toContain("n8n-nodes-base.httpRequest");
    expect(shared).toContain("x-kintsugi-secret");
    expect(shared).toContain("method: \"POST\"");
    expect(shared).toContain("url: hookUrl");
    expect(shared).toContain("kintsugi-error-workflow.json");
    const serverAdapter = read("apps/server/src/instances/error-workflow.ts");
    expect(serverAdapter).toContain('from "@kintsugi/shared"');
    expect(serverAdapter).not.toContain("n8n-nodes-base.errorTrigger");
    expect(serverAdapter).not.toContain("n8n-nodes-base.httpRequest");
    expect(serverAdapter).not.toContain("x-kintsugi-secret");
  });

  it("keeps responsive layout classes and the Instances nav active path", () => {
    const page = read(`${featureDir}/instances-page.tsx`);
    const row = read(`${featureDir}/instance-row.tsx`);
    const dialog = read(`${featureDir}/onboarding-dialog.tsx`);
    const oneTime = read(`${featureDir}/one-time-credentials.tsx`);
    const installer = read(`${featureDir}/error-workflow-installer.tsx`);
    const testControl = read(`${featureDir}/send-test-failure-control.tsx`);
    for (const source of [page, row, dialog, oneTime, installer, testControl]) {
      expect(source).toContain("min-w-0");
      expect(source).toContain("flex-col");
    }
    expect(page).toContain("w-full sm:w-auto");
    expect(oneTime).toContain("break-all");
    expect(dialog).toContain("break-words");
    expect(installer).toContain("w-full sm:w-auto");
    expect(testControl).toContain("w-full sm:w-auto");
    expect(testControl).toContain("break-all");
    expect(page).not.toContain("overflow-x-scroll");
    expect(navRoute).not.toContain("SectionPlaceholder");
    const nav = read("apps/web/features/shell/nav.ts");
    expect(nav).toContain('href === "/instances"');
    expect(nav).toContain('path === "/app/instances"');
  });

  it("records the issue #107 feature in the UI ledger, AGENTS.md, and README endpoint table", () => {
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #107");
    expect(ledger).toContain("`dialog`");
    expect(ledger).toContain("`card`");
    const agents = read("AGENTS.md");
    expect(agents).toContain("apps/web/features/instances/");
    expect(agents).toContain("InstancesPage");
    expect(agents).toContain("test-failure.ts");
    expect(agents).toContain("intake.ts");
    const readme = read("README.md");
    expect(readme).toContain("POST` | `/api/instances/:id/test-failure`");
    expect(readme).toContain("instance_inactive");
    expect(ledger).toContain("issue #476");
    expect(ledger).toContain("Error Workflow installer");
    expect(agents).toContain("error-workflow-installer.tsx");
    expect(agents).toContain("send-test-failure-control.tsx");
    expect(readme).toContain("Error Workflow installer");
  });
});
