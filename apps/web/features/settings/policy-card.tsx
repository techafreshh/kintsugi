import type React from "react";
import {
  Badge,
  Panel,
} from "@/components/techa/reui/kit";

interface RepairPolicyRule {
  name: string;
  summary: string;
}

const REPAIR_POLICY_RULES: readonly RepairPolicyRule[] = [
  {
    name: "Replay gate",
    summary: "Patch must pass sandbox replay.",
  },
  {
    name: "Human approval",
    summary: "Human approval is the only write gate.",
  },
  {
    name: "Operator decision",
    summary:
      "Every publish and rollback waits in the approvals queue for an owner to approve, send back, or dismiss.",
  },
  {
    name: "Snapshot and rollback",
    summary:
      "Publishing saves a pre-publish snapshot; rollback is human-approved.",
  },
];

/** Fixed approval-only repair policy reference shown on the settings screen. */
export function PolicyCard(): React.ReactElement {
  return (
    <Panel
      title="Repair policy"
      badge={<Badge variant="outline">Approval-only</Badge>}
    >
      <ul className="flex min-w-0 flex-col gap-2">
        {REPAIR_POLICY_RULES.map((rule) => (
          <li
            key={rule.name}
            className="border-border flex min-w-0 flex-col gap-1 rounded-lg border p-3"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge variant="outline">{rule.name}</Badge>
            </div>
            <p className="text-muted-foreground text-pretty text-xs">
              {rule.summary}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
