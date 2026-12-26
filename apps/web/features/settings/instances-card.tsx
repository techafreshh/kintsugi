import type React from "react";
import SettingsForm5 from "@/components/techa/app-ui/settings-form/SettingsForm5";
import { toTBadgeVariant } from "@/components/techa/kit";
import {
  deploymentTypeLabel,
  healthBadgeVariant,
  healthLabel,
  statusBadgeVariantFor,
  statusLabel,
  type InstanceItem,
} from "@/features/instances";

/** Live instance summary, credential policy, and link to `/instances` (Teacha `SettingsForm5`). */
export function InstancesCard({
  instances,
}: {
  instances: readonly InstanceItem[];
}): React.ReactElement {
  return (
    <SettingsForm5
      instances={instances.map((instance) => ({
        id: instance.id,
        label: instance.label === "" ? instance.id : instance.label,
        baseUrl:
          instance.baseUrl === ""
            ? "Base URL not reported"
            : instance.baseUrl,
        statusLabel: statusLabel(instance.status),
        statusTone: toTBadgeVariant(statusBadgeVariantFor(instance.status)),
        healthLabel: healthLabel(instance.healthStatus),
        healthTone: toTBadgeVariant(healthBadgeVariant(instance.healthStatus)),
        deploymentLabel: deploymentTypeLabel(instance.deploymentType),
      }))}
    />
  );
}
