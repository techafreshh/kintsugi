"use client";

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

/**
 * Five-step quickstart (issue #110) with the exact required headings for
 * creating an n8n API key, onboarding an instance, importing the Error
 * Workflow, sending a test failure, and verifying the connection.
 */
export function QuickstartSteps(): React.ReactElement {
  return (
    <section
      id="quickstart"
      aria-labelledby="quickstart-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <h2
          id="quickstart-heading"
          className="text-balance font-serif text-xl font-semibold tracking-tight text-foreground"
        >
          Quickstart
        </h2>
        <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
          From an empty workspace to a captured failure in five steps. Keep the
          one-time hook URL and webhook secret safe when they are shown.
        </p>
      </header>

      <ol className="flex min-w-0 flex-col gap-3">
        <li className="min-w-0">
          <Card className="min-w-0">
            <CardHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2 font-sans">
                <Badge variant="secondary" size="sm" className="font-mono">
                  Step 1
                </Badge>
              </div>
              <CardTitle render={<h3 />} className="font-serif text-base">
                Create an n8n API key
              </CardTitle>
              <CardDescription className="text-pretty">
                In n8n, open Settings and the n8n API section, then create an
                API key with access to read and update workflows. Copy the key
                once: n8n shows it a single time, and Kintsugi encrypts it at
                rest when the instance is onboarded.
              </CardDescription>
            </CardHeader>
          </Card>
        </li>

        <li className="min-w-0">
          <Card className="min-w-0">
            <CardHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2 font-sans">
                <Badge variant="secondary" size="sm" className="font-mono">
                  Step 2
                </Badge>
              </div>
              <CardTitle render={<h3 />} className="font-serif text-base">
                Onboard an instance
              </CardTitle>
              <CardDescription className="text-pretty">
                Sign in and open Instances, then add an instance with a label,
                its n8n base URL, and the API key. Kintsugi probes the workflows
                endpoint to record deployment type and scopes, then returns a
                one-time hook URL and webhook secret. Save both immediately;
                the secret is sent with the{" "}
                <code
                  translate="no"
                  className="break-all font-mono text-xs text-foreground"
                >
                  x-kintsugi-secret
                </code>{" "}
                header and is never shown again.
              </CardDescription>
            </CardHeader>
            <CardPanel className="flex min-w-0 flex-wrap gap-2 pt-0 font-sans">
              <Link
                href="/login"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Sign in to onboard
              </Link>
              <Link
                href="/app/instances"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Open Instances
              </Link>
            </CardPanel>
          </Card>
        </li>

        <li className="min-w-0">
          <Card className="min-w-0">
            <CardHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2 font-sans">
                <Badge variant="secondary" size="sm" className="font-mono">
                  Step 3
                </Badge>
              </div>
              <CardTitle render={<h3 />} className="font-serif text-base">
                Import the Error Workflow
              </CardTitle>
              <CardDescription className="text-pretty">
                Download{" "}
                <code
                  translate="no"
                  className="break-all font-mono text-xs text-foreground"
                >
                  kintsugi-error-workflow.json
                </code>{" "}
                from the onboarding credentials panel and import it into n8n.
                The workflow wires Error Trigger → Send to Kintsugi, posting
                failed executions to your hook URL with the{" "}
                <code
                  translate="no"
                  className="break-all font-mono text-xs text-foreground"
                >
                  x-kintsugi-secret
                </code>{" "}
                header. Select it as the Error Workflow in the settings of each
                n8n workflow you want Kintsugi to watch.
              </CardDescription>
            </CardHeader>
          </Card>
        </li>

        <li className="min-w-0">
          <Card className="min-w-0">
            <CardHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2 font-sans">
                <Badge variant="secondary" size="sm" className="font-mono">
                  Step 4
                </Badge>
              </div>
              <CardTitle render={<h3 />} className="font-serif text-base">
                Send a test failure
              </CardTitle>
              <CardDescription className="text-pretty">
                In the same credentials panel, choose Send test failure. It
                calls the authenticated test-failure endpoint and creates one
                synthetic failure for the instance, returning its failure id.
                Repeating the request is idempotent and reuses the existing test
                failure instead of duplicating it.
              </CardDescription>
            </CardHeader>
          </Card>
        </li>

        <li className="min-w-0">
          <Card className="min-w-0">
            <CardHeader>
              <div className="flex min-w-0 flex-wrap items-center gap-2 font-sans">
                <Badge variant="secondary" size="sm" className="font-mono">
                  Step 5
                </Badge>
              </div>
              <CardTitle render={<h3 />} className="font-serif text-base">
                Verify the connection
              </CardTitle>
              <CardDescription className="text-pretty">
                Confirm the instance is active, then open the repair inbox at
                /app or the failure queue at /app/failures. The test failure
                should appear in the list and progress through capture and
                diagnosis with its timeline and diagnosis evidence attached.
              </CardDescription>
            </CardHeader>
            <CardPanel className="flex min-w-0 flex-wrap gap-2 pt-0 font-sans">
              <Link
                href="/app"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Open inbox
              </Link>
              <Link
                href="/app/failures"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Open Failures
              </Link>
            </CardPanel>
          </Card>
        </li>
      </ol>
    </section>
  );
}
