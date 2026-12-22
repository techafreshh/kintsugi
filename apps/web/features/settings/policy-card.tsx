import type React from "react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import type { SettingsBadgeVariant } from "./format";

interface RepairTier {
  name: string;
  variant: SettingsBadgeVariant;
  summary: string;
}

const REPAIR_TIERS: readonly RepairTier[] = [
  {
    name: "flag-only",
    variant: "secondary",
    summary:
      "Observe only. No patch is proposed or applied, such as for credential issues.",
  },
  {
    name: "approve",
    variant: "warning",
    summary:
      "Parked in the approvals queue until an operator approves, sends back, dismisses, or rejects.",
  },
  {
    name: "auto-promote",
    variant: "success",
    summary:
      "Sandbox-verified safe patch can be applied automatically only when every safety flag passes.",
  },
  {
    name: "escalate",
    variant: "error",
    summary:
      "Strictest outcome and the default on doubt: unknown or mixed flags require human review.",
  },
];

/** Fixed deterministic risk-tier reference shown on the settings screen. */
export function PolicyCard(): React.ReactElement {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Repair policy
          </CardTitle>
          <Badge variant="outline" size="sm">
            Deterministic
          </Badge>
        </div>
        <CardDescription className="text-pretty">
          Risk tiers assigned from the classifier verdict and safety gates
          before any approval or publish. Model suggestions cannot lower a
          tier.
        </CardDescription>
      </CardHeader>
      <CardPanel className="pt-0">
        <ul className="flex min-w-0 flex-col gap-2">
          {REPAIR_TIERS.map((tier) => (
            <li
              key={tier.name}
              className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-3"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Badge
                  variant={tier.variant}
                  size="sm"
                  className="font-mono"
                  translate="no"
                >
                  {tier.name}
                </Badge>
              </div>
              <p className="text-xs text-pretty text-muted-foreground">
                {tier.summary}
              </p>
            </li>
          ))}
        </ul>
      </CardPanel>
    </Card>
  );
}
