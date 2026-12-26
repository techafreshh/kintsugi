"use client";

import type React from "react";
import {
  Badge,
  ButtonLink,
  Card,
  CardContent,
} from "@/components/techa/reui/kit";

interface QuickstartStep {
  key: string;
  label: string;
  title: string;
  description: string;
  extra?: React.ReactNode;
}

const QUICKSTART_STEPS: readonly QuickstartStep[] = [
  {
    key: "create-key",
    label: "Step 1",
    title: "Create an n8n API key",
    description: "Create an n8n API key with workflow read and update access.",
  },
  {
    key: "onboard",
    label: "Step 2",
    title: "Onboard an instance",
    description:
      "Add an instance with a label, its n8n base URL, and the API key. Save the one-time hook URL and webhook secret.",
    extra: (
      <div className="mt-1 flex min-w-0 flex-wrap gap-2">
        <ButtonLink href="/login" variant="outline" size="sm">
          Sign in to onboard
        </ButtonLink>
        <ButtonLink href="/app/instances" variant="outline" size="sm">
          Open Instances
        </ButtonLink>
      </div>
    ),
  },
  {
    key: "error-workflow",
    label: "Step 3",
    title: "Import the Error Workflow",
    description:
      "Import kintsugi-error-workflow.json into n8n. It wires Error Trigger → Send to Kintsugi with the x-kintsugi-secret header; select it as the Error Workflow for each workflow.",
  },
  {
    key: "test-failure",
    label: "Step 4",
    title: "Send a test failure",
    description:
      "Choose Send test failure in the credentials panel. Each click creates a new synthetic failure.",
  },
  {
    key: "verify",
    label: "Step 5",
    title: "Verify the connection",
    description: "Confirm the failure appears at /app or /app/failures.",
    extra: (
      <div className="mt-1 flex min-w-0 flex-wrap gap-2">
        <ButtonLink href="/app" variant="outline" size="sm">
          Open inbox
        </ButtonLink>
        <ButtonLink href="/app/failures" variant="outline" size="sm">
          Open Failures
        </ButtonLink>
      </div>
    ),
  },
];

/** Five-step quickstart with the exact required headings for the docs screen. */
export function QuickstartSteps(): React.ReactElement {
  return (
    <section
      id="quickstart"
      aria-labelledby="quickstart-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <Badge variant="outline" className="w-fit font-mono">
          Setup
        </Badge>
        <h2
          id="quickstart-heading"
          className="cn-font-heading text-balance text-xl font-semibold tracking-tight"
        >
          Quickstart
        </h2>
      </header>
      <ol className="flex min-w-0 flex-col gap-3">
        {QUICKSTART_STEPS.map((step) => (
          <li key={step.key} className="min-w-0">
            <Card className="min-w-0 gap-0 py-0">
              <CardContent className="flex min-w-0 flex-col gap-1.5 p-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono">
                    {step.label}
                  </Badge>
                  <h3 className="cn-font-heading text-sm font-medium">
                    {step.title}
                  </h3>
                </div>
                <p className="text-muted-foreground text-pretty text-sm">
                  {step.description}
                </p>
                {step.extra}
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}
