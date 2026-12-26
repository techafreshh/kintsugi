import type React from "react";
import {
  Badge,
  Card,
  CardContent,
  IconTile,
} from "@/components/techa/reui/kit";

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

/** Docs architecture overview: capture → diagnose → patch → replay → publish → audit. */
export function ArchitectureOverview(): React.ReactElement {
  return (
    <section
      id="architecture"
      aria-labelledby="architecture-heading"
      className="flex min-w-0 scroll-mt-6 flex-col gap-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <Badge variant="outline" className="w-fit font-mono">
          Architecture
        </Badge>
        <h2
          id="architecture-heading"
          className="cn-font-heading text-balance text-xl font-semibold tracking-tight"
        >
          Architecture overview
        </h2>
        <p className="text-muted-foreground max-w-2xl text-pretty text-sm">
          Kintsugi Cloud is a hosted Postgres-backed control plane with a
          Next.js operator console, a durable background worker, and an
          optional customer-side replay runner. The pipeline keeps each stage
          evidence-backed and reversible.
        </p>
      </header>

      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {ARCHITECTURE_STAGES.map((stage) => (
          <Card key={stage.stage} className="min-w-0 gap-0 py-0">
            <CardContent className="flex min-w-0 flex-col gap-2 p-4">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <IconTile variant="outline" size="xs" className="text-primary">
                  <span className="font-mono text-[10px]">→</span>
                </IconTile>
                <Badge variant="secondary" className="font-mono">
                  {stage.stage}
                </Badge>
                <h3 className="cn-font-heading text-sm font-medium">
                  {stage.title}
                </h3>
              </div>
              <p className="text-muted-foreground text-pretty text-xs">
                {stage.description}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
