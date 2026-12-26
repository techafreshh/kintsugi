import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFailureDetail } from "../apps/web/features/failures/detail/parse.js";
import { parseRecurrence } from "../apps/web/features/failures/detail/parse-recurrence.js";
import { fetchFailures } from "../apps/web/features/failures/list/client.js";

/**
 * Issue #413 web contract: tolerant recurrence/rollback detail parsing,
 * list-item recurrence flags, and the detail card/list badge composition.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const FAILURE_ID = "44444444-4444-4444-8444-444444444441";
const PRIOR_ID = "44444444-4444-4444-8444-444444444440";
const ORIGINAL_ID = "44444444-4444-4444-8444-444444444439";
const PATCH_ID = "77777777-7777-4777-8777-777777777771";
const FINGERPRINT = "a".repeat(64);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("parseRecurrence and failure detail recurrence", () => {
  it("normalizes top-level recurrence aliases and the rollback proposal", () => {
    const detail = parseFailureDetail({
      id: FAILURE_ID,
      status: "new",
      fingerprint: FINGERPRINT,
      prior_failure_id: PRIOR_ID,
      linked_failure_id: PRIOR_ID,
      recurrence_of: PRIOR_ID,
      previous_failure_id: PRIOR_ID,
      original_failure_id: ORIGINAL_ID,
      first_failure_id: ORIGINAL_ID,
      root_failure_id: ORIGINAL_ID,
      linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
      rollback_proposed: true,
      rollback_proposed_at: "2026-05-01T12:00:00.000Z",
      rollback_patch_id: PATCH_ID,
      rollback_target_patch_id: PATCH_ID,
      rollback_proposal: {
        status: "proposed",
        action: "rollback",
        reason: "recurrence",
        failure_id: FAILURE_ID,
        prior_failure_id: PRIOR_ID,
        original_failure_id: ORIGINAL_ID,
        linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
        target_failure_id: ORIGINAL_ID,
        prior_failure_status: "patched",
        patch_id: PATCH_ID,
        target_patch_id: PATCH_ID,
        prior_patch_id: PATCH_ID,
        prior_patch_status: "published",
        fingerprint: FINGERPRINT,
        rollback_endpoint: `/api/patches/${PATCH_ID}/rollback`,
        proposed_at: "2026-05-01T12:00:00.000Z",
        created_at: "2026-05-01T12:00:00.000Z",
        requires_approval: true,
        message: "Recurring failure matches a prior repair.",
      },
    });
    expect(detail).not.toBeNull();
    expect(detail?.recurrence).toEqual({
      priorFailureId: PRIOR_ID,
      originalFailureId: ORIGINAL_ID,
      linkedFailureIds: [PRIOR_ID, ORIGINAL_ID],
      fingerprint: FINGERPRINT,
      rollbackProposed: true,
      rollbackProposedAt: "2026-05-01T12:00:00.000Z",
      rollbackPatchId: PATCH_ID,
      rollbackProposal: {
        status: "proposed",
        action: "rollback",
        reason: "recurrence",
        failureId: FAILURE_ID,
        priorFailureId: PRIOR_ID,
        originalFailureId: ORIGINAL_ID,
        linkedFailureIds: [PRIOR_ID, ORIGINAL_ID],
        targetFailureId: ORIGINAL_ID,
        priorFailureStatus: "patched",
        patchId: PATCH_ID,
        targetPatchId: PATCH_ID,
        priorPatchId: PATCH_ID,
        priorPatchStatus: "published",
        fingerprint: FINGERPRINT,
        rollbackEndpoint: `/api/patches/${PATCH_ID}/rollback`,
        proposedAt: "2026-05-01T12:00:00.000Z",
        requiresApproval: true,
        message: "Recurring failure matches a prior repair.",
      },
    });
  });

  it("prefers live prior_failure summary over the stale proposal snapshot", () => {
    const parsed = parseRecurrence({
      id: FAILURE_ID,
      prior_failure_id: PRIOR_ID,
      rollback_proposed: true,
      rollback_proposal: {
        status: "proposed",
        action: "rollback",
        prior_failure_id: PRIOR_ID,
        prior_failure_status: "patched",
        patch_id: PATCH_ID,
        prior_patch_status: "published",
        fingerprint: FINGERPRINT,
        proposed_at: "2026-05-01T12:00:00.000Z",
      },
      prior_failure: {
        id: PRIOR_ID,
        status: "verified",
        patch_id: PATCH_ID,
        patch_status: "rolled_back",
        fingerprint: FINGERPRINT,
      },
    });
    expect(parsed?.priorFailure).toEqual({
      id: PRIOR_ID,
      status: "verified",
      patchId: PATCH_ID,
      patchStatus: "rolled_back",
      fingerprint: FINGERPRINT,
    });
    expect(parsed?.rollbackProposal?.priorFailureStatus).toBe("patched");
    expect(parsed?.rollbackProposal?.priorPatchStatus).toBe("published");
  });

  it("accepts camelCase nested recurrence objects and synthesizes a proposal flag", () => {
    const parsed = parseRecurrence({
      id: FAILURE_ID,
      recurrence: {
        priorFailureId: PRIOR_ID,
        originalFailureId: ORIGINAL_ID,
        linkedFailureIds: [PRIOR_ID],
        fingerprint: FINGERPRINT,
        rollbackProposed: true,
        rollbackProposedAt: "2026-05-01T12:00:00.000Z",
        rollbackPatchId: PATCH_ID,
      },
    });
    expect(parsed).toMatchObject({
      priorFailureId: PRIOR_ID,
      originalFailureId: ORIGINAL_ID,
      linkedFailureIds: [PRIOR_ID],
      fingerprint: FINGERPRINT,
      rollbackProposed: true,
      rollbackProposedAt: "2026-05-01T12:00:00.000Z",
      rollbackPatchId: PATCH_ID,
      rollbackProposal: {
        status: "proposed",
        action: "rollback",
        patchId: PATCH_ID,
        requiresApproval: true,
      },
    });
  });

  it("preserves a proposed rollback with no eligible target patch", () => {
    const parsed = parseRecurrence({
      id: FAILURE_ID,
      prior_failure_id: PRIOR_ID,
      original_failure_id: ORIGINAL_ID,
      linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
      rollback_proposed: true,
      rollback_proposed_at: "2026-05-01T12:00:00.000Z",
      rollback_patch_id: null,
      rollback_target_patch_id: null,
      rollback_proposal: {
        status: "proposed",
        action: "rollback",
        reason: "recurrence",
        failure_id: FAILURE_ID,
        prior_failure_id: PRIOR_ID,
        original_failure_id: ORIGINAL_ID,
        linked_failure_ids: [PRIOR_ID, ORIGINAL_ID],
        target_failure_id: PRIOR_ID,
        prior_failure_status: "dismissed",
        patch_id: null,
        target_patch_id: null,
        prior_patch_id: null,
        prior_patch_status: null,
        fingerprint: FINGERPRINT,
        rollback_endpoint: null,
        proposed_at: "2026-05-01T12:00:00.000Z",
        created_at: "2026-05-01T12:00:00.000Z",
        requires_approval: true,
        message: `Recurring failure matches prior failure ${PRIOR_ID}; no prior patch is available for rollback.`,
      },
    });
    expect(parsed).toEqual({
      priorFailureId: PRIOR_ID,
      originalFailureId: ORIGINAL_ID,
      linkedFailureIds: [PRIOR_ID, ORIGINAL_ID],
      fingerprint: FINGERPRINT,
      rollbackProposed: true,
      rollbackProposedAt: "2026-05-01T12:00:00.000Z",
      rollbackPatchId: null,
      rollbackProposal: {
        status: "proposed",
        action: "rollback",
        reason: "recurrence",
        failureId: FAILURE_ID,
        priorFailureId: PRIOR_ID,
        originalFailureId: ORIGINAL_ID,
        linkedFailureIds: [PRIOR_ID, ORIGINAL_ID],
        targetFailureId: PRIOR_ID,
        priorFailureStatus: "dismissed",
        patchId: null,
        targetPatchId: null,
        priorPatchId: null,
        priorPatchStatus: null,
        fingerprint: FINGERPRINT,
        rollbackEndpoint: null,
        proposedAt: "2026-05-01T12:00:00.000Z",
        requiresApproval: true,
        message: `Recurring failure matches prior failure ${PRIOR_ID}; no prior patch is available for rollback.`,
      },
    });
  });

  it("returns null when no recurrence fields are present and tolerates garbage", () => {
    expect(parseRecurrence(null)).toBeNull();
    expect(parseRecurrence("nope")).toBeNull();
    expect(parseRecurrence({ fingerprint: FINGERPRINT })).toBeNull();
    const detail = parseFailureDetail({
      id: FAILURE_ID,
      status: "new",
      fingerprint: FINGERPRINT,
      rollback_proposal: "bad",
    });
    expect(detail?.recurrence).toBeNull();
  });
});

describe("failures list recurrence flags", () => {
  it("parses recurrence link and rollback proposal flags without changing plain rows", async () => {
    const fakeFetch = (async (): Promise<Response> =>
      jsonResponse({
        failures: [
          {
            id: FAILURE_ID,
            status: "new",
            prior_failure_id: PRIOR_ID,
            rollback_proposed: true,
            rollback_patch_id: PATCH_ID,
          },
          {
            id: "44444444-4444-4444-8444-444444444442",
            status: "verified",
          },
        ],
      })) as typeof fetch;
    const result = await fetchFailures(fakeFetch);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.failures[0]).toMatchObject({
      id: FAILURE_ID,
      priorFailureId: PRIOR_ID,
      rollbackProposed: true,
    });
    expect(result.failures[1]).toEqual({
      id: "44444444-4444-4444-8444-444444444442",
      status: "verified",
      instanceId: null,
      instanceLabel: null,
      workflowId: null,
      executionId: null,
      errorMessage: null,
      createdAt: null,
      updatedAt: null,
    });
  });
});

describe("failure detail recurrence UI wiring", () => {
  const detailDir = "apps/web/features/failures/detail";

  it("ships and composes the recurrence card on the failure detail page", () => {
    for (const file of ["parse-recurrence.ts", "recurrence-card.tsx"]) {
      expect(existsSync(`${detailDir}/${file}`), file).toBe(true);
    }
    const card = read(`${detailDir}/recurrence-card.tsx`);
    expect(card).toContain('from "@/components/techa/reui/kit"');
    expect(card).toContain("Panel");
    expect(card).toContain("Badge");
    expect(card).toContain("ButtonLink");
    expect(card).toContain("priorFailure");
    expect(card).toContain("priorPatchStatus");
    expect(card).toContain("priorFailureStatus");
    expect(card).toContain("approvalsPath");
    expect(card).toContain("formatTimestamp");
    expect(card).toContain("targetPatchId !== null");
    expect(card).not.toContain("fetch(");
    expect(card).toContain("No prior patch is available to roll back");
    expect(card).toContain("proposal.rollbackEndpoint !== null");
    for (const text of ["Recurrence", "Rollback proposal", "Rollback proposed", "Prior failure", "Fingerprint", "Target patch"]) {
      expect(card, text).toContain(text);
    }

    const page = read(`${detailDir}/failure-detail-page.tsx`);
    expect(page).toContain("RecurrenceCard");
    expect(page).toContain("<RecurrenceCard detail={state.detail} />");

    const index = read(`${detailDir}/index.ts`);
    expect(index).toContain("parseRecurrence");
    expect(index).toContain("RecurrenceCard");
    expect(index).toContain("FailureDetailRecurrence");
    expect(index).toContain("FailureDetailRollbackProposal");
    expect(index).toContain("FailureDetailPriorFailure");
  });

  it("renders compact recurrence and rollback badges in the failures table", () => {
    const table = read("apps/web/features/failures/list/failures-table.tsx");
    expect(table).toContain("Recurrence");
    expect(table).toContain("Rollback proposed");
    expect(table).toContain("failure.priorFailureId");
    expect(table).toContain("failure.rollbackProposed");
    expect(table).toContain("Badge");
  });
});
