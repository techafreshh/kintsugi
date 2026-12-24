import { describe, expect, it } from "vitest";
import {
  availableInstanceActions,
  errorWorkflowEndpoint,
  instanceActionCopy,
  instanceCountLabel,
  instanceEndpoint,
  INSTANCES_API_PATH,
  INSTANCES_PATH,
  INSTANCES_NAV_PATH,
  isActiveInstance,
  isDisconnectedInstance,
  isValidBaseUrl,
  rotateKeyEndpoint,
  testFailureEndpoint,
  validateOnboardingForm,
} from "../apps/web/features/instances/actions.js";
import {
  createInstance,
  disconnectInstance,
  fetchErrorWorkflow,
  fetchInstances,
  fetchLastEvents,
  rotateInstanceKey,
  sendTestFailure,
} from "../apps/web/features/instances/client.js";
import {
  buildErrorWorkflow,
  ERROR_WORKFLOW_FILENAME,
  ERROR_WORKFLOW_SECRET_PLACEHOLDER,
  ERROR_WORKFLOW_TOKEN_PLACEHOLDER,
  errorWorkflowFilename,
  serializeErrorWorkflow,
} from "../apps/web/features/instances/error-workflow.js";
import {
  deploymentBadgeVariant,
  deploymentTypeLabel,
  healthBadgeVariant,
  healthLabel,
  lastCheckedLabel,
  lastEventBadgeVariant,
  lastEventStatusLabel,
  lastEventTimestampLabel,
  scopeBadgeLabel,
  scopeState,
  scopeSummary,
  scopeWarning,
  statusBadgeVariantFor,
  statusLabel,
} from "../apps/web/features/instances/format.js";
import {
  apiMessageFrom,
  parseCreatePayload,
  parseDisconnectPayload,
  parseInstanceItem,
  parseInstancesPayload,
  parseLastEventEntries,
  parseRotatePayload,
  parseTestFailurePayload,
} from "../apps/web/features/instances/parse.js";
import {
  applyDisconnectSuccess,
  applyInstanceUpdated,
  clearRowFeedback,
  latestFailureByInstance,
  setRowFeedback,
} from "../apps/web/features/instances/state.js";
import type {
  InstanceItem,
  InstanceRowFeedback,
} from "../apps/web/features/instances/types.js";
import { isActiveNavPath } from "../apps/web/features/shell/nav.js";

/** Contract + behavior tests for issue #107 pure web modules and transport. */

const INSTANCE_ID = "33333333-3333-4333-8333-333333333333";
const FAILURE_ID = "55555555-5555-4555-8555-555555555555";
const HOOK_URL = "https://kintsugi.example/hooks/whk_abc";
const SECRET = "whs_secret_value";

function item(overrides: Partial<InstanceItem> = {}): InstanceItem {
  return {
    id: INSTANCE_ID,
    label: "Ops n8n",
    baseUrl: "https://n8n.example.test",
    status: "active",
    deploymentType: "self_hosted",
    scopes: ["workflow:read"],
    healthStatus: "healthy",
    lastCheckedAt: "2026-04-01T10:00:00.000Z",
    createdAt: "2026-04-01T09:00:00.000Z",
    updatedAt: "2026-04-01T10:00:00.000Z",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function serverInstance(overrides: Record<string, unknown> = {}) {
  return {
    id: INSTANCE_ID,
    label: "Ops n8n",
    base_url: "https://n8n.example.test",
    status: "active",
    deployment_type: "self_hosted",
    scopes: ["workflow:read", "workflow:execute"],
    health_status: "healthy",
    last_checked_at: "2026-04-01T10:00:00.000Z",
    created_at: "2026-04-01T09:00:00.000Z",
    updated_at: "2026-04-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("instance payload parsing", () => {
  it("normalizes snake_case and camelCase instance fields", () => {
    expect(parseInstanceItem(serverInstance())).toEqual({
      id: INSTANCE_ID,
      label: "Ops n8n",
      baseUrl: "https://n8n.example.test",
      status: "active",
      deploymentType: "self_hosted",
      scopes: ["workflow:read", "workflow:execute"],
      healthStatus: "healthy",
      lastCheckedAt: "2026-04-01T10:00:00.000Z",
      createdAt: "2026-04-01T09:00:00.000Z",
      updatedAt: "2026-04-01T10:00:00.000Z",
    });
    expect(
      parseInstanceItem({
        id: "i-1",
        name: "Camel",
        baseUrl: "https://n8n.camel.test",
        deploymentType: "cloud",
        healthStatus: null,
        scopes: ["a", "", 3, "a"],
      }),
    ).toMatchObject({
      id: "i-1",
      label: "Camel",
      baseUrl: "https://n8n.camel.test",
      deploymentType: "cloud",
      healthStatus: null,
      scopes: ["a"],
      lastCheckedAt: null,
    });
  });

  it("normalizes legacy placeholder scopes and keeps real scope sets", () => {
    expect(
      parseInstanceItem(serverInstance({ scopes: ["workflows:read"] }))
        ?.scopes,
    ).toEqual([]);
    expect(
      parseInstanceItem(serverInstance({ scopes: ["workflow:read"] }))
        ?.scopes,
    ).toEqual(["workflow:read"]);
    expect(
      parseInstanceItem(
        serverInstance({ scopes: ["workflows:read", "workflows:write"] }),
      )?.scopes,
    ).toEqual(["workflows:read", "workflows:write"]);
  });

  it("drops malformed rows and rejects non-list payloads", () => {
    expect(parseInstanceItem(null)).toBeNull();
    expect(parseInstanceItem({ label: "No id" })).toBeNull();
    expect(parseInstancesPayload({})).toBeNull();
    expect(parseInstancesPayload(null)).toBeNull();
    const list = parseInstancesPayload({
      instances: [
        serverInstance(),
        serverInstance(),
        { label: "broken" },
        serverInstance({ id: "second", label: "Second" }),
      ],
    });
    expect(list?.map((entry) => entry.id)).toEqual([INSTANCE_ID, "second"]);
    expect(parseInstancesPayload([serverInstance({ id: "bare" })])?.length).toBe(1);
  });

  it("parses create payload with one-time hook credentials", () => {
    const parsed = parseCreatePayload({
      ...serverInstance(),
      created: true,
      hook_url: HOOK_URL,
      webhook_token: "whk_abc",
      webhook_secret: SECRET,
    });
    expect(parsed?.item.id).toBe(INSTANCE_ID);
    expect(parsed?.credentials).toEqual({
      instanceId: INSTANCE_ID,
      label: "Ops n8n",
      hookUrl: HOOK_URL,
      webhookToken: "whk_abc",
      webhookSecret: SECRET,
    });
    expect(parseCreatePayload(serverInstance())).toBeNull();
    expect(
      parseCreatePayload({ ...serverInstance(), hook_url: HOOK_URL }),
    ).toBeNull();
  });

  it("parses rotate, disconnect, test-failure, and last-event payloads", () => {
    expect(
      parseRotatePayload({
        ...serverInstance(),
        rotated: true,
        webhook_secret: "whs_new",
      }),
    ).toMatchObject({
      item: { id: INSTANCE_ID },
      webhookSecret: "whs_new",
    });
    expect(parseRotatePayload(serverInstance())).toBeNull();
    expect(
      parseDisconnectPayload({ ok: true, id: INSTANCE_ID, status: "disconnected" }),
    ).toEqual({ id: INSTANCE_ID, status: "disconnected" });
    expect(parseDisconnectPayload({ ok: true })).toBeNull();
    expect(
      parseTestFailurePayload({
        ok: true,
        failure_id: FAILURE_ID,
        created: true,
      }),
    ).toEqual({ failureId: FAILURE_ID, created: true });
    expect(
      parseTestFailurePayload({ failureId: FAILURE_ID, created: false }),
    ).toEqual({ failureId: FAILURE_ID, created: false });
    expect(parseTestFailurePayload({ ok: true })).toBeNull();
    expect(
      parseLastEventEntries({
        failures: [
          {
            id: FAILURE_ID,
            instance_id: INSTANCE_ID,
            status: "new",
            created_at: "2026-04-01T11:00:00.000Z",
          },
          { id: "no-instance" },
          null,
        ],
      }),
    ).toEqual([
      {
        failureId: FAILURE_ID,
        instanceId: INSTANCE_ID,
        status: "new",
        createdAt: "2026-04-01T11:00:00.000Z",
      },
    ]);
    expect(parseLastEventEntries({ failures: "nope" })).toBeNull();
    expect(apiMessageFrom({ error: "instance_inactive" })).toBe("instance_inactive");
    expect(apiMessageFrom({ message: "nope" })).toBe("nope");
    expect(apiMessageFrom(null)).toBeNull();
  });
});

describe("instance screen rules", () => {
  it("exposes route, API endpoint, and count contracts", () => {
    expect(INSTANCES_PATH).toBe("/app/instances");
    expect(INSTANCES_NAV_PATH).toBe("/instances");
    expect(INSTANCES_API_PATH).toBe("/api/instances");
    expect(instanceEndpoint(INSTANCE_ID)).toBe(`/api/instances/${INSTANCE_ID}`);
    expect(rotateKeyEndpoint(INSTANCE_ID)).toBe(
      `/api/instances/${INSTANCE_ID}/rotate-key`,
    );
    expect(testFailureEndpoint(INSTANCE_ID)).toBe(
      `/api/instances/${INSTANCE_ID}/test-failure`,
    );
    expect(errorWorkflowEndpoint(INSTANCE_ID)).toBe(
      `/api/instances/${INSTANCE_ID}/error-workflow`,
    );
    expect(instanceCountLabel(0)).toBe("0 instances");
    expect(instanceCountLabel(1)).toBe("1 instance");
    expect(instanceCountLabel(3)).toBe("3 instances");
  });

  it("gates rotate/disconnect on active status and maps confirmation copy", () => {
    expect(isActiveInstance("active")).toBe(true);
    expect(isActiveInstance(" ACTIVE ")).toBe(true);
    expect(isDisconnectedInstance("disconnected")).toBe(true);
    expect(availableInstanceActions("active")).toEqual(["rotate", "disconnect"]);
    expect(availableInstanceActions("disconnected")).toEqual([]);
    const rotate = instanceActionCopy("rotate");
    expect(rotate).toMatchObject({
      label: "Rotate key",
      confirmLabel: "Confirm rotate key",
      rowVariant: "outline",
    });
    const disconnect = instanceActionCopy("disconnect");
    expect(disconnect).toMatchObject({
      label: "Disconnect",
      confirmLabel: "Confirm disconnect",
      rowVariant: "destructive-outline",
    });
  });

  it("validates onboarding fields before calling the API", () => {
    const valid = validateOnboardingForm({
      label: "  Ops n8n ",
      baseUrl: " https://n8n.example.test ",
      apiKey: " secret-key ",
    });
    expect(valid).toEqual({
      ok: true,
      input: {
        label: "Ops n8n",
        baseUrl: "https://n8n.example.test",
        apiKey: "secret-key",
      },
    });
    const empty = validateOnboardingForm({ label: " ", baseUrl: "", apiKey: "" });
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.errors.label).toBeDefined();
      expect(empty.errors.baseUrl).toBeDefined();
      expect(empty.errors.apiKey).toBeDefined();
    }
    for (const url of ["ftp://n8n.test", "not-a-url", "http://"]) {
      expect(isValidBaseUrl(url)).toBe(false);
      const result = validateOnboardingForm({
        label: "x",
        baseUrl: url,
        apiKey: "key",
      });
      expect(result.ok, url).toBe(false);
    }
    expect(isValidBaseUrl("http://localhost:5678")).toBe(true);
  });
});

describe("instance presentation", () => {
  it("renders canonical lowercase status, health, and type labels", () => {
    expect(statusLabel("Active")).toBe("active");
    expect(statusLabel("disconnected")).toBe("disconnected");
    expect(statusLabel(" ")).toBe("unknown");
    expect(healthLabel("healthy")).toBe("healthy");
    expect(healthLabel("unreachable")).toBe("unreachable");
    expect(healthLabel(null)).toBe("unknown");
    expect(deploymentTypeLabel("self_hosted")).toBe("self_hosted");
    expect(deploymentTypeLabel("cloud")).toBe("cloud");
    expect(deploymentTypeLabel(null)).toBe("unknown");
    expect(statusBadgeVariantFor("active")).toBe("success");
    expect(statusBadgeVariantFor("disconnected")).toBe("secondary");
    expect(healthBadgeVariant("healthy")).toBe("success");
    expect(healthBadgeVariant("unreachable")).toBe("error");
    expect(healthBadgeVariant(null)).toBe("outline");
    expect(deploymentBadgeVariant("cloud")).toBe("info");
    expect(deploymentBadgeVariant("self_hosted")).toBe("outline");
    expect(scopeSummary(["workflow:read"])).toBe("workflow:read");
    expect(scopeSummary([])).toBe("—");
  });

  it("classifies recorded, empty, and full-access scope sets", () => {
    expect(scopeState(["workflow:read", "workflow:execute"])).toBe("recorded");
    expect(scopeState(["workflow:read"])).toBe("recorded");
    expect(scopeState(["workflows:read", "workflows:write"])).toBe(
      "recorded",
    );
    expect(scopeState(["workflows:read"])).toBe("empty");
    expect(scopeState([" Workflows:Read "])).toBe("empty");
    expect(scopeState([])).toBe("empty");
    expect(scopeState([" ", ""])).toBe("empty");
    for (const token of [
      "*",
      "all",
      "ALL",
      "full-access",
      "full_access",
      "fullaccess",
      "unrestricted",
      " Unrestricted ",
    ]) {
      expect(scopeState(["workflow:read", token]), token).toBe("full_access");
    }
    expect(scopeState(["workflow:read", "workflow:execute"])).not.toBe(
      "full_access",
    );

    expect(scopeWarning(["workflow:read"])).toBeNull();
    expect(scopeWarning(["workflow:read", "workflow:execute"])).toBeNull();

    const emptyWarning = scopeWarning([]);
    expect(emptyWarning).not.toBeNull();
    expect(emptyWarning?.state).toBe("empty");
    expect(emptyWarning?.title).toBe("No scopes recorded");
    const emptyText = JSON.stringify(emptyWarning);
    expect(emptyText).toContain("No scopes recorded");
    expect(emptyText).toContain("older instance");
    expect(emptyText).toContain("full-access API key");
    expect(emptyText).toContain("scoped n8n API key");

    const legacyWarning = scopeWarning(["workflows:read"]);
    expect(legacyWarning).toEqual(emptyWarning);
    expect(scopeBadgeLabel(["workflows:read"])).toBe("No scopes recorded");

    const fullAccessWarning = scopeWarning(["*"]);
    expect(fullAccessWarning).not.toBeNull();
    expect(fullAccessWarning?.state).toBe("full_access");
    const fullAccessText = JSON.stringify(fullAccessWarning);
    expect(fullAccessText).toContain("full-access API key");
    expect(fullAccessText).toContain("least-privilege");
    expect(fullAccessText).toContain("scoped n8n API key");

    expect(scopeBadgeLabel(["workflow:read"])).toBe("Scopes recorded");
    expect(scopeBadgeLabel(["workflows:read", "workflows:write"])).toBe(
      "Scopes recorded",
    );
    expect(scopeBadgeLabel([])).toBe("No scopes recorded");
    expect(scopeBadgeLabel(["all"])).toBe("Full-access API key");
  });

  it("formats last checked and last event presentation", () => {
    expect(lastCheckedLabel(null)).toBe("—");
    expect(lastCheckedLabel("2026-04-01T10:00:00.000Z")).toContain("2026");
    expect(lastEventStatusLabel(null)).toBe("—");
    expect(lastEventTimestampLabel(null)).toBe("—");
    expect(lastEventBadgeVariant(null)).toBe("outline");
    const event = {
      failureId: FAILURE_ID,
      status: "new",
      createdAt: "2026-04-01T11:00:00.000Z",
    };
    expect(lastEventStatusLabel(event)).toBe("new");
    expect(lastEventTimestampLabel(event)).toContain("2026");
    expect(lastEventBadgeVariant(event)).toBe("info");

    const statusEvent = (status: string) => ({
      failureId: FAILURE_ID,
      status,
      createdAt: "2026-04-01T11:00:00.000Z",
    });
    const aliasCases: Array<[string, string, string]> = [
      ["patched", "patch_ready", "warning"],
      ["patching", "patch_ready", "warning"],
      ["received", "new", "info"],
      ["verifying", "replaying", "info"],
      ["failed", "replay_failed", "error"],
      ["rejected", "dismissed", "secondary"],
      ["flagged", "awaiting_approval", "warning"],
      ["promoted", "published", "success"],
      ["reverted", "rolled_back", "secondary"],
    ];
    for (const [raw, pill, variant] of aliasCases) {
      const aliasEvent = statusEvent(raw);
      expect(lastEventStatusLabel(aliasEvent), raw).toBe(pill);
      expect(lastEventBadgeVariant(aliasEvent), raw).toBe(variant);
    }
    for (const pill of [
      "new",
      "diagnosing",
      "diagnosed",
      "patch_ready",
      "replaying",
      "replay_passed",
      "replay_failed",
      "awaiting_approval",
      "publishing",
      "published",
      "verified",
      "rolled_back",
      "dismissed",
    ]) {
      expect(lastEventStatusLabel(statusEvent(pill)), pill).toBe(pill);
    }
    expect(lastEventStatusLabel(statusEvent("  "))).toBe("unknown");
    expect(lastEventBadgeVariant(statusEvent("  "))).toBe("outline");
  });
});

describe("prebuilt Error Workflow JSON", () => {
  it("connects an Error Trigger to an HTTP POST with the hook secret header", () => {
    const workflow = buildErrorWorkflow(HOOK_URL, SECRET) as {
      name: string;
      nodes: Array<{
        name: string;
        type: string;
        parameters: Record<string, unknown>;
      }>;
      connections: Record<string, unknown>;
    };
    expect(workflow.nodes).toHaveLength(2);
    const trigger = workflow.nodes.find(
      (node) => node.type === "n8n-nodes-base.errorTrigger",
    );
    const http = workflow.nodes.find(
      (node) => node.type === "n8n-nodes-base.httpRequest",
    );
    expect(trigger?.parameters).toEqual({});
    expect(http?.parameters).toMatchObject({
      method: "POST",
      url: HOOK_URL,
      sendHeaders: true,
      sendBody: true,
    });
    const headers = (
      http?.parameters.headerParameters as {
        parameters: Array<{ name: string; value: string }>;
      }
    ).parameters;
    expect(headers).toContainEqual({
      name: "x-kintsugi-secret",
      value: SECRET,
    });
    expect(workflow.connections).toEqual({
      [trigger?.name as string]: {
        main: [[{ node: http?.name as string, type: "main", index: 0 }]],
      },
    });
    expect(errorWorkflowFilename()).toBe(ERROR_WORKFLOW_FILENAME);
    const serialized = serializeErrorWorkflow(HOOK_URL, SECRET);
    expect(JSON.parse(serialized)).toEqual(workflow);
    expect(serialized.endsWith("\n")).toBe(true);
  });
});

describe("instance state reducers", () => {
  it("appends created rows and replaces updated rows in place", () => {
    const existing = item({ id: "first" });
    const created = item({ id: "second", label: "Second" });
    const afterCreate = applyInstanceUpdated([existing], created);
    expect(afterCreate.map((entry) => entry.id)).toEqual(["first", "second"]);

    const updated = item({ id: "first", label: "Renamed", status: "active" });
    const afterUpdate = applyInstanceUpdated(afterCreate, updated);
    expect(afterUpdate.map((entry) => entry.id)).toEqual(["first", "second"]);
    expect(afterUpdate[0].label).toBe("Renamed");
  });

  it("applies disconnect status without touching other rows", () => {
    const rows = [item({ id: "a" }), item({ id: "b" })];
    const next = applyDisconnectSuccess(rows, "a", "disconnected");
    expect(next[0].status).toBe("disconnected");
    expect(next[1].status).toBe("active");
  });

  it("selects the newest failure per instance and manages feedback", () => {
    const events = latestFailureByInstance([
      {
        failureId: "old",
        instanceId: "a",
        status: "new",
        createdAt: "2026-04-01T09:00:00.000Z",
      },
      {
        failureId: "newer",
        instanceId: "a",
        status: "verified",
        createdAt: "2026-04-01T11:00:00.000Z",
      },
      {
        failureId: "other",
        instanceId: "b",
        status: "failed",
        createdAt: "bad-date",
      },
    ]);
    expect(events.a).toEqual({
      failureId: "newer",
      status: "verified",
      createdAt: "2026-04-01T11:00:00.000Z",
    });
    expect(events.b).toEqual({
      failureId: "other",
      status: "failed",
      createdAt: "bad-date",
    });

    const entry: InstanceRowFeedback = {
      instanceId: "a",
      action: "rotate",
      kind: "success",
      message: "Key rotated.",
      webhookSecret: "whs_new",
    };
    const withFeedback = setRowFeedback({}, entry);
    expect(withFeedback.a).toEqual(entry);
    expect(clearRowFeedback(withFeedback, "a")).toEqual({});
    expect(clearRowFeedback(withFeedback, "missing")).toBe(withFeedback);
  });
});

describe("instances transport", () => {
  it("GETs the list with same-origin credentials and no-store cache", async () => {
    const calls: Array<{ input: Parameters<typeof fetch>[0]; init?: RequestInit }> = [];
    const fetchFn = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push({ input, init });
      return jsonResponse({ instances: [serverInstance()] });
    }) as typeof fetch;
    const result = await fetchInstances(fetchFn);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.instances[0].id).toBe(INSTANCE_ID);
    expect(calls).toHaveLength(1);
    expect(String(calls[0].input)).toBe("/api/instances");
    expect(calls[0].init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
  });

  it("maps network, auth, and malformed list failures", async () => {
    const offline = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    expect(await fetchInstances(offline)).toMatchObject({
      ok: false,
      error: "network",
    });
    const unauthorized = (async () => jsonResponse({ error: "unauthorized" }, 401)) as typeof fetch;
    expect(await fetchInstances(unauthorized)).toMatchObject({
      ok: false,
      error: "unauthorized",
    });
    const forbidden = (async () => jsonResponse({ error: "forbidden" }, 403)) as typeof fetch;
    expect(await fetchInstances(forbidden)).toMatchObject({
      ok: false,
      error: "forbidden",
    });
    const malformed = (async () => jsonResponse({ nope: true })) as typeof fetch;
    expect(await fetchInstances(malformed)).toMatchObject({
      ok: false,
      error: "malformed",
    });
    const server = (async () => jsonResponse({ error: "boom" }, 500)) as typeof fetch;
    expect(await fetchInstances(server)).toMatchObject({
      ok: false,
      error: "server",
    });
  });

  it("POSTs create with snake_case body and returns one-time credentials", async () => {
    const calls: Array<{ input: Parameters<typeof fetch>[0]; init?: RequestInit }> = [];
    const fetchFn = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push({ input, init });
      return jsonResponse(
        {
          ...serverInstance(),
          created: true,
          hook_url: HOOK_URL,
          webhook_token: "whk_abc",
          webhook_secret: SECRET,
        },
        201,
      );
    }) as typeof fetch;
    const result = await createInstance(
      {
        label: "Ops n8n",
        baseUrl: "https://n8n.example.test",
        apiKey: "n8n-key",
      },
      fetchFn,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.credentials.hookUrl).toBe(HOOK_URL);
      expect(result.credentials.webhookSecret).toBe(SECRET);
    }
    expect(calls[0]).toMatchObject({
      input: "/api/instances",
    });
    expect(calls[0].init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
    });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      label: "Ops n8n",
      base_url: "https://n8n.example.test",
      api_key: "n8n-key",
    });
  });

  it("maps create 400 and malformed 201 responses", async () => {
    const badRequest = (async () =>
      jsonResponse({ error: "invalid_request" }, 400)) as typeof fetch;
    const result = await createInstance(
      { label: "", baseUrl: "x", apiKey: "" },
      badRequest,
    );
    expect(result).toMatchObject({ ok: false, error: "bad_request" });
    if (!result.ok) expect(result.message).not.toContain("invalid_request");

    const malformed = (async () =>
      jsonResponse(serverInstance(), 201)) as typeof fetch;
    expect(
      await createInstance(
        { label: "x", baseUrl: "https://x.test", apiKey: "k" },
        malformed,
      ),
    ).toMatchObject({ ok: false, error: "malformed" });
  });

  it("rotate, disconnect, and test-failure map their endpoints and statuses", async () => {
    const calls: string[] = [];
    const fetchFn = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      const url = String(input);
      if (url.endsWith("/rotate-key")) {
        return jsonResponse({
          ...serverInstance(),
          rotated: true,
          webhook_secret: "whs_new",
        });
      }
      if (url.endsWith("/test-failure")) {
        return jsonResponse({
          ok: true,
          failure_id: FAILURE_ID,
          created: true,
        });
      }
      return jsonResponse({ ok: true, id: INSTANCE_ID, status: "disconnected" });
    }) as typeof fetch;

    const rotated = await rotateInstanceKey(INSTANCE_ID, fetchFn);
    expect(rotated).toMatchObject({ ok: true, webhookSecret: "whs_new" });
    const tested = await sendTestFailure(INSTANCE_ID, fetchFn);
    expect(tested).toEqual({
      ok: true,
      failureId: FAILURE_ID,
      created: true,
    });
    const disconnected = await disconnectInstance(INSTANCE_ID, fetchFn);
    expect(disconnected).toEqual({
      ok: true,
      id: INSTANCE_ID,
      status: "disconnected",
    });
    expect(calls).toEqual([
      `POST /api/instances/${INSTANCE_ID}/rotate-key`,
      `POST /api/instances/${INSTANCE_ID}/test-failure`,
      `DELETE /api/instances/${INSTANCE_ID}`,
    ]);

    const conflictFn = (async () =>
      jsonResponse({ error: "instance_inactive" }, 409)) as typeof fetch;
    const inactive = await sendTestFailure(INSTANCE_ID, conflictFn);
    expect(inactive).toMatchObject({ ok: false, error: "conflict" });
    if (!inactive.ok) expect(inactive.message).toContain("disconnected");

    const missingFn = (async () =>
      jsonResponse({ error: "not_found" }, 404)) as typeof fetch;
    expect(await rotateInstanceKey(INSTANCE_ID, missingFn)).toMatchObject({
      ok: false,
      error: "not_found",
    });
    expect(await disconnectInstance(INSTANCE_ID, missingFn)).toMatchObject({
      ok: false,
      error: "not_found",
    });
    expect(await sendTestFailure(INSTANCE_ID, missingFn)).toMatchObject({
      ok: false,
      error: "not_found",
    });
  });

  it("fetches the Error Workflow JSON with GET placeholders or POST secret", async () => {
    const workflow = buildErrorWorkflow(
      "https://kintsugi.example/hooks/REPLACE_WITH_WEBHOOK_TOKEN",
      ERROR_WORKFLOW_SECRET_PLACEHOLDER,
    );
    const calls: Array<{
      input: Parameters<typeof fetch>[0];
      init?: RequestInit;
    }> = [];
    const fetchFn = (async (
      input: Parameters<typeof fetch>[0],
      init?: RequestInit,
    ) => {
      calls.push({ input, init });
      return jsonResponse(workflow);
    }) as typeof fetch;

    const placeholder = await fetchErrorWorkflow(INSTANCE_ID, {}, fetchFn);
    expect(placeholder.ok).toBe(true);
    if (placeholder.ok) {
      expect(placeholder.workflowJson.endsWith("\n")).toBe(true);
      expect(placeholder.workflowJson).toContain("\n  \"name\"");
      expect(JSON.parse(placeholder.workflowJson)).toEqual(workflow);
    }
    expect(String(calls[0].input)).toBe(
      `/api/instances/${INSTANCE_ID}/error-workflow`,
    );
    expect(calls[0].init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    expect(calls[0].init?.body).toBeUndefined();

    const rotated = await fetchErrorWorkflow(
      INSTANCE_ID,
      { webhookSecret: " whs_rotated " },
      fetchFn,
    );
    expect(rotated.ok).toBe(true);
    expect(String(calls[1].input)).toBe(
      `/api/instances/${INSTANCE_ID}/error-workflow`,
    );
    expect(calls[1].init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    });
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      secret: "whs_rotated",
    });
    expect(ERROR_WORKFLOW_TOKEN_PLACEHOLDER).toBe("REPLACE_WITH_WEBHOOK_TOKEN");
    expect(ERROR_WORKFLOW_SECRET_PLACEHOLDER).toBe(
      "REPLACE_WITH_WEBHOOK_SECRET",
    );
  });

  it("maps Error Workflow transport failures and malformed payloads", async () => {
    const offline = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    expect(await fetchErrorWorkflow(INSTANCE_ID, {}, offline)).toMatchObject({
      ok: false,
      error: "network",
    });
    const unauthorized = (async () =>
      jsonResponse({ error: "unauthorized" }, 401)) as typeof fetch;
    expect(
      await fetchErrorWorkflow(INSTANCE_ID, {}, unauthorized),
    ).toMatchObject({ ok: false, error: "unauthorized" });
    const forbidden = (async () =>
      jsonResponse({ error: "forbidden" }, 403)) as typeof fetch;
    expect(
      await fetchErrorWorkflow(INSTANCE_ID, {}, forbidden),
    ).toMatchObject({ ok: false, error: "forbidden" });
    const missing = (async () =>
      jsonResponse({ error: "not_found" }, 404)) as typeof fetch;
    expect(
      await fetchErrorWorkflow(INSTANCE_ID, {}, missing),
    ).toMatchObject({ ok: false, error: "not_found" });
    const badRequest = (async () =>
      jsonResponse({ error: "invalid_request" }, 400)) as typeof fetch;
    expect(
      await fetchErrorWorkflow(INSTANCE_ID, { webhookSecret: "s" }, badRequest),
    ).toMatchObject({ ok: false, error: "bad_request" });
    const server = (async () =>
      jsonResponse({ message: "upstream failed" }, 500)) as typeof fetch;
    const serverResult = await fetchErrorWorkflow(INSTANCE_ID, {}, server);
    expect(serverResult).toMatchObject({
      ok: false,
      error: "server",
      message: "upstream failed",
    });
    for (const body of [{}, { nodes: [] }, [], null]) {
      const malformed = (async () => jsonResponse(body)) as typeof fetch;
      expect(
        await fetchErrorWorkflow(INSTANCE_ID, {}, malformed),
      ).toMatchObject({ ok: false, error: "malformed" });
    }
  });

  it("fetches last events best-effort from the failures list", async () => {
    const fetchFn = (async (input: Parameters<typeof fetch>[0]) => {
      expect(String(input)).toBe("/api/failures");
      return jsonResponse({
        failures: [
          {
            id: "old",
            instance_id: INSTANCE_ID,
            status: "new",
            created_at: "2026-04-01T09:00:00.000Z",
          },
          {
            id: FAILURE_ID,
            instance_id: INSTANCE_ID,
            status: "verified",
            created_at: "2026-04-01T11:00:00.000Z",
          },
        ],
      });
    }) as typeof fetch;
    const result = await fetchLastEvents(fetchFn);
    expect(result).toEqual({
      ok: true,
      events: {
        [INSTANCE_ID]: {
          failureId: FAILURE_ID,
          status: "verified",
          createdAt: "2026-04-01T11:00:00.000Z",
        },
      },
    });
    const offline = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    expect(await fetchLastEvents(offline)).toMatchObject({ ok: false });
    const failure500 = (async () => jsonResponse({ error: "x" }, 500)) as typeof fetch;
    expect(await fetchLastEvents(failure500)).toMatchObject({ ok: false });
  });
});

describe("instances nav active path", () => {
  it("marks Instances active for both /instances and /app/instances routes", () => {
    expect(isActiveNavPath("/instances", "/instances")).toBe(true);
    expect(isActiveNavPath("/instances", "/instances/")).toBe(true);
    expect(isActiveNavPath("/instances", "/app/instances")).toBe(true);
    expect(isActiveNavPath("/instances", "/app/instances/")).toBe(true);
    expect(isActiveNavPath("/instances", "/app/failures")).toBe(false);
    expect(isActiveNavPath("/failures", "/app/failures")).toBe(true);
  });
});
