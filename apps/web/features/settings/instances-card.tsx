import Link from "next/link";
import type React from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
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
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle render={<h2 />} className="text-balance text-base">
            Instances and tokens
          </CardTitle>
          {count === 0 ? (
            <Badge variant="secondary" size="sm">
              No instances
            </Badge>
          ) : (
            <Badge
              variant="outline"
              size="sm"
              className="font-mono tabular-nums"
            >
              {`${count} ${count === 1 ? "instance" : "instances"}`}
            </Badge>
          )}
        </div>
        <CardDescription className="text-pretty">
          Connected n8n instances for this workspace and how their credentials
          are handled.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex min-w-0 flex-col gap-4 pt-0">
        {count === 0 ? (
          <p className="rounded-md border border-dashed border-border bg-muted/40 px-3 py-4 text-xs text-pretty text-muted-foreground">
            No n8n instances are connected yet. Add an instance to generate its
            hook URL and one-time webhook secret.
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-2" aria-label="Connected instances">
            {instances.map((instance) => (
              <li
                key={instance.id}
                className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border p-3"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    translate="no"
                    className="min-w-0 break-words text-sm font-medium text-foreground"
                  >
                    {instance.label === "" ? instance.id : instance.label}
                  </span>
                  <Badge
                    variant={statusBadgeVariantFor(instance.status)}
                    size="sm"
                    className="font-mono"
                  >
                    {statusLabel(instance.status)}
                  </Badge>
                  <Badge
                    variant={healthBadgeVariant(instance.healthStatus)}
                    size="sm"
                    className="font-mono"
                  >
                    {healthLabel(instance.healthStatus)}
                  </Badge>
                  <Badge variant="outline" size="sm" className="font-mono">
                    {deploymentTypeLabel(instance.deploymentType)}
                  </Badge>
                </div>
                <p
                  translate="no"
                  className="min-w-0 break-all font-mono text-xs text-muted-foreground"
                >
                  {instance.baseUrl === ""
                    ? "Base URL not reported"
                    : instance.baseUrl}
                </p>
              </li>
            ))}
          </ul>
        )}
        <div className="min-w-0 rounded-md border border-border bg-muted/40 px-3 py-3">
          <h3 className="text-xs font-semibold text-foreground">
            Credential policy
          </h3>
          <p className="mt-1 text-xs text-pretty text-muted-foreground">
            Instance API keys are encrypted at rest with AES-256-GCM and are
            never listed or exported. Webhook secrets are shown once when an
            instance is connected or its key is rotated, then stored only as
            hashes. Existing secrets cannot be retrieved from this screen.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Link
            href="/instances"
            className={buttonVariants({ variant: "outline", size: "sm", className: "w-full sm:w-auto" })}
          >
            Manage instances
          </Link>
          <span className="text-xs text-pretty text-muted-foreground">
            Onboard, rotate, or disconnect instances from the Instances screen.
          </span>
        </div>
      </CardPanel>
    </Card>
  );
}
