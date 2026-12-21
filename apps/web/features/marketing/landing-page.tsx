"use client";

import Link from "next/link";
import type React from "react";
import { PublicShell } from "@/components/public-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";

interface RepairStage {
  step: string;
  title: string;
  description: string;
}

const REPAIR_STAGES: readonly RepairStage[] = [
  {
    step: "01",
    title: "Detect",
    description:
      "Import the n8n Error Workflow once. Failed executions post to a per-instance hook authenticated with x-kintsugi-secret, with payload caps and rate limits enforced at intake.",
  },
  {
    step: "02",
    title: "Diagnose",
    description:
      "The worker captures redacted execution and workflow artifacts, derives a node timeline, and runs deterministic rules before escalating inconclusive cases to the optional LLM stage.",
  },
  {
    step: "03",
    title: "Patch",
    description:
      "Minimal allowlisted patch operations target only the affected nodes, validated against the workflow with risk labels; unsafe classes are refused instead of guessed.",
  },
  {
    step: "04",
    title: "Replay-verify",
    description:
      "Replays run in an isolated runner or n8n test-run against cassette-backed mocks with five standard assertions and unmatched-request violations.",
  },
  {
    step: "05",
    title: "Approve, publish, roll back",
    description:
      "Risky patches wait for a human approval. Publishing writes a pre-publish snapshot first, updates and publishes through n8n, and can roll back to the snapshot version.",
  },
  {
    step: "06",
    title: "Verify and audit",
    description:
      "Post-publish verification polls for recovery and records MTTR, while every transition lands in a tenant-scoped, hash-chained audit log.",
  },
];

/** Public `/` landing page: Kintsugi Cloud positioning and public entry links. */
export function LandingPage(): React.ReactElement {
  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-6">
        <Alert variant="info" className="min-w-0">
          <AlertTitle>Public preview</AlertTitle>
          <AlertDescription>
            <p className="text-pretty">
              Kintsugi Cloud is the hosted control plane for self-repairing n8n
              workflows. The landing page, public demo, and docs are open
              without a session; sign in to connect an instance and open the
              repair inbox.
            </p>
          </AlertDescription>
        </Alert>

        <section
          aria-labelledby="landing-heading"
          className="flex min-w-0 flex-col gap-4 py-2 md:py-6"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge variant="outline" size="sm" className="font-mono">
              Kintsugi Cloud
            </Badge>
            <span className="text-xs text-muted-foreground">
              Self-repairing agent for n8n
            </span>
          </div>
          <h1
            id="landing-heading"
            className="max-w-3xl text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
          >
            Repair production n8n failures with evidence, replay, and an audit
            trail
          </h1>
          <p className="max-w-2xl text-pretty text-sm text-muted-foreground sm:text-base">
            Kintsugi Cloud captures failures from your n8n Error Workflow,
            diagnoses the root cause, proposes a minimal patch, verifies the fix
            by replay, and gates risky changes through human approval before
            publishing and verifying recovery.
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Link href="/demo" className={buttonVariants({ size: "lg" })}>
              Open public demo
            </Link>
            <Link
              href="/docs"
              className={buttonVariants({ variant: "outline", size: "lg" })}
            >
              Read the quickstart
            </Link>
          </div>
          <p className="text-pretty text-xs text-muted-foreground">
            Also linked from the public navigation:{" "}
            <Link
              href="/bench"
              className="rounded-sm font-medium text-foreground underline decoration-muted-foreground underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              Benchmark
            </Link>{" "}
            and{" "}
            <Link
              href="/login"
              className="rounded-sm font-medium text-foreground underline decoration-muted-foreground underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              Sign in
            </Link>
            .
          </p>
        </section>

        <section
          aria-labelledby="repair-loop-heading"
          className="flex min-w-0 flex-col gap-3"
        >
          <header className="flex min-w-0 flex-col gap-1">
            <h2
              id="repair-loop-heading"
              className="text-balance text-lg font-semibold tracking-tight text-foreground"
            >
              The repair loop
            </h2>
            <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
              Every stage is observable from the operator console, and every
              automated decision is recorded.
            </p>
          </header>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {REPAIR_STAGES.map((stage) => (
              <Card key={stage.step} className="min-w-0">
                <CardHeader>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">
                      {stage.step}
                    </span>
                    <CardTitle render={<h3 />} className="text-base">
                      {stage.title}
                    </CardTitle>
                  </div>
                  <CardDescription className="text-pretty">
                    {stage.description}
                  </CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
        </section>

        <section
          aria-labelledby="explore-heading"
          className="flex min-w-0 flex-col gap-3"
        >
          <header className="flex min-w-0 flex-col gap-1">
            <h2
              id="explore-heading"
              className="text-balance text-lg font-semibold tracking-tight text-foreground"
            >
              Explore Kintsugi Cloud
            </h2>
            <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
              Start with the read-only demo, read the setup guide, compare
              the public WorkflowBench v0 leaderboard, or sign in to the
              operator console.
            </p>
          </header>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle render={<h3 />} className="text-base">
                  Public demo
                </CardTitle>
                <CardDescription className="text-pretty">
                  Inspect seeded failures with sample timelines, diagnoses,
                  patches, and replay reports. Read-only, no session required.
                </CardDescription>
              </CardHeader>
              <CardPanel className="pt-0">
                <Link
                  href="/demo"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Open demo
                </Link>
              </CardPanel>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle render={<h3 />} className="text-base">
                  WorkflowBench v0
                </CardTitle>
                <CardDescription className="text-pretty">
                  Reproducible golden-set leaderboard for the repair pipeline:
                  repair_success, safety, cost, and latency_ms with the exact
                  npm run bench command.
                </CardDescription>
              </CardHeader>
              <CardPanel className="pt-0">
                <Link
                  href="/bench"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Open WorkflowBench v0
                </Link>
              </CardPanel>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle render={<h3 />} className="text-base">
                  Docs and quickstart
                </CardTitle>
                <CardDescription className="text-pretty">
                  Create an n8n API key, onboard an instance, import the Error
                  Workflow, send a test failure, and verify the connection.
                </CardDescription>
              </CardHeader>
              <CardPanel className="pt-0">
                <Link
                  href="/docs"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Read docs
                </Link>
              </CardPanel>
            </Card>
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle render={<h3 />} className="text-base">
                  Sign in
                </CardTitle>
                <CardDescription className="text-pretty">
                  Open the authenticated repair inbox at /app for connected
                  instances, approvals, and audit history.
                </CardDescription>
              </CardHeader>
              <CardPanel className="pt-0">
                <Link
                  href="/login"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Sign in to Kintsugi
                </Link>
              </CardPanel>
            </Card>
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
