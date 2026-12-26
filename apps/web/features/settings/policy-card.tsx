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
    summary:
      "A patch must pass sandbox replay against the original failed payload before it can be reviewed for approval.",
  },
  {
    name: "Human approval",
    summary: "Human approval is the only write gate.",
  },
  {
    name: "Operator decision",
    summary:
      "Every publish and rollback waits in the approvals queue for an owner to approve, send back, dismiss, or reject; passing checks and model suggestions never bypass review.",
  },
  {
    name: "Snapshot and rollback",
    summary:
      "Publishing stores a pre-publish snapshot first, and rollback is a separate human-approved action.",
  },
];

/** Fixed approval-only repair policy reference shown on the settings screen. */
export function PolicyCard(): React.ReactElement {
  return (
    <Panel
      title="Repair policy"
      description="Approval-only repair policy for this workspace. Unattended publishing and promotion are out of scope."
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
