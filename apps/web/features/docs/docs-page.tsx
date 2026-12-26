"use client";

import Link from "next/link";
import type React from "react";
import { PublicShell } from "@/components/public-shell";
import {
  Badge,
  Callout,
  PageHeader,
  buttonClass,
} from "@/components/techa/reui/kit";
import { ArchitectureOverview } from "./architecture-overview";
import { EnvironmentVariables } from "./environment-variables";
import { QuickstartSteps } from "./quickstart-steps";

const DOCS_ANCHORS = [
  { href: "#quickstart", label: "Quickstart" },
  { href: "#architecture", label: "Architecture overview" },
  { href: "#environment-variables", label: "Environment variables" },
] as const;

/**
 * Public `/docs` screen adapted from ReUI marketing cards: quickstart steps,
 * architecture overview, and environment variable names in a clean reading
 * layout.
 */
export function DocsPage(): React.ReactElement {
  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-5">
        <PageHeader
          title="Kintsugi Cloud docs"
          description="Connect an n8n instance to Kintsugi Cloud, route failed executions into the repair pipeline, and confirm the connection end to end. Steps 2 and 5 link to the matching surface in the operator console."
          badge={
            <Badge variant="outline" className="font-mono">
              Quickstart
            </Badge>
          }
        />

        <Callout variant="info" title="Self-serve quickstart">
          <p className="text-pretty">
            You need an n8n instance and an API key, then access to the
            authenticated console at{" "}
            <Link
              href="/login"
              className="font-medium underline underline-offset-4"
            >
              /login
            </Link>
            . The public demo stays available without a session.
          </p>
        </Callout>

        <div className="grid min-w-0 gap-5 md:grid-cols-[12rem_minmax(0,1fr)]">
          <nav
            aria-label="Docs sections"
            className="flex min-w-0 flex-wrap items-start gap-1 md:sticky md:top-20 md:flex-col md:self-start"
          >
            {DOCS_ANCHORS.map((anchor) => (
              <a
                key={anchor.href}
                href={anchor.href}
                className={buttonClass("ghost", "default", "w-fit justify-start")}
              >
                {anchor.label}
              </a>
            ))}
          </nav>

          <article className="flex max-w-3xl min-w-0 flex-col gap-8 text-sm leading-6">
            <QuickstartSteps />
            <ArchitectureOverview />
            <EnvironmentVariables />
          </article>
        </div>
      </div>
    </PublicShell>
  );
}
