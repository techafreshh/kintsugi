import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseApprovalItem } from "../apps/web/features/approvals/parse.js";
import {
  validationBadgeVariant,
  validationCheckLabel,
  validationChecksSummary,
  validationStatusLabel,
} from "../apps/web/features/failures/detail/format.js";
import { parseFailureDetail } from "../apps/web/features/failures/detail/parse.js";
import { parsePatch } from "../apps/web/features/failures/detail/parse-patch.js";
import { parsePatchValidation } from "../apps/web/features/failures/detail/parse-validation.js";

/**
 * Parser behavior and static UI contracts for issue #517: patch validation
 * parsing from API/legacy payloads, presentation helpers, shared component
 * composition in failure detail and approvals, coss reuse, and docs records.
 */

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const featureDir = "apps/web/features/failures/detail";

describe("patch validation parser", () => {
  it("parses a structured validation_result with checks and metadata", () => {
    const parsed = parsePatchValidation([
      {
        validation_result: {
          valid: true,
          ok: true,
          passed: true,
          status: "valid",
          result: "valid",
          reason: null,
          error: null,
          errors: [],
          checks: [
            { name: "allowlisted_ops", passed: true, detail: "1 allowlisted op" },
            { name: "affected_node_scope", passed: true, detail: "1 affected node" },
            { name: "path_resolution", passed: true, detail: "All op paths resolve" },
            { name: "exact_diff", passed: true, detail: "2 changed lines" },
          ],
          risk_level: "low",
          changed_nodes: ["Fetch Invoices"],
          changed_line_count: 2,
          op_count: 1,
          validated_at: "2026-03-10T09:18:00.000Z",
        },
      },
    ]);
    expect(parsed).toMatchObject({
      valid: true,
      status: "valid",
      reason: null,
      error: null,
      riskLevel: "low",
      changedNodes: ["Fetch Invoices"],
      changedLineCount: 2,
      opCount: 1,
      validatedAt: "2026-03-10T09:18:00.000Z",
    });
    expect(parsed.checks).toHaveLength(4);
    expect(parsed.checks.every((check) => check.passed)).toBe(true);
    expect(parsed.checks[0]).toEqual({
      name: "allowlisted_ops",
      passed: true,
      detail: "1 allowlisted op",
    });
  });

  it("parses the validation alias, string/boolean values, and invalid records", () => {
    const invalid = parsePatchValidation([
      {
        validation: {
          ok: false,
          status: "refused",
          reason: "credentials",
          errors: ["missing credential scope"],
        },
      },
    ]);
    expect(invalid).toMatchObject({
      valid: false,
      status: "invalid",
      reason: "credentials",
      errors: ["missing credential scope"],
    });
    expect(invalid.checks).toHaveLength(4);
    expect(invalid.checks.every((check) => !check.passed)).toBe(true);

    expect(parsePatchValidation([{ validation_result: true }]).valid).toBe(true);
    expect(parsePatchValidation([{ validation_result: "invalid" }]).valid).toBe(false);
    expect(parsePatchValidation([{ validation_result: false }]).valid).toBe(false);
    const corrupt = parsePatchValidation([{ validation_result: "garbage" }]);
    expect(corrupt).toMatchObject({ valid: false, error: "garbage" });
  });

  it("synthesizes a valid record from legacy patch metadata when absent", () => {
    const outer = {
      id: "patch-1",
      risk_level: "low",
      patch: {
        ops: [{ op: "set_retry" }],
        diff: { added: [], removed: [], changed: [{ name: "Map" }] },
        changed_nodes: ["Map"],
        affected_nodes: ["Map"],
      },
    };
    const parsed = parsePatchValidation([outer, outer.patch]);
    expect(parsed).toMatchObject({
      valid: true,
      status: "valid",
      riskLevel: "low",
      changedNodes: ["Map"],
      changedLineCount: 1,
      opCount: 1,
      validatedAt: null,
    });
    expect(parsed.checks.map((check) => check.name)).toEqual([
      "allowlisted_ops",
      "affected_node_scope",
      "path_resolution",
      "exact_diff",
    ]);
    expect(parsed.checks.every((check) => check.passed)).toBe(true);
    expect(parsed.errors).toEqual([]);
  });

  it("attaches validation to failure detail patches and approval items", () => {
    const detail = parseFailureDetail({
      id: "failure-1",
      status: "patched",
      patches: [
        {
          id: "patch-1",
          status: "patch_ready",
          risk_level: "low",
          patch: { ops: [{ op: "set_retry", nodeId: "Map", retries: 2 }] },
          validation_result: {
            valid: false,
            status: "invalid",
            reason: "exact_diff_mismatch",
            error: "exact-diff invalid: unexplained change",
          },
        },
      ],
    });
    expect(detail?.patches[0]?.validation).toMatchObject({
      valid: false,
      status: "invalid",
      reason: "exact_diff_mismatch",
      error: "exact-diff invalid: unexplained change",
    });

    const legacyPatch = parsePatch({ id: "patch-2", status: "patch_ready" }, 1);
    expect(legacyPatch?.validation).toMatchObject({ valid: true, status: "valid" });
    expect(legacyPatch?.validation?.checks).toHaveLength(4);

    const approval = parseApprovalItem({
      patch_id: "patch-3",
      status: "patch_ready",
      risk_level: "low",
      patch: { ops: [{ op: "set_retry" }], diff: { changed: [] } },
      validation_result: {
        valid: true,
        status: "valid",
        checks: [
          { name: "allowlisted_ops", passed: true },
          { name: "affected_node_scope", passed: true },
          { name: "path_resolution", passed: true },
          { name: "exact_diff", passed: true },
        ],
      },
    });
    expect(approval?.validation).toMatchObject({ valid: true, status: "valid" });
    expect(approval?.validation?.checks).toHaveLength(4);
  });
});

describe("validation presentation helpers", () => {
  it("maps validity, badges, check labels, and check counts", () => {
    expect(validationStatusLabel(true)).toBe("Valid");
    expect(validationStatusLabel(false)).toBe("Invalid");
    expect(validationBadgeVariant(true)).toBe("success");
    expect(validationBadgeVariant(false)).toBe("error");
    expect(validationCheckLabel("allowlisted_ops")).toBe("Allowlisted ops");
    expect(validationCheckLabel("affected_node_scope")).toBe("Affected-node scope");
    expect(validationCheckLabel("path_resolution")).toBe("Path resolution");
    expect(validationCheckLabel("exact_diff")).toBe("Exact diff");
    expect(validationCheckLabel("custom_check")).toBe("custom check");

    const validation = parsePatchValidation([
      {
        validation_result: {
          valid: false,
          checks: [
            { name: "allowlisted_ops", passed: true },
            { name: "affected_node_scope", passed: false },
            { name: "path_resolution", passed: true },
            { name: "exact_diff", passed: false },
          ],
        },
      },
    ]);
    expect(validationChecksSummary(validation)).toBe("2/4 checks passed");
  });
});

describe("patch validation UI contracts", () => {
  it("ships the shared validation component and composes it in both surfaces", () => {
    for (const file of ["parse-validation.ts", "patch-validation.tsx"]) {
      expect(existsSync(`${featureDir}/${file}`), file).toBe(true);
    }
    const component = read(`${featureDir}/patch-validation.tsx`);
    expect(component).toContain('from "@/components/techa/reui/kit"');
    expect(component).toContain("badgeVariant");
    expect(component).toContain("<Badge");
    expect(component).toContain("Validation result");
    expect(component).toContain("No validation result was recorded for this patch.");
    expect(component).toContain("validationStatusLabel");
    expect(component).toContain("validationBadgeVariant");
    expect(component).toContain("validationChecksSummary");
    expect(component).toContain("validationCheckLabel");
    expect(component).toContain("min-w-0");
    expect(component).toContain("break-words");

    const patchCard = read(`${featureDir}/patch-card.tsx`);
    expect(patchCard).toContain("PatchValidationResult");
    expect(patchCard).toContain("<PatchValidationResult validation={patch.validation} />");

    const approvalReview = read("apps/web/features/approvals/approval-review.tsx");
    expect(approvalReview).toContain("PatchValidationResult");
    expect(approvalReview).toContain("<PatchValidationResult validation={item.validation} />");

    const parsePatchSource = read(`${featureDir}/parse-patch.ts`);
    expect(parsePatchSource).toContain("parsePatchValidation");
    expect(parsePatchSource).toContain("validation: parsePatchValidation(records)");
    const approvalsParse = read("apps/web/features/approvals/parse.ts");
    expect(approvalsParse).toContain("parsePatchValidation");
    expect(approvalsParse).toContain("const validation = parsePatchValidation(records)");

    const barrel = read(`${featureDir}/index.ts`);
    expect(barrel).toContain("parsePatchValidation");
    expect(barrel).toContain("PatchValidationResult");
    expect(barrel).toContain("validationStatusLabel");
    expect(barrel).toContain("FailureDetailPatchValidation");
  });

  it("documents the validation contract in README, AGENTS.md, and the UI ledger", () => {
    const readme = read("README.md");
    expect(readme).toContain("validation_result");
    expect(readme).toContain("/api/patches/:id");
    const agents = read("AGENTS.md");
    expect(agents).toContain("patch-validation-result.ts");
    expect(agents).toContain("parse-validation.ts");
    expect(agents).toContain("patch-validation.tsx");
    const ledger = read("docs/UI_LIBRARY.md");
    expect(ledger).toContain("issue #517");
    expect(ledger).toContain("`badge`");
  });
});
