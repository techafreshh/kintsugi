import type React from "react";
import SettingsForm6 from "@/components/techa/app-ui/settings-form/SettingsForm6";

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

/** Fixed approval-only repair policy reference shown on the settings screen (Teacha `SettingsForm6`). */
export function PolicyCard(): React.ReactElement {
  return <SettingsForm6 rules={REPAIR_POLICY_RULES} />;
}
