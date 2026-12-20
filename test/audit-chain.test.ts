import { describe, expect, it } from "vitest";
import {
  AUDIT_GENESIS_HASH,
  canonicalAuditJson,
  computeAuditEventHash,
  deriveAuditStateHashes,
  deriveAuditTarget,
  verifyAuditChain,
  type AuditChainEvent,
} from "../apps/server/src/security/audit-chain.js";

/**
 * Pure audit chain contract (issue #102): canonical sorted-key JSON, stable
 * event hashing, target/state derivation, and two-pass tamper detection.
 */

const TENANT = "11111111-1111-4111-8111-111111111111";

function event(
  index: number,
  prevHash: string,
  overrides: Partial<AuditChainEvent> = {},
): AuditChainEvent {
  const base = {
    id: `00000000-0000-4000-8000-00000000000${index}`,
    tenant_id: TENANT,
    actor: "owner",
    action: "status_transition",
    target: "patch-1",
    payload: {
      patch_id: "patch-1",
      from: "diagnosed",
      to: "patched",
      action: "patch",
      nested: { z: 1, a: [3, { y: true, b: "x" }] },
    },
    before_hash: null as string | null,
    after_hash: null as string | null,
    prev_hash: prevHash,
    created_at: new Date(Date.UTC(2026, 2, 5, 10, 0, index)).toISOString(),
    ...overrides,
  };
  const derived = deriveAuditStateHashes(base.payload, base.action);
  const before_hash = base.before_hash ?? derived.beforeHash;
  const after_hash = base.after_hash ?? derived.afterHash;
  const hashInput = { ...base, before_hash, after_hash };
  return {
    ...hashInput,
    hash: computeAuditEventHash(hashInput),
  };
}

function makeChain(count: number): AuditChainEvent[] {
  const chain: AuditChainEvent[] = [];
  let prev = AUDIT_GENESIS_HASH;
  for (let index = 1; index <= count; index += 1) {
    const next = event(index, prev);
    chain.push(next);
    prev = next.hash as string;
  }
  return chain;
}

describe("canonical audit JSON", () => {
  it("sorts object keys recursively, preserves array order, and omits undefined", () => {
    const left = {
      b: 1,
      a: { d: true, c: [{ z: 2, y: undefined, x: "x" }, 1] },
    };
    const right = {
      a: { c: [{ x: "x", z: 2 }, 1], d: true },
      b: 1,
    };
    expect(canonicalAuditJson(left)).toBe(canonicalAuditJson(right));
    expect(canonicalAuditJson(left)).toBe(
      '{"a":{"c":[{"x":"x","z":2},1],"d":true},"b":1}',
    );
  });

  it("hashes canonical payloads identically regardless of key insertion order", () => {
    const first = event(1, AUDIT_GENESIS_HASH, {
      payload: { a: 1, b: { y: 2, x: 1 } },
    });
    const reordered = event(1, AUDIT_GENESIS_HASH, {
      payload: { b: { x: 1, y: 2 }, a: 1 },
    });
    expect(first.hash).toBe(reordered.hash);
  });
});

describe("target and state hash derivation", () => {
  it("picks the first non-empty scalar target in the documented key order", () => {
    expect(
      deriveAuditTarget({
        target: "  ",
        patch_id: "patch-9",
        failure_id: "failure-1",
      }),
    ).toBe("patch-9");
    expect(
      deriveAuditTarget({
        patch_id: { nested: true },
        failure_id: "failure-1",
        instance_id: "instance-2",
      }),
    ).toBe("failure-1");
    expect(deriveAuditTarget({ workflow_id: 42 })).toBe("42");
    expect(deriveAuditTarget({})).toBeNull();
  });

  it("hashes before/after state aliases and returns null when no state exists", () => {
    const derived = deriveAuditStateHashes(
      { patch_id: "p1", action: "publish", from: "patched", to: "published" },
      "status_transition",
    );
    expect(derived.beforeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(derived.afterHash).toMatch(/^[0-9a-f]{64}$/);
    expect(derived.beforeHash).not.toBe(derived.afterHash);
    const withoutState = deriveAuditStateHashes({ patch_id: "p1" }, "x");
    expect(withoutState).toEqual({ beforeHash: null, afterHash: null });
  });
});

describe("audit event hashing", () => {
  it("changes when any hashed field or prev_hash changes", () => {
    const base = event(1, AUDIT_GENESIS_HASH);
    const baseHash = computeAuditEventHash(base);
    const mutations: Array<Partial<AuditChainEvent>> = [
      { action: "other" },
      { actor: "other" },
      { target: "other" },
      { payload: { patch_id: "other" } },
      { before_hash: "a".repeat(64) },
      { after_hash: "b".repeat(64) },
      { prev_hash: "c".repeat(64) },
      { created_at: "2026-03-05T10:00:09.000Z" },
      { id: "00000000-0000-4000-8000-000000000099" },
      { tenant_id: "22222222-2222-4222-8222-222222222222" },
    ];
    for (const mutation of mutations) {
      expect(computeAuditEventHash({ ...base, ...mutation })).not.toBe(baseHash);
    }
  });
});

describe("chain verification", () => {
  it("accepts an empty chain and a valid multi-row chain", () => {
    expect(verifyAuditChain([])).toEqual({ valid: true });
    const chain = makeChain(3);
    expect(verifyAuditChain(chain)).toEqual({ valid: true });
    expect(verifyAuditChain([...chain].reverse())).toEqual({ valid: true });
    expect(chain[0]?.prev_hash).toBe(AUDIT_GENESIS_HASH);
    expect(chain[1]?.prev_hash).toBe(chain[0]?.hash);
    expect(chain[2]?.prev_hash).toBe(chain[1]?.hash);
  });

  it("reports the tampered row id for first, middle, and last row edits", () => {
    for (const index of [0, 1, 2]) {
      const chain = makeChain(3);
      const original = chain[index] as AuditChainEvent;
      chain[index] = { ...original, action: "tampered" };
      expect(verifyAuditChain(chain)).toEqual({
        valid: false,
        first_broken_id: original.id,
      });
    }
  });

  it("detects edits to every hashed field on a middle row", () => {
    const mutations: Array<Partial<AuditChainEvent>> = [
      { actor: "tampered" },
      { payload: { tampered: true } },
      { target: "tampered" },
      { before_hash: "a".repeat(64) },
      { after_hash: "b".repeat(64) },
      { prev_hash: "c".repeat(64) },
      { created_at: "2030-01-01T00:00:00.000Z" },
      { hash: "d".repeat(64) },
    ];
    for (const mutation of mutations) {
      const chain = makeChain(3);
      const middle = chain[1] as AuditChainEvent;
      chain[1] = { ...middle, ...mutation };
      expect(verifyAuditChain(chain)).toEqual({
        valid: false,
        first_broken_id: middle.id,
      });
    }
  });

  it("reports the first row with a broken prev_hash link after deletion", () => {
    const chain = makeChain(3);
    const remaining = [chain[0] as AuditChainEvent, chain[2] as AuditChainEvent];
    expect(verifyAuditChain(remaining)).toEqual({
      valid: false,
      first_broken_id: (chain[2] as AuditChainEvent).id,
    });
  });

  it("rejects rows with a null hash from direct unhashed inserts", () => {
    const chain = makeChain(2);
    chain[1] = { ...(chain[1] as AuditChainEvent), hash: null };
    expect(verifyAuditChain(chain)).toEqual({
      valid: false,
      first_broken_id: (chain[1] as AuditChainEvent).id,
    });
  });
});
