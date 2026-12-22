import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";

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
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Repair policy
          </CardTitle>
          <Badge variant="outline" size="sm">
            Approval-only
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Approval-only repair policy for this workspace. Unattended publishing
          and promotion are out of scope.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <ul className="flex min-w-0 flex-col gap-2">
          {REPAIR_POLICY_RULES.map((rule) => (
            <li
              key={rule.name}
              className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-3"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Badge variant="outline" size="sm">
                  {rule.name}
                </Badge>
              </div>
              <p className="text-xs text-pretty text-muted-foreground">
                {rule.summary}
              </p>
            </li>
          ))}
        </ul>
      </CardPanel>
    </Card>
  );
}
