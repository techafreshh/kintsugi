import type React from "react";
import {
  Badge,
  DataTable,
} from "@/components/techa/reui/kit";
import {
  formatJsonValue,
  formatPatchOpDetail,
  formatPatchOpTarget,
} from "./format";
import type {
  FailureDetailDiff,
  FailureDetailPatchOp,
} from "./types";

/** Shared side-by-side diff body with allowlisted ops fallback. */
export function PatchDiffBody({
  diff,
  ops,
}: {
  diff: FailureDetailDiff;
  ops: readonly FailureDetailPatchOp[];
}): React.ReactElement {
  const diffCount = diff.changed.length + diff.added.length + diff.removed.length;
  if (diffCount === 0 && ops.length === 0) {
    return (
      <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-3 text-pretty text-xs">
        No diff or operations were recorded for this patch.
      </p>
    );
  }
  if (diffCount > 0) {
    const rows = [
      ...diff.changed.map((entry, index) => ({
        key: `changed-${entry.node ?? "workflow"}-${entry.path}-${index}`,
        cells: [
          <span
            key="node"
            className="block font-mono text-xs break-words whitespace-normal"
          >
            {entry.node ?? "workflow"}
          </span>,
          <span
            key="path"
            className="text-muted-foreground block font-mono text-xs break-all whitespace-normal"
          >
            {entry.path}
          </span>,
          <code
            key="before"
            className="text-destructive-foreground block max-w-96 font-mono text-xs break-all whitespace-pre-wrap"
          >
            {formatJsonValue(entry.before)}
          </code>,
          <code
            key="after"
            className="text-success-foreground block max-w-96 font-mono text-xs break-all whitespace-pre-wrap"
          >
            {formatJsonValue(entry.after)}
          </code>,
        ],
      })),
      ...diff.added.map((name, index) => ({
        key: `added-${name}-${index}`,
        cells: [
          <span
            key="node"
            className="block font-mono text-xs break-words whitespace-normal"
          >
            {name}
          </span>,
          <span key="path" className="text-muted-foreground font-mono text-xs">
            —
          </span>,
          <span key="before" className="text-muted-foreground">
            —
          </span>,
          <Badge key="after" variant="success-light">
            Added
          </Badge>,
        ],
      })),
      ...diff.removed.map((name, index) => ({
        key: `removed-${name}-${index}`,
        cells: [
          <span
            key="node"
            className="block font-mono text-xs break-words whitespace-normal"
          >
            {name}
          </span>,
          <span key="path" className="text-muted-foreground">
            —
          </span>,
          <Badge key="before" variant="destructive-light">
            Removed
          </Badge>,
          <span key="after" className="text-muted-foreground">
            —
          </span>,
        ],
      })),
    ];
    return (
      <DataTable
        label="Patch diff"
        columns={[
          { key: "node", label: "Node" },
          { key: "path", label: "Path" },
          { key: "before", label: "Before" },
          { key: "after", label: "After" },
        ]}
        rows={rows}
        minWidthClassName="min-w-[36rem]"
      />
    );
  }
  const opRows = ops.map((op, index) => ({
    key: `${op.op}-${index}`,
    cells: [
      <span key="op" className="font-mono text-xs break-words whitespace-normal">
        {op.op}
      </span>,
      <span key="target" className="font-mono text-xs break-all whitespace-normal">
        {formatPatchOpTarget(op)}
      </span>,
      <span
        key="details"
        className="text-muted-foreground font-mono text-xs break-all whitespace-normal"
      >
        {formatPatchOpDetail(op)}
      </span>,
    ],
  }));
  return (
    <DataTable
      label="Patch operations"
      columns={[
        { key: "op", label: "Operation" },
        { key: "target", label: "Target" },
        { key: "details", label: "Details" },
      ]}
      rows={opRows}
      minWidthClassName="min-w-[32rem]"
    />
  );
}
