import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ON_ERROR_MODES,
  PatchValidationError,
  applyPatchOps,
  type PatchOp,
} from "../packages/core/src/patchOps.js";
import { buildWorkflowView, type WorkflowView } from "../packages/core/src/workflowView.js";

/**
 * Static budget contract (issue #122): every core source module stays within
 * the repository's 400-line soft budget, and the public patchOps/workflowView
 * facades still expose their contract after the responsibility split.
 */

const CORE_SRC_DIR = "packages/core/src";
const SOFT_BUDGET_LINES = 400;

/** Trailing-newline-aware line count; an empty file has zero lines. */
function lineCount(text: string): number {
  if (text === "") return 0;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

describe("core module budget", () => {
  it("keeps every packages/core/src module at or under the 400-line soft budget", () => {
    const files = readdirSync(CORE_SRC_DIR)
      .filter((name) => name.endsWith(".ts"))
      .sort();
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain("patchOps.ts");
    expect(files).toContain("workflowView.ts");

    const overBudget = files
      .map((name) => ({ name, lines: lineCount(readFileSync(`${CORE_SRC_DIR}/${name}`, "utf8")) }))
      .filter((entry) => entry.lines > SOFT_BUDGET_LINES);
    expect(overBudget).toEqual([]);
  });

  it("keeps the patchOps facade exporting its contract", () => {
    const workflow = { nodes: [{ name: "Set1", parameters: { value: "1" } }], connections: {} };
    const patched = applyPatchOps(workflow, [
      { op: "set_parameter", path: "nodes.Set1.parameters.value", value: "2" },
    ]);
    expect(ON_ERROR_MODES).toContain("continueRegularOutput");
    expect(PatchValidationError).toBeTypeOf("function");
    expect((patched.nodes as { parameters: { value: string } }[])[0]?.parameters.value).toBe("2");
    const op: PatchOp = { op: "set_on_error", nodeId: "Set1", mode: "stopWorkflow" };
    expect(op.op).toBe("set_on_error");
  });

  it("keeps the workflowView facade exporting its contract", () => {
    const workflow = {
      nodes: [{ name: "Trigger", type: "n8n-nodes-base.manualTrigger", parameters: {} }],
      connections: {},
    };
    const runData = { Trigger: [{ data: { main: [[{ json: { ok: true } }]] } }] };
    const view: WorkflowView = buildWorkflowView(workflow, runData);
    expect(view.nodes.map((node) => node.name)).toEqual(["Trigger"]);
    expect(view.triggerPayload).toEqual({ main: [[{ json: { ok: true } }]] });
  });
});
