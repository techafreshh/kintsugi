import type React from "react";
import {
  Badge,
  ButtonLink,
  Panel,
  badgeVariant,
} from "@/components/techa/reui/kit";
import {
  deploymentTypeLabel,
  healthBadgeVariant,
  healthLabel,
  statusBadgeVariantFor,
  statusLabel,
  type InstanceItem,
} from "@/features/instances";

/** Live instance summary, credential policy, and link to `/instances`. */
export function InstancesCard({
  instances,
}: {
  instances: readonly InstanceItem[];
}): React.ReactElement {
  const count = instances.length;
  return (
    <Panel
      title="Instances and tokens"
      badge={
        count === 0 ? (
          <Badge variant="secondary">No instances</Badge>
        ) : (
          <Badge variant="outline" className="font-mono">
            {count} {count === 1 ? "instance" : "instances"}
          </Badge>
        )
      }
      contentClassName="flex min-w-0 flex-col gap-4"
    >
      {count === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-pretty text-xs">
          No n8n instances are connected yet.
        </p>
      ) : (
        <ul
          className="flex min-w-0 flex-col gap-2"
          aria-label="Connected instances"
        >
          {instances.map((instance) => (
            <li
              key={instance.id}
              className="border-border flex min-w-0 flex-col gap-1.5 rounded-lg border p-3"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span translate="no" className="min-w-0 text-sm font-medium break-words">
                  {instance.label === "" ? instance.id : instance.label}
                </span>
                <Badge
                  variant={badgeVariant(statusBadgeVariantFor(instance.status))}
                  className="font-mono"
                >
                  {statusLabel(instance.status)}
                </Badge>
                <Badge
                  variant={badgeVariant(healthBadgeVariant(instance.healthStatus))}
                  className="font-mono"
                >
                  {healthLabel(instance.healthStatus)}
                </Badge>
                <Badge variant="outline" className="font-mono">
                  {deploymentTypeLabel(instance.deploymentType)}
                </Badge>
              </div>
              <p
                translate="no"
                className="text-muted-foreground min-w-0 font-mono text-xs break-all"
              >
                {instance.baseUrl === ""
                  ? "Base URL not reported"
                  : instance.baseUrl}
              </p>
            </li>
          ))}
        </ul>
      )}
      <div className="bg-muted/30 border-border min-w-0 rounded-lg border px-3 py-3">
        <h3 className="text-sm font-medium">Credential policy</h3>
        <p className="text-muted-foreground mt-1 text-pretty text-xs">
          API keys encrypted at rest; webhook secrets stored hashed.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <ButtonLink
          href="/instances"
          variant="outline"
          size="sm"
          className="w-full sm:w-auto"
        >
          Manage instances
        </ButtonLink>
      </div>
    </Panel>
  );
}
