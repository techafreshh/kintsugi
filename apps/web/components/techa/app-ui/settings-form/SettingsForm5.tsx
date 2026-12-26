"use client";

/**
 * settings-form-5 — adapted for Kintsugi (source: @techa/app-ui SettingsForm5).
 * Techa API-keys/integrations card reused for the instances & tokens summary.
 */
import Link from "next/link";
import type React from "react";
import type { TBadgeVariant } from "@/components/techa/kit";
import { TBadge, TCard, buttonClass } from "@/components/techa/kit";

export interface SettingsForm5Instance {
  id: string;
  label: string;
  baseUrl: string;
  statusLabel: string;
  statusTone: TBadgeVariant;
  healthLabel: string;
  healthTone: TBadgeVariant;
  deploymentLabel: string;
}

export default function SettingsForm5({
  instances,
}: {
  instances: readonly SettingsForm5Instance[];
}): React.ReactElement {
  const count = instances.length;
  return (
    <TCard>
      <div className="flex min-w-0 flex-col gap-1.5 px-4 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-balance text-[16px]/[20px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100">
            Instances and tokens
          </h2>
          {count === 0 ? (
            <TBadge variant="secondary">No instances</TBadge>
          ) : (
            <TBadge variant="outline" className="font-mono">
              {count} {count === 1 ? "instance" : "instances"}
            </TBadge>
          )}
        </div>
        <p className="text-pretty text-[13px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Connected n8n instances for this workspace and how their credentials
          are handled.
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-4 px-4 pb-3.5">
        {count === 0 ? (
          <p className="rounded-[var(--rb-r-sm,6px)] border border-dashed border-neutral-900/12 bg-neutral-900/3 px-3 py-4 text-[12px]/[16px] text-pretty text-neutral-900/66 dark:border-neutral-100/14 dark:bg-neutral-100/3 dark:text-neutral-100/66">
            No n8n instances are connected yet. Add an instance to generate its
            hook URL and one-time webhook secret.
          </p>
        ) : (
          <ul
            className="flex min-w-0 flex-col gap-2"
            aria-label="Connected instances"
          >
            {instances.map((instance) => (
              <li
                key={instance.id}
                className="flex min-w-0 flex-col gap-1.5 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 p-3 dark:border-neutral-100/8"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    translate="no"
                    className="min-w-0 text-[14px]/[18px] font-[450] break-words text-neutral-900 dark:text-neutral-100"
                  >
                    {instance.label}
                  </span>
                  <TBadge variant={instance.statusTone} className="font-mono">
                    {instance.statusLabel}
                  </TBadge>
                  <TBadge variant={instance.healthTone} className="font-mono">
                    {instance.healthLabel}
                  </TBadge>
                  <TBadge variant="outline" className="font-mono">
                    {instance.deploymentLabel}
                  </TBadge>
                </div>
                <p
                  translate="no"
                  className="min-w-0 font-mono text-[12px]/[16px] break-all text-neutral-900/66 dark:text-neutral-100/66"
                >
                  {instance.baseUrl}
                </p>
              </li>
            ))}
          </ul>
        )}
        <div className="min-w-0 rounded-[var(--rb-r-sm,6px)] border border-neutral-900/8 bg-neutral-900/3 px-3 py-3 dark:border-neutral-100/8 dark:bg-neutral-100/3">
          <h3 className="text-[13px]/[18px] font-[450] text-neutral-900 dark:text-neutral-100">
            Credential policy
          </h3>
          <p className="mt-1 text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
            Instance API keys are encrypted at rest with AES-256-GCM and are
            never listed or exported. Webhook secrets are shown once when an
            instance is connected or its key is rotated, then stored only as
            hashes. Existing secrets cannot be retrieved from this screen.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Link
            href="/instances"
            className={buttonClass("outline", "sm", "w-full sm:w-auto")}
          >
            Manage instances
          </Link>
          <span className="text-[12px]/[16px] text-pretty text-neutral-900/66 dark:text-neutral-100/66">
            Onboard, rotate, or disconnect instances from the Instances screen.
          </span>
        </div>
      </div>
    </TCard>
  );
}
