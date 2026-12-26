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
    description: "Error Workflow posts failed executions to a per-instance hook.",
  },
  {
    stage: "capture",
    title: "Redacted capture and timeline",
    description: "Worker fetches execution and workflow, redacts secrets, stores artifacts and timeline.",
  },
  {
    stage: "diagnosis",
    title: "Rules before LLM",
    description: "Deterministic rules first; inconclusive cases use the optional LLM stage.",
  },
  {
    stage: "patch",
    title: "Minimal patch planning",
    description: "Allowlisted ops over affected nodes, validated and risk-labeled.",
  },
  {
    stage: "replay",
    title: "Replay verification",
    description: "Isolated runner or n8n test-run against cassette mocks.",
  },
  {
    stage: "approval",
    title: "Approval, publish, and rollback",
    description: "Approval, pre-publish snapshot, publish, rollback, and MTTR verification.",
  },
  {
    stage: "audit",
    title: "Audit chain and tenant isolation",
    description: "Hash-chained events under tenant RLS.",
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
