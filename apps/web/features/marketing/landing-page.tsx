"use client";

import Link from "next/link";
import type React from "react";
import HeroSection43 from "@/components/techa/blocks/hero-section/HeroSection43";
import HowItWorks6 from "@/components/techa/blocks/how-it-works/HowItWorks6";
import Features9 from "@/components/techa/blocks/features/Features9";
import Cta6 from "@/components/techa/blocks/cta/Cta6";
import { PublicShell } from "@/components/public-shell";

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

const EXPLORE_ITEMS = [
  {
    key: "demo",
    title: "Public demo",
    description:
      "Inspect seeded failures with sample timelines, diagnoses, patches, and replay reports. Read-only, no session required.",
    href: "/demo",
    cta: "Open demo",
  },
  {
    key: "bench",
    title: "WorkflowBench v0",
    description:
      "Reproducible golden-set leaderboard for the repair pipeline: repair_success, safety, cost, and latency_ms with the exact npm run bench command.",
    href: "/bench",
    cta: "Open WorkflowBench v0",
  },
  {
    key: "docs",
    title: "Docs and quickstart",
    description:
      "Create an n8n API key, onboard an instance, import the Error Workflow, send a test failure, and verify the connection.",
    href: "/docs",
    cta: "Read docs",
  },
  {
    key: "login",
    title: "Sign in",
    description:
      "Open the authenticated repair inbox at /app for connected instances, approvals, and audit history.",
    href: "/login",
    cta: "Sign in to Kintsugi",
  },
] as const;

/** Public `/` landing page (Teccha blocks): Kintsugi Cloud positioning and public entry links. */
export function LandingPage(): React.ReactElement {
  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-8">
        <HeroSection43
          badge="Kintsugi Cloud"
          title="Repair production n8n failures with evidence, replay, and an audit trail"
          description="Kintsugi Cloud captures failures from your n8n Error Workflow, diagnoses the root cause, proposes a minimal patch, verifies the fix by replay, and gates risky changes through human approval before publishing and verifying recovery."
          primaryHref="/demo"
          primaryLabel="Open public demo"
          secondaryHref="/docs"
          secondaryLabel="Read the quickstart"
        />

        <p className="text-pretty text-[12px]/[18px] text-neutral-900/66 dark:text-neutral-100/66">
          Also linked from the public navigation:{" "}
          <Link
            href="/bench"
            className="rounded-[var(--rb-r-sm,6px)] font-[450] text-neutral-900 underline decoration-1 underline-offset-4 outline-none hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100"
          >
            Benchmark
          </Link>{" "}
          and{" "}
          <Link
            href="/login"
            className="rounded-[var(--rb-r-sm,6px)] font-[450] text-neutral-900 underline decoration-1 underline-offset-4 outline-none hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100"
          >
            Sign in
          </Link>
          .
        </p>

        <HowItWorks6
          headingId="repair-loop-heading"
          heading="The repair loop"
          description="Every stage is observable from the operator console, and every automated decision is recorded."
          steps={REPAIR_STAGES.map((stage) => ({
            key: stage.step,
            label: stage.step,
            title: stage.title,
            description: stage.description,
          }))}
        />

        <Features9
          headingId="explore-heading"
          heading="Explore Kintsugi Cloud"
          description="Start with the read-only demo, read the setup guide, compare the public WorkflowBench v0 leaderboard, or sign in to the operator console."
          items={[...EXPLORE_ITEMS]}
        />

        <Cta6
          title="Every break becomes a golden seam."
          description="Connect an n8n instance, install the Error Workflow once, and let Kintsugi diagnose, patch, replay-verify, and gate every repair with a human decision and an audit trail."
          primaryHref="/demo"
          primaryLabel="Start in the demo"
          secondaryHref="/bench"
          secondaryLabel="Explore WorkflowBench v0"
        />
      </div>
    </PublicShell>
  );
}
