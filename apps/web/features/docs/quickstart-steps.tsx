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
    description:
      "In n8n, open Settings and the n8n API section, then create an API key with access to read and update workflows. Copy the key once: n8n shows it a single time, and Kintsugi encrypts it at rest when the instance is onboarded.",
  },
  {
    key: "onboard",
    label: "Step 2",
    title: "Onboard an instance",
    description:
      "Sign in and open Instances, then add an instance with a label, its n8n base URL, and the API key. Kintsugi probes the workflows endpoint to record deployment type and scopes, then returns a one-time hook URL and webhook secret. Save both immediately; the secret is sent with the x-kintsugi-secret header and is never shown again.",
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
      "Download kintsugi-error-workflow.json from the onboarding credentials panel and import it into n8n. The workflow wires Error Trigger → Send to Kintsugi, posting failed executions to your hook URL with the x-kintsugi-secret header. Select it as the Error Workflow in the settings of each n8n workflow you want Kintsugi to watch.",
  },
  {
    key: "test-failure",
    label: "Step 4",
    title: "Send a test failure",
    description:
      "In the same credentials panel, choose Send test failure. It calls the authenticated test-failure endpoint and creates one synthetic failure for the instance, returning its failure id. Each click creates a new synthetic failure.",
  },
  {
    key: "verify",
    label: "Step 5",
    title: "Verify the connection",
    description:
      "Confirm the instance is active, then open the repair inbox at /app or the failure queue at /app/failures. The test failure should appear in the list and progress through capture and diagnosis with its timeline and diagnosis evidence attached.",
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
        <p className="text-muted-foreground max-w-2xl text-pretty text-sm">
          From an empty workspace to a captured failure in five steps. Keep the
          one-time hook URL and webhook secret safe when they are shown.
        </p>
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
