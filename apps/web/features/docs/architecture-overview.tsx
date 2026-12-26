import type React from "react";
import Bento16 from "@/components/techa/blocks/bento/Bento16";

interface ArchitectureStage {
  stage: string;
  title: string;
  description: string;
}

const ARCHITECTURE_STAGES: readonly ArchitectureStage[] = [
  {
    stage: "intake",
    title: "Error hook intake",
    description:
      "Each n8n workflow's Error Workflow posts failed executions to a public per-instance hook. Kintsugi checks the shared secret, applies payload and rate limits, claims the execution idempotently, stores the raw artifact, and enqueues a durable capture job.",
  },
  {
    stage: "capture",
    title: "Redacted capture and timeline",
    description:
      "The worker loads the tenant-scoped failure, fetches execution data and the workflow through the instance's decrypted n8n client, drops credentials and secrets, and writes redacted tenant-prefixed artifacts plus a node timeline.",
  },
  {
    stage: "diagnosis",
    title: "Rules before LLM",
    description:
      "Deterministic rules classify common HTTP, schema, expression, data, and node-type failures with exact evidence pointers. Only inconclusive cases reach the optional LLM stage, which validates a strict schema and resolves evidence before a diagnosis is accepted.",
  },
  {
    stage: "patch",
    title: "Minimal patch planning",
    description:
      "Planners derive allowlisted operations over the affected nodes only, validate the exact diff and scope, assign a risk level, and refuse unsafe classes such as credentials or destructive external changes.",
  },
  {
    stage: "replay",
    title: "Replay verification",
    description:
      "The replay strategy runs the patched workflow either in the customer-side isolated runner or an n8n evaluation test-run, with cassette-backed mock HTTP, five standard assertions, and unmatched-request violations captured in the report.",
  },
  {
    stage: "approval",
    title: "Approval, publish, and rollback",
    description:
      "Approval requires a passed replay, persists a redacted snapshot before any n8n write, and publishes through n8n with conflict handling. Rollback restores the snapshot version; post-publish verification polls for recovery and records MTTR.",
  },
  {
    stage: "audit",
    title: "Audit chain and tenant isolation",
    description:
      "Every transition and publish decision appends a hash-chained audit event under the tenant's Postgres RLS scope, so operators can list and verify the chain for each workspace.",
  },
];

/** Docs architecture overview (Teacha blocks `Bento16`): capture → diagnose → patch → replay → publish → audit. */
export function ArchitectureOverview(): React.ReactElement {
  return (
    <section
      id="architecture"
      aria-labelledby="architecture-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <h2
          id="architecture-heading"
          className="text-balance font-serif text-[20px]/[26px] font-[450] tracking-[-0.015em] text-neutral-900 dark:text-neutral-100"
        >
          Architecture overview
        </h2>
        <p className="max-w-2xl text-pretty font-serif text-[14px]/[22px] text-neutral-900/66 dark:text-neutral-100/66">
          Kintsugi Cloud is a hosted Postgres-backed control plane with a
          Next.js operator console, a durable background worker, and an
          optional customer-side replay runner. The pipeline keeps each stage
          evidence-backed and reversible.
        </p>
      </header>

      <Bento16
        stages={ARCHITECTURE_STAGES.map((stage) => ({
          key: stage.stage,
          stage: stage.stage,
          title: stage.title,
          description: stage.description,
        }))}
      />
    </section>
  );
}
