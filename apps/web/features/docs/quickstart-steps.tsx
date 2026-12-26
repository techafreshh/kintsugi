"use client";

import Link from "next/link";
import type React from "react";
import HowItWorks6 from "@/components/techa/blocks/how-it-works/HowItWorks6";
import { buttonClass } from "@/components/techa/kit";

/**
 * Five-step quickstart (issue #110, Techa blocks `HowItWorks6`) with the
 * exact required headings for creating an n8n API key, onboarding an
 * instance, importing the Error Workflow, sending a test failure, and
 * verifying the connection.
 */
export function QuickstartSteps(): React.ReactElement {
  return (
    <HowItWorks6
      id="quickstart"
      headingId="quickstart-heading"
      heading="Quickstart"
      description="From an empty workspace to a captured failure in five steps. Keep the one-time hook URL and webhook secret safe when they are shown."
      headingLevel="h2"
      steps={[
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
            <div className="mt-1 flex min-w-0 flex-wrap gap-2 font-sans">
              <Link href="/login" className={buttonClass("outline", "sm")}>
                Sign in to onboard
              </Link>
              <Link
                href="/app/instances"
                className={buttonClass("outline", "sm")}
              >
                Open Instances
              </Link>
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
            <div className="mt-1 flex min-w-0 flex-wrap gap-2 font-sans">
              <Link href="/app" className={buttonClass("outline", "sm")}>
                Open inbox
              </Link>
              <Link href="/app/failures" className={buttonClass("outline", "sm")}>
                Open Failures
              </Link>
            </div>
          ),
        },
      ]}
    />
  );
}
