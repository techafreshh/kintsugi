import type React from "react";
import ToolCalls3 from "@/components/techa/app-ui/tool-calls/ToolCalls3";
import {
  formatJsonValue,
  formatPatchOpDetail,
  formatPatchOpTarget,
} from "./format";
import type {
  FailureDetailDiff,
  FailureDetailPatchOp,
} from "./types";

/** Shared side-by-side diff body with allowlisted ops fallback (Teacha `ToolCalls3`). */
export function PatchDiffBody({
  diff,
  ops,
}: {
  diff: FailureDetailDiff;
  ops: readonly FailureDetailPatchOp[];
}): React.ReactElement {
  return (
    <ToolCalls3
      changed={diff.changed.map((entry, index) => ({
        key: `${entry.node ?? "workflow"}-${entry.path}-${index}`,
        node: entry.node ?? "workflow",
        path: entry.path,
        before: formatJsonValue(entry.before),
        after: formatJsonValue(entry.after),
      }))}
      added={diff.added.map((name, index) => ({
        key: `added-${name}-${index}`,
        node: name,
      }))}
      removed={diff.removed.map((name, index) => ({
        key: `removed-${name}-${index}`,
        node: name,
      }))}
      ops={ops.map((op, index) => ({
        key: `${op.op}-${index}`,
        op: op.op,
        target: formatPatchOpTarget(op),
        details: formatPatchOpDetail(op),
      }))}
    />
  );
}
