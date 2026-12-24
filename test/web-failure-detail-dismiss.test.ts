import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  dismissFailure,
  type DismissFailureResult,
} from "../apps/web/features/failures/detail/client.js";
import {
  DISMISS_ALREADY_REASON,
  DISMISS_BLOCKED_REASON,
  DISMISS_MALFORMED_MESSAGE,
  DISMISS_NETWORK_MESSAGE,
  DISMISS_PREVIEW_REASON,
  DISMISS_UNAVAILABLE_REASON,
  dismissDisabledReason,
  dismissErrorMessage,
  isDismissibleStatus,
} from "../apps/web/features/failures/detail/dismiss-actions.js";

/**
 * Behavior and static contracts for dismissing a failure from the failure
 * detail screen (issue #501): pure rules, error copy, same-origin POST
 * transport, control/header/page composition, and read-only demo isolation.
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

function dismissedDetail(
  id: string,
  status = "dismissed",
): Record<string, unknown> {
  return {
    ok: true,
    id,
    status,
    workflow_id: "wf-1",
    timeline: [],
    patches: [],
    replays: [],
  };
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

describe("failure dismiss rules", () => {
  it("enables dismiss for dismissible statuses including patch-less diagnosed", () => {
    for (const status of [
      "diagnosed",
      "new",
      "received",
      "diagnosing",
      "patching",
      "patched",
      "verifying",
      "awaiting_approval",
      "promoted",
      "failed",
      "replay_failed",
      "flagged",
      "rejected",
      "reverted",
      "diagnosed",
    ]) {
      expect(isDismissibleStatus(status), status).toBe(true);
      expect(dismissDisabledReason(status, false), status).toBeNull();
    }
  });

  it("normalizes status aliases and casing for dismiss availability", () => {
    expect(isDismissibleStatus("Awaiting-Approval")).toBe(true);
    expect(isDismissibleStatus("REPLAY FAILED")).toBe(true);
    expect(isDismissibleStatus("replayFailed")).toBe(true);
    expect(isDismissibleStatus("replayfailed")).toBe(true);
    expect(isDismissibleStatus("REPLAYFAILED")).toBe(true);
    expect(dismissDisabledReason("Awaiting Approval", false)).toBeNull();
    expect(dismissDisabledReason("replayfailed", false)).toBeNull();
    expect(dismissDisabledReason("rolled-back", false)).toBe(
      DISMISS_BLOCKED_REASON,
    );
  });

  it("rejects non-canonical PRD pill tokens instead of enabling dismiss", () => {
    for (const status of [
      "patch_ready",
      "replaying",
      "replay_passed",
      "publishing",
      "PATCH_READY",
      " Replaying ",
      "replay-passed",
      "publishing",
    ]) {
      expect(isDismissibleStatus(status), JSON.stringify(status)).toBe(false);
      expect(
        dismissDisabledReason(status, false),
        JSON.stringify(status),
      ).toBe(DISMISS_UNAVAILABLE_REASON);
      expect(
        dismissDisabledReason(status, true),
        JSON.stringify(status),
      ).toBe(DISMISS_PREVIEW_REASON);
    }
  });

  it("blocks published, verified, rolled_back, dismissed, and unknown statuses", () => {
    for (const status of ["published", "verified", "rolled_back"]) {
      expect(isDismissibleStatus(status), status).toBe(false);
      expect(dismissDisabledReason(status, false), status).toBe(
        DISMISS_BLOCKED_REASON,
      );
    }
    expect(isDismissibleStatus("dismissed")).toBe(false);
    expect(dismissDisabledReason("dismissed", false)).toBe(
      DISMISS_ALREADY_REASON,
    );
    for (const status of ["", "   ", "mystery", "patch_ready", "replaying"]) {
      expect(isDismissibleStatus(status), JSON.stringify(status)).toBe(false);
      expect(dismissDisabledReason(status, false), JSON.stringify(status)).toBe(
        DISMISS_UNAVAILABLE_REASON,
      );
    }
  });

  it("always disables dismissal in read-only demo preview", () => {
    for (const status of ["diagnosed", "dismissed", "published", "", "new"]) {
      expect(isDismissibleStatus(status), status).toBe(
        status === "diagnosed" || status === "new",
      );
      expect(dismissDisabledReason(status, true), status).toBe(
        DISMISS_PREVIEW_REASON,
      );
    }
  });

  it("maps dismiss API status and error codes to readable copy", () => {
    expect(dismissErrorMessage(400, "invalid_request")).toContain("invalid");
    expect(dismissErrorMessage(401)).toContain("Sign in");
    expect(dismissErrorMessage(403)).toContain("permission");
    expect(dismissErrorMessage(403, "demo_read_only")).toBe(
      DISMISS_PREVIEW_REASON,
    );
    expect(dismissErrorMessage(404)).toContain("no longer exists");
    expect(dismissErrorMessage(409, "invalid_transition")).toContain(
      "current state",
    );
    expect(dismissErrorMessage(409, "stage_not_owner")).toContain(
      "current state",
    );
    expect(dismissErrorMessage(500)).toContain("could not dismiss");
  });
});

describe("dismissFailure transport", () => {
  it("POSTs the session-scoped dismiss route and parses the returned detail", async () => {
    const { fetchFn, requests } = mockFetch(
      jsonResponse(dismissedDetail("failure-1")),
    );
    const result = await dismissFailure("failure/with space", fetchFn);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.detail.id).toBe("failure-1");
      expect(result.detail.status).toBe("dismissed");
    }
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(
      "/api/failures/failure%2Fwith%20space/dismiss",
    );
    expect(requests[0]?.init?.method).toBe("POST");
    expect(requests[0]?.init?.credentials).toBe("same-origin");
    expect(requests[0]?.init?.headers).toMatchObject({
      accept: "application/json",
    });
  });

  it("maps non-200 statuses and server error codes", async () => {
    const cases: Array<{
      status: number;
      body: unknown;
      error: Extract<DismissFailureResult, { ok: false }>["error"];
      message: string;
    }> = [
      {
        status: 400,
        body: { error: "invalid_request" },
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
        status: 403,
        body: { error: "demo_read_only" },
        error: "forbidden",
        message: "preview",
      },
      {
        status: 404,
        body: { error: "not_found" },
        error: "not_found",
        message: "no longer exists",
      },
      {
        status: 409,
        body: { error: "invalid_transition" },
        error: "conflict",
        message: "current state",
      },
      {
        status: 409,
        body: { error: "stage_not_owner" },
        error: "conflict",
        message: "current state",
      },
      {
        status: 500,
        body: { error: "internal" },
        error: "server",
        message: "could not dismiss",
      },
    ];
    for (const entry of cases) {
      const { fetchFn } = mockFetch(jsonResponse(entry.body, entry.status));
      const result = await dismissFailure("failure-1", fetchFn);
      expect(result.ok, JSON.stringify(entry)).toBe(false);
      if (result.ok) continue;
      expect(result.error, JSON.stringify(entry)).toBe(entry.error);
      expect(result.message, JSON.stringify(entry)).toContain(entry.message);
    }
  });

  it("maps network failures and malformed 200 payloads", async () => {
    const network = mockFetch(new Error("offline"));
    await expect(
      dismissFailure("failure-1", network.fetchFn),
    ).resolves.toEqual({
      ok: false,
      error: "network",
      message: DISMISS_NETWORK_MESSAGE,
    });

    const missingId = mockFetch(jsonResponse({ ok: true, status: "dismissed" }));
    await expect(
      dismissFailure("failure-1", missingId.fetchFn),
    ).resolves.toEqual({
      ok: false,
      error: "malformed",
      message: DISMISS_MALFORMED_MESSAGE,
    });

    const badJson = mockFetch(new Response("not json", { status: 200 }));
    await expect(
      dismissFailure("failure-1", badJson.fetchFn),
    ).resolves.toEqual({
      ok: false,
      error: "malformed",
      message: DISMISS_MALFORMED_MESSAGE,
    });
  });
});

describe("failure detail dismiss control contracts", () => {
  const featureDir = "apps/web/features/failures/detail";
  const demoDir = "apps/web/features/demo";

  it("ships dismiss modules and barrel exports", () => {
    for (const file of ["dismiss-actions.ts", "dismiss-control.tsx", "client.ts"]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const barrel = read(`${featureDir}/index.ts`);
    for (const name of [
      "FailureDismissControl",
      "dismissFailure",
      "DismissFailureResult",
      "DismissFailureError",
      "dismissDisabledReason",
      "isDismissibleStatus",
      "dismissErrorMessage",
      "DISMISS_PREVIEW_REASON",
      "DISMISS_BLOCKED_REASON",
      "DISMISS_ALREADY_REASON",
      "DISMISS_UNAVAILABLE_REASON",
      "DISMISS_NETWORK_MESSAGE",
      "DISMISS_MALFORMED_MESSAGE",
    ]) {
      expect(barrel).toContain(name);
    }
  });

  it("keeps dismiss-actions pure and the client on the same-origin dismiss route", () => {
    const actions = read(`${featureDir}/dismiss-actions.ts`);
    expect(actions).not.toContain('from "react"');
    expect(actions).not.toContain("fetch(");
    expect(actions).toContain('from "@kintsugi/shared"');
    expect(actions).toContain("isDismissibleFailureStatus");
    expect(actions).toContain("isFailureDismissBlocked");
    expect(actions).toContain("normalizeFailureLifecycleStatus");
    expect(actions).not.toContain("normalizeStatusKey");
    expect(actions).not.toContain("DISMISS_BLOCKED_STATUSES");
    expect(actions).not.toContain("DISMISSIBLE_STATUSES");
    expect(actions).toContain("dismissed");

    const client = read(`${featureDir}/client.ts`);
    expect(client).toContain("dismissFailure");
    expect(client).toContain('method: "POST"');
    expect(client).toContain('credentials: "same-origin"');
    expect(client).toContain(
      "/api/failures/${encodeURIComponent(failureId)}/dismiss",
    );
    expect(client).toContain("dismissErrorMessage");
    expect(client).toContain("parseFailureDetail");
  });

  it("renders the dismiss control with approved coss button and alert primitives", () => {
    const control = read(`${featureDir}/dismiss-control.tsx`);
    expect(control).toContain('"use client"');
    expect(control).toContain('from "@/components/ui/button"');
    expect(control).toContain('from "@/components/ui/alert"');
    for (const token of [
      "<Button",
      "loading={pending}",
      "disabled={disabledReason !== null || pending}",
      "<Alert",
      "variant={feedback.variant}",
      "Dismiss",
      "Dismissing…",
      "Failure dismissed",
      "Dismiss failed",
      "dismissFailure",
      "dismissDisabledReason",
      "onDismissed",
      "preview",
    ]) {
      expect(control, token).toContain(token);
    }
  });

  it("composes the dismiss control in the header and wires page state updates", () => {
    const header = read(`${featureDir}/detail-header.tsx`);
    for (const token of [
      "FailureDismissControl",
      "preview",
      "onDismissed",
      "flex min-w-0 flex-wrap items-center gap-2",
      "failureId={detail.id}",
      "status={detail.status}",
      "Review in approvals",
      "FailureDetailHeader",
    ]) {
      expect(header, token).toContain(token);
    }

    const page = read(`${featureDir}/failure-detail-page.tsx`);
    for (const token of [
      "handleDismissed",
      "setState({ status: \"ready\", detail })",
      "preview={preview}",
      "onDismissed={handleDismissed}",
      "useCallback",
      "<FailureDetailHeader",
      "requestRef.current += 1",
      "hasInFlightReplay(detail.replays)",
      "setPollGeneration((value) => value + 1)",
    ]) {
      expect(page, token).toContain(token);
    }
  });

  it("keeps the public demo feature free of dismiss mutation controls", () => {
    const preview = read(`${demoDir}/demo-detail-preview.tsx`);
    expect(preview).not.toContain("FailureDismissControl");
    expect(preview).not.toContain("dismissFailure");
    expect(preview).not.toContain("FailureDetailHeader");
    for (const file of readdirSync(demoDir)) {
      const source = read(`${demoDir}/${file}`);
      expect(source, file).not.toContain("dismissFailure");
      expect(source, file).not.toContain("FailureDismissControl");
      expect(source, file).not.toContain("/dismiss");
    }
  });

  it("records the new modules, test, and action in the repo maps", () => {
    const agents = read("AGENTS.md");
    for (const token of [
      "dismiss-actions.ts",
      "dismiss-control.tsx",
      "test/web-failure-detail-dismiss.test.ts",
      "/api/failures/:id/dismiss",
    ]) {
      expect(agents, token).toContain(token);
    }
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #501");
    expect(ledger).toContain("`button`");
    expect(ledger).toContain("`alert`");
    const walk = read("docs/acceptance-walk.md");
    expect(walk).toContain("test/web-failure-detail-dismiss.test.ts");
    expect(walk).toContain("Dismiss");
    expect(walk).toContain("/api/failures/:id/dismiss");
    const readme = read("README.md");
    expect(readme).toContain("issue #501");
    expect(readme).toContain("Dismiss");
    const route = read("apps/server/src/api/failures.ts");
    expect(route).toContain('app.post("/api/failures/:id/dismiss"');
  });
});
