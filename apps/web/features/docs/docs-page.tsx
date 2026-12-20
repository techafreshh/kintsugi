import Link from "next/link";
import type React from "react";
import { PublicShell } from "@/components/public-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ArchitectureOverview } from "./architecture-overview";
import { EnvironmentVariables } from "./environment-variables";
import { QuickstartSteps } from "./quickstart-steps";

const DOCS_ANCHORS = [
  { href: "#quickstart", label: "Quickstart" },
  { href: "#architecture", label: "Architecture overview" },
  { href: "#environment-variables", label: "Environment variables" },
] as const;

/**
 * Public `/docs` screen (issue #110): quickstart steps, architecture overview,
 * and environment variable names in serif long-form reading typography.
 */
export function DocsPage(): React.ReactElement {
  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-5">
        <header className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-balance text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              Kintsugi Cloud docs
            </h1>
            <Badge variant="outline" size="sm" className="font-mono">
              Quickstart
            </Badge>
          </div>
          <p className="max-w-2xl text-pretty text-sm text-muted-foreground">
            Connect an n8n instance to Kintsugi Cloud, route failed executions
            into the repair pipeline, and confirm the connection end to end.
            Steps 2 and 5 link to the matching surface in the operator console.
          </p>
        </header>

        <Alert variant="info" className="min-w-0">
          <AlertTitle>Self-serve quickstart</AlertTitle>
          <AlertDescription>
            <p className="text-pretty">
              You need an n8n instance and an API key, then access to the
              authenticated console at{" "}
              <Link
                href="/login"
                className="rounded-sm font-medium text-foreground underline decoration-muted-foreground underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                /login
              </Link>
              . The public demo stays available without a session.
            </p>
          </AlertDescription>
        </Alert>

        <div className="grid min-w-0 gap-5 md:grid-cols-[12rem_minmax(0,1fr)]">
          <nav
            aria-label="Docs sections"
            className="flex min-w-0 flex-wrap items-start gap-1 md:sticky md:top-5 md:flex-col md:self-start"
          >
            {DOCS_ANCHORS.map((anchor) => (
              <a
                key={anchor.href}
                href={anchor.href}
                className="inline-flex min-h-8 items-center rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground outline-none transition-colors motion-safe:duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
              >
                {anchor.label}
              </a>
            ))}
          </nav>

          <article className="flex min-w-0 max-w-3xl flex-col gap-8 font-serif text-[15px] leading-7 text-foreground">
            <QuickstartSteps />
            <ArchitectureOverview />
            <EnvironmentVariables />
          </article>
        </div>
      </div>
    </PublicShell>
  );
}
