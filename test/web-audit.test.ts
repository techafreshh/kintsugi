import { describe, expect, it } from "vitest";
import {
  AUDIT_API_PATH,
  AUDIT_VERIFY_API_PATH,
  fetchAuditEvents,
  verifyAuditChain,
} from "../apps/web/features/audit/client.js";
import {
  apiMessageFrom,
  parseAuditEventsPayload,
  parseAuditVerifyPayload,
} from "../apps/web/features/audit/parse.js";
import type {
  AuditEventItem,
  AuditVerifyResult,
} from "../apps/web/features/audit/types.js";
import { isActiveNavPath } from "../apps/web/features/shell/nav.js";

/**
 * Behavior tests for issue #108 audit parsing, ordering, verify payloads,
 * same-origin transport, and nav active-path rules.
 */

const EVENT_EARLIER = "11111111-1111-4111-8111-111111111111";
const EVENT_LATER = "22222222-2222-4222-8222-222222222222";

function event(
  overrides: Partial<AuditEventItem> = {},
): AuditEventItem {
  return {
    id: EVENT_EARLIER,
    actor: "owner-1",
    action: "status_transition",
    target: "patch-1",
    createdAt: "2026-03-05T10:00:00.000Z",
    hash: "c".repeat(64),
    prevHash: "0".repeat(64),
    beforeHash: "a".repeat(64),
    afterHash: "b".repeat(64),
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function serverEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: EVENT_EARLIER,
    tenant_id: "tenant-1",
    actor: "owner-1",
    action: "status_transition",
    target: "patch-1",
    payload: { patch_id: "patch-1" },
    before_hash: "a".repeat(64),
    after_hash: "b".repeat(64),
    prev_hash: "0".repeat(64),
    hash: "c".repeat(64),
    created_at: "2026-03-05T10:00:00.000Z",
    timestamp: "2026-03-05T10:00:00.000Z",
    ...overrides,
  };
}

describe("audit event payload parsing", () => {
  it("normalizes server fields and supports snake/camel aliases", () => {
    expect(parseAuditEventsPayload({ events: [serverEvent()] })).toEqual([
      event(),
    ]);
    expect(
      parseAuditEventsPayload({
        events: [
          {
            eventId: "evt-camel",
            user: "member-2",
            type: "publish",
            targetId: "patch-9",
            createdAt: "2026-03-05T11:00:00.000Z",
            hash: "h1",
            prevHash: "h0",
            beforeHash: "b1",
            afterHash: "b2",
          },
        ],
      }),
    ).toEqual([
      event({
        id: "evt-camel",
        actor: "member-2",
        action: "publish",
        target: "patch-9",
        createdAt: "2026-03-05T11:00:00.000Z",
        hash: "h1",
        prevHash: "h0",
        beforeHash: "b1",
        afterHash: "b2",
      }),
    ]);
  });

  it("accepts audit_events and bare arrays, dropping malformed entries", () => {
    const entries = [
      serverEvent({ id: EVENT_LATER, created_at: "2026-03-05T12:00:00Z" }),
      null,
      "garbage",
      { action: "missing-id" },
      { id: "   ", action: "blank-id" },
      { id: "partial" },
    ];
    const fromAlias = parseAuditEventsPayload({ audit_events: entries });
    expect(fromAlias?.map((item) => item.id)).toEqual([
      EVENT_LATER,
      "partial",
    ]);
    expect(fromAlias?.[1]).toMatchObject({
      actor: null,
      action: "unknown",
      target: null,
      createdAt: null,
      hash: null,
      prevHash: null,
      beforeHash: null,
      afterHash: null,
    });
    const fromBare = parseAuditEventsPayload(entries);
    expect(fromBare?.map((item) => item.id)).toEqual([
      EVENT_LATER,
      "partial",
    ]);
    expect(parseAuditEventsPayload({ events: [] })).toEqual([]);
  });

  it("returns null for unusable list payloads", () => {
    expect(parseAuditEventsPayload(null)).toBeNull();
    expect(parseAuditEventsPayload("nope")).toBeNull();
    expect(parseAuditEventsPayload({})).toBeNull();
    expect(parseAuditEventsPayload({ events: "bad" })).toBeNull();
  });

  it("sorts newest first using created_at, keeping invalid timestamps last", () => {
    const parsed = parseAuditEventsPayload({
      events: [
        serverEvent({ id: "invalid-1", created_at: "not-a-date" }),
        serverEvent({ id: "old", created_at: "2026-03-05T09:00:00.000Z" }),
        serverEvent({ id: "missing", created_at: undefined, timestamp: null }),
        serverEvent({ id: "new", created_at: "2026-03-05T12:00:00.000Z" }),
        serverEvent({ id: "invalid-2", created_at: "still-bad" }),
        serverEvent({ id: "tie-a", created_at: "2026-03-05T10:00:00.000Z" }),
        serverEvent({ id: "tie-b", created_at: "2026-03-05T10:00:00.000Z" }),
      ],
    });
    expect(parsed?.map((item) => item.id)).toEqual([
      "new",
      "tie-a",
      "tie-b",
      "old",
      "invalid-1",
      "missing",
      "invalid-2",
    ]);
  });
});

describe("audit verify payload parsing", () => {
  it("returns valid, broken with id, and unknown-id fallback results", () => {
    expect(parseAuditVerifyPayload({ valid: true })).toEqual({
      valid: true,
      firstBrokenId: null,
    });
    expect(
      parseAuditVerifyPayload({ valid: false, first_broken_id: "abc" }),
    ).toEqual({ valid: false, firstBrokenId: "abc" });
    expect(
      parseAuditVerifyPayload({ valid: false, firstBrokenId: "camel-id" }),
    ).toEqual({ valid: false, firstBrokenId: "camel-id" });
    expect(parseAuditVerifyPayload({ valid: false })).toEqual({
      valid: false,
      firstBrokenId: "unknown",
    });
    const result: AuditVerifyResult | null = parseAuditVerifyPayload({
      valid: false,
      first_broken_id: "",
    });
    expect(result).toEqual({ valid: false, firstBrokenId: "unknown" });
  });

  it("rejects malformed verify payloads", () => {
    expect(parseAuditVerifyPayload(null)).toBeNull();
    expect(parseAuditVerifyPayload([])).toBeNull();
    expect(parseAuditVerifyPayload({})).toBeNull();
    expect(parseAuditVerifyPayload({ valid: "maybe" })).toBeNull();
    expect(parseAuditVerifyPayload({ valid: 2 })).toBeNull();
  });

  it("extracts plain-language API messages", () => {
    expect(apiMessageFrom({ message: "  conflict  " })).toBe("conflict");
    expect(apiMessageFrom({ error: "unauthorized" })).toBe("unauthorized");
    expect(apiMessageFrom({ error: { message: "nested reason" } })).toBe(
      "nested reason",
    );
    expect(apiMessageFrom({ message: "   " })).toBeNull();
    expect(apiMessageFrom(null)).toBeNull();
  });
});

describe("audit transport", () => {
  it("GETs /api/audit same-origin with no-store and parses events", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return jsonResponse({
        ok: true,
        events: [
          serverEvent({
            id: EVENT_EARLIER,
            created_at: "2026-03-05T10:00:00.000Z",
          }),
          serverEvent({
            id: EVENT_LATER,
            created_at: "2026-03-05T11:00:00.000Z",
          }),
        ],
      });
    }) as typeof fetch;

    const result = await fetchAuditEvents(fetchFn);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.events.map((item) => item.id)).toEqual([
        EVENT_LATER,
        EVENT_EARLIER,
      ]);
    }
    expect(AUDIT_API_PATH).toBe("/api/audit");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/audit");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
  });

  it("maps auth, server, network, and malformed list failures", async () => {
    const unauthorized = await fetchAuditEvents(
      (async () => jsonResponse({ error: "unauthorized" }, 401)) as typeof fetch,
    );
    expect(unauthorized).toMatchObject({ ok: false, error: "unauthorized" });

    const forbidden = await fetchAuditEvents(
      (async () => jsonResponse({ error: "forbidden" }, 403)) as typeof fetch,
    );
    expect(forbidden).toMatchObject({ ok: false, error: "forbidden" });

    const server = await fetchAuditEvents(
      (async () =>
        jsonResponse({ message: "database offline" }, 500)) as typeof fetch,
    );
    expect(server).toMatchObject({
      ok: false,
      error: "server",
      message: "database offline",
    });

    const network = await fetchAuditEvents((async () => {
      throw new Error("down");
    }) as typeof fetch);
    expect(network).toMatchObject({ ok: false, error: "network" });

    const malformed = await fetchAuditEvents(
      (async () => jsonResponse({ nope: true })) as typeof fetch,
    );
    expect(malformed).toMatchObject({ ok: false, error: "malformed" });

    const nonJson = await fetchAuditEvents(
      (async () => new Response("<html>oops</html>", { status: 200 })) as typeof fetch,
    );
    expect(nonJson).toMatchObject({ ok: false, error: "malformed" });
  });

  it("GETs /api/audit/verify and maps valid, broken, and failures", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const valid = await verifyAuditChain((async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({ url: String(input), init });
      return jsonResponse({ valid: true });
    }) as typeof fetch);
    expect(calls[0]?.url).toBe(AUDIT_VERIFY_API_PATH);
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    expect(valid).toEqual({
      ok: true,
      result: { valid: true, firstBrokenId: null },
    });

    const broken = await verifyAuditChain((async () =>
      jsonResponse({
        valid: false,
        first_broken_id: "abc",
      })) as typeof fetch);
    expect(broken).toEqual({
      ok: true,
      result: { valid: false, firstBrokenId: "abc" },
    });

    const server = await verifyAuditChain((async () =>
      jsonResponse({ message: "audit store unavailable" }, 500)) as typeof fetch);
    expect(server).toMatchObject({
      ok: false,
      error: "server",
      message: "audit store unavailable",
    });

    const malformed = await verifyAuditChain((async () =>
      jsonResponse({ valid: "maybe" })) as typeof fetch);
    expect(malformed).toMatchObject({ ok: false, error: "malformed" });

    const network = await verifyAuditChain((async () => {
      throw new Error("offline");
    }) as typeof fetch);
    expect(network).toMatchObject({ ok: false, error: "network" });
  });
});

describe("audit nav active path", () => {
  it("marks Audit active on /audit and /app/audit only", () => {
    for (const path of [
      "/audit",
      "/audit/",
      "/app/audit",
      "/app/audit/",
      "/app/audit/events",
    ]) {
      expect(isActiveNavPath("/audit", path), path).toBe(true);
    }
    for (const path of [
      "/",
      "/app",
      "/failures",
      "/app/failures",
      "/app/instances",
      "/audits",
      "/reports",
    ]) {
      expect(isActiveNavPath("/audit", path), path).toBe(false);
    }
  });
});
