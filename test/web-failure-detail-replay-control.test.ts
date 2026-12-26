import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  queueReplay,
  type QueueReplayResult,
} from "../apps/web/features/failures/detail/client.js";
import {
  REPLAY_MALFORMED_MESSAGE,
  REPLAY_NETWORK_MESSAGE,
  REPLAY_POLL_INTERVAL_MS,
  REPLAY_POLL_MAX_ATTEMPTS,
  REPLAY_STRATEGY_CHOICES,
  hasInFlightReplay,
  isReplayInFlight,
  isReplayQueueable,
  latestPatchForReplay,
  replayQueueErrorMessage,
  replayQueueUnavailableReason,
  replayStrategyLabel,
  type ReplayQueueStrategy,
} from "../apps/web/features/failures/detail/replay-actions.js";
import type {
  FailureDetailPatch,
  FailureDetailReplay,
} from "../apps/web/features/failures/detail/types.js";

/**
 * Behavior and static contracts for queueing replays from the failure detail
 * screen (issue #345): pure queue rules, same-origin POST transport, control
 * composition, polling, and read-only demo isolation.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function patch(status: string, id = "patch-1"): FailureDetailPatch {
  return {
    id,
    status,
    riskLevel: "low",
    diff: { added: [], removed: [], changed: [] },
    ops: [],
    createdAt: null,
    updatedAt: null,
  };
}

function replay(
  status: string,
  outcome: string,
): Pick<FailureDetailReplay, "status" | "outcome"> {
  return { status, outcome };
}

interface CapturedRequest {
  url: string;
  init: RequestInit | undefined;
}

function mockFetch(response: Response | Error): {
  fetchFn: typeof fetch;
  requests: CapturedRequest[];
} {
  const requests: CapturedRequest[] = [];
  const fetchFn = (async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ): Promise<Response> => {
    requests.push({ url: String(input), init });
    if (response instanceof Error) throw response;
    return response;
  }) as typeof fetch;
  return { fetchFn, requests };
}

describe("replay queue rules", () => {
  it("exposes runner and test-run choices and poll bounds", () => {
    expect(REPLAY_STRATEGY_CHOICES).toEqual([
      { value: "runner", label: "Runner" },
      { value: "test-run", label: "Test run" },
    ]);
    expect(REPLAY_POLL_INTERVAL_MS).toBe(1000);
    expect(REPLAY_POLL_MAX_ATTEMPTS).toBe(60);
    expect(replayStrategyLabel("runner")).toBe("Runner");
    expect(replayStrategyLabel("test-run")).toBe("Test run");
  });

  it("selects the latest patch and queues only patch_ready patches", () => {
    expect(latestPatchForReplay([])).toBeNull();
    const older = patch("patch_ready", "patch-old");
    const newer = patch("published", "patch-new");
    expect(latestPatchForReplay([older, newer])?.id).toBe("patch-new");

    expect(isReplayQueueable(null)).toBe(false);
    expect(isReplayQueueable(patch("patch_ready"))).toBe(true);
    expect(isReplayQueueable(patch("patch-ready"))).toBe(true);
    expect(isReplayQueueable(patch("PATCH READY"))).toBe(true);
    for (const status of ["diagnosed", "patched", "published", "dismissed", ""]) {
      expect(isReplayQueueable(patch(status)), status).toBe(false);
    }

    expect(replayQueueUnavailableReason(patch("patch_ready"))).toBeNull();
    expect(replayQueueUnavailableReason(null)).toContain("patch has been planned");
    expect(replayQueueUnavailableReason(patch("patched"))).toContain("patch_ready");
    expect(replayQueueUnavailableReason(patch(""))).toContain("unknown");
  });

  it("detects in-flight replay statuses and outcomes with normal aliases", () => {
    for (const status of ["queued", "pending", "running", "in_progress", "in-progress", "RUNNING", "inProgress"]) {
      expect(isReplayInFlight(status), status).toBe(true);
    }
    for (const status of ["passed", "failed", "error", "", "  ", null, undefined]) {
      expect(isReplayInFlight(status), String(status)).toBe(false);
    }
    expect(hasInFlightReplay([])).toBe(false);
    expect(hasInFlightReplay([replay("passed", "passed")])).toBe(false);
    expect(hasInFlightReplay([replay("passed", "passed"), replay("queued", "queued")])).toBe(true);
    expect(hasInFlightReplay([replay("passed", "running")])).toBe(true);
  });

  it("maps replay API errors and codes to readable copy", () => {
    expect(replayQueueErrorMessage(409, "evaluation_trigger_missing")).toContain("evaluation trigger");
    expect(replayQueueErrorMessage(409, "approval_required")).toContain("Approval");
    expect(replayQueueErrorMessage(409, "invalid_status")).toContain("patch_ready");
    expect(replayQueueErrorMessage(400, "invalid_request")).toContain("invalid");
    expect(replayQueueErrorMessage(400, "invalid_strategy")).toContain("invalid");
    expect(replayQueueErrorMessage(401)).toContain("Sign in");
    expect(replayQueueErrorMessage(403)).toContain("permission");
    expect(replayQueueErrorMessage(404)).toContain("no longer exists");
    expect(replayQueueErrorMessage(409)).toContain("current state");
    expect(replayQueueErrorMessage(503, "enqueue_failed")).toContain("unavailable");
    expect(replayQueueErrorMessage(500)).toContain("could not queue");
  });
});

describe("queueReplay transport", () => {
  it("POSTs the strategy to the patch replay route and parses nested replay fields", async () => {
    const { fetchFn, requests } = mockFetch(
      jsonResponse(
        {
          ok: true,
          id: "replay-top",
          runner_type: "test-run",
          replay: { id: "replay-nested", runner_type: "test-run" },
        },
        202,
      ),
    );
    const result = await queueReplay("patch/with space", "test-run", fetchFn);
    expect(result).toEqual({
      ok: true,
      replayId: "replay-nested",
      runnerType: "test-run",
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/api/patches/patch%2Fwith%20space/replay");
    expect(requests[0]?.init?.method).toBe("POST");
    expect(requests[0]?.init?.credentials).toBe("same-origin");
    expect(requests[0]?.init?.headers).toMatchObject({
      accept: "application/json",
      "content-type": "application/json",
    });
    expect(requests[0]?.init?.body).toBe(JSON.stringify({ strategy: "test-run" }));
  });

  it("accepts top-level replay fields and null runner type fallback", async () => {
    const topLevel = mockFetch(
      jsonResponse({ id: "replay-top", runner_type: "runner" }, 202),
    );
    await expect(
      queueReplay("patch-1", "runner", topLevel.fetchFn),
    ).resolves.toEqual({
      ok: true,
      replayId: "replay-top",
      runnerType: "runner",
    });

    const noRunner = mockFetch(jsonResponse({ replay_id: "replay-2" }, 202));
    await expect(
      queueReplay("patch-1", "runner", noRunner.fetchFn),
    ).resolves.toEqual({
      ok: true,
      replayId: "replay-2",
      runnerType: null,
    });
  });

  it("maps non-202 statuses and server error codes", async () => {
    const cases: Array<{
      status: number;
      body: unknown;
      error: Extract<QueueReplayResult, { ok: false }>["error"];
      message: string;
    }> = [
      {
        status: 400,
        body: { error: "invalid_strategy" },
        error: "invalid",
        message: "invalid",
      },
      {
        status: 401,
        body: { error: "unauthorized" },
        error: "unauthorized",
        message: "Sign in",
      },
      {
        status: 403,
        body: { error: "forbidden" },
        error: "forbidden",
        message: "permission",
      },
      {
        status: 404,
        body: { error: "not_found" },
        error: "not_found",
        message: "no longer exists",
      },
      {
        status: 409,
        body: { error: "evaluation_trigger_missing" },
        error: "conflict",
        message: "evaluation trigger",
      },
      {
        status: 409,
        body: { error: "approval_required" },
        error: "conflict",
        message: "Approval",
      },
      {
        status: 409,
        body: { error: "invalid_status" },
        error: "conflict",
        message: "patch_ready",
      },
      {
        status: 503,
        body: { error: "enqueue_failed" },
        error: "server",
        message: "unavailable",
      },
    ];
    for (const entry of cases) {
      const { fetchFn } = mockFetch(jsonResponse(entry.body, entry.status));
      const result = await queueReplay("patch-1", "runner", fetchFn);
      expect(result.ok, JSON.stringify(entry)).toBe(false);
      if (result.ok) continue;
      expect(result.error, JSON.stringify(entry)).toBe(entry.error);
      expect(result.message, JSON.stringify(entry)).toContain(entry.message);
    }
  });

  it("maps network failures and malformed 202 payloads", async () => {
    const network = mockFetch(new Error("offline"));
    await expect(
      queueReplay("patch-1", "runner", network.fetchFn),
    ).resolves.toEqual({
      ok: false,
      error: "network",
      message: REPLAY_NETWORK_MESSAGE,
    });

    const missingId = mockFetch(jsonResponse({ ok: true }, 202));
    await expect(
      queueReplay("patch-1", "runner", missingId.fetchFn),
    ).resolves.toEqual({
      ok: false,
      error: "malformed",
      message: REPLAY_MALFORMED_MESSAGE,
    });

    const badJson = mockFetch(new Response("not json", { status: 202 }));
    await expect(
      queueReplay("patch-1", "runner", badJson.fetchFn),
    ).resolves.toEqual({
      ok: false,
      error: "malformed",
      message: REPLAY_MALFORMED_MESSAGE,
    });
  });
});

describe("failure detail replay control contracts", () => {
  const featureDir = "apps/web/features/failures/detail";
  const demoDir = "apps/web/features/demo";

  it("ships replay queue modules and barrel exports", () => {
    for (const file of ["replay-actions.ts", "replay-control.tsx", "client.ts"]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const barrel = read(`${featureDir}/index.ts`);
    for (const name of [
      "ReplayQueueControl",
      "queueReplay",
      "REPLAY_STRATEGY_CHOICES",
      "REPLAY_POLL_INTERVAL_MS",
      "REPLAY_POLL_MAX_ATTEMPTS",
      "latestPatchForReplay",
      "isReplayQueueable",
      "replayQueueUnavailableReason",
      "isReplayInFlight",
      "hasInFlightReplay",
      "replayQueueErrorMessage",
    ]) {
      expect(barrel).toContain(name);
    }
  });

  it("keeps replay-actions pure and the client a same-origin POST transport", () => {
    const actions = read(`${featureDir}/replay-actions.ts`);
    expect(actions).not.toContain('from "react"');
    expect(actions).not.toContain("fetch(");
    expect(actions).toContain("normalizeStatusKey");
    expect(actions).toContain("patch_ready");

    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("queueReplay");
    expect(client).toContain('method: "POST"');
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain("/api/patches/${encodeURIComponent(patchId)}/replay");
    expect(client).toContain("replayQueueErrorMessage");
  });

  it("renders the queue control with Techa AgentActivity2 view and Techa kit primitives", () => {
    const control = read(`${featureDir}/replay-control.tsx`);
    expect(control).toContain('"use client"');
    expect(control).toContain("AgentActivity2");
    for (const token of [
      "<AgentActivity2",
      "pending={pending}",
      "queueable={queueable}",
      "feedback=",
      "REPLAY_STRATEGY_CHOICES",
      "queueReplay",
      "onQueued",
      "replayQueueUnavailableReason",
    ]) {
      expect(control, token).toContain(token);
    }
    const vendor = read("apps/web/components/techa/app-ui/agent-activity/AgentActivity2.tsx");
    for (const token of [
      "<TSelect",
      "<TButton",
      "<TAlert",
      "loading={pending}",
      "Replay strategy",
      "Queue replay",
      "disabled={!queueable || pending}",
    ]) {
      expect(vendor, token).toContain(token);
    }
  });

  it("composes the control in ReplayCard and polls the detail after queueing", () => {
    const card = read(`${featureDir}/replay-card.tsx`);
    expect(card).toContain("action?: React.ReactNode");
    expect(card).toContain("AgentActivity7");
    expect(card).toContain("action={action}");
    const vendor = read("apps/web/components/techa/app-ui/agent-activity/AgentActivity7.tsx");
    expect(vendor).toContain("Replay report");
    expect(vendor).toContain("No replay has been recorded");
    expect(vendor).toContain("action");

    const page = read(`${featureDir}/failure-detail-page.tsx`);
    for (const token of [
      "<ReplayQueueControl",
      "latestPatchForReplay(state.detail.patches)",
      "onQueued={handleReplayQueued}",
      "hasInFlightReplay",
      "REPLAY_POLL_INTERVAL_MS",
      "REPLAY_POLL_MAX_ATTEMPTS",
      "fetchFailureDetail",
      "setTimeout",
      "clearTimeout",
      "action={",
      "setPollGeneration",
    ]) {
      expect(page, token).toContain(token);
    }
    expect(page).toContain("<ReplayCard");
    expect(page).toContain("replays={state.detail.replays}");
  });

  it("keeps the public demo detail read-only with no replay queue control", () => {
    const preview = read(`${demoDir}/demo-detail-preview.tsx`);
    expect(preview).toContain("<ReplayCard replays={detail.replays} />");
    expect(preview).not.toContain("ReplayQueueControl");
    expect(preview).not.toContain("action=");
    expect(preview).not.toContain("queueReplay");
    for (const file of readdirSync(demoDir)) {
      const source = read(`${demoDir}/${file}`);
      expect(source, file).not.toContain("queueReplay");
      expect(source, file).not.toContain("ReplayQueueControl");
      expect(source, file).not.toContain("/api/patches/");
    }
  });

  it("records the new modules, tests, and reusable primitives in the repo maps", () => {
    const agents = read("AGENTS.md");
    for (const token of [
      "replay-actions.ts",
      "replay-control.tsx",
      "test/replay-runtime-contract.test.ts",
      "test/web-failure-detail-replay-control.test.ts",
      "evaluationTrigger",
    ]) {
      expect(agents, token).toContain(token);
    }
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #345");
    expect(ledger).toContain("`select`");
    expect(ledger).toContain("`button`");
    expect(ledger).toContain("`alert`");
    const walk = read("docs/acceptance-walk.md");
    expect(walk).toContain("test/replay-runtime-contract.test.ts");
    expect(walk).toContain("test/web-failure-detail-replay-control.test.ts");
    expect(walk).toContain("Queue replay");
  });
});
