"use client";

import Link from "next/link";
import type React from "react";
import { PublicShell } from "@/components/public-shell";
import { TAlert, TBadge, buttonClass } from "@/components/techa/kit";
import { ArchitectureOverview } from "./architecture-overview";
import { EnvironmentVariables } from "./environment-variables";
import { QuickstartSteps } from "./quickstart-steps";

const DOCS_ANCHORS = [
  { href: "#quickstart", label: "Quickstart" },
  { href: "#architecture", label: "Architecture overview" },
  { href: "#environment-variables", label: "Environment variables" },
] as const;

/**
 * Public `/docs` screen (issue #110, Techa blocks/kit styling): quickstart
 * steps, architecture overview, and environment variable names in serif
 * long-form reading typography.
 */
export function DocsPage(): React.ReactElement {
  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-5">
        <header className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="text-balance text-[24px]/[30px] font-[450] tracking-[-0.02em] text-neutral-900 dark:text-neutral-100 sm:text-[28px]/[34px]">
              Kintsugi Cloud docs
            </h1>
            <TBadge variant="outline" className="font-mono">
              Quickstart
            </TBadge>
          </div>
          <p className="max-w-2xl text-pretty text-[14px]/[20px] text-neutral-900/66 dark:text-neutral-100/66">
            Connect an n8n instance to Kintsugi Cloud, route failed executions
            into the repair pipeline, and confirm the connection end to end.
            Steps 2 and 5 link to the matching surface in the operator console.
          </p>
        </header>

        <TAlert variant="info" title="Self-serve quickstart">
          <p className="text-pretty">
            You need an n8n instance and an API key, then access to the
            authenticated console at{" "}
            <Link
              href="/login"
              className="rounded-[var(--rb-r-sm,6px)] font-[450] text-neutral-900 underline decoration-1 underline-offset-4 outline-none hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rb-accent,var(--primary))] dark:text-neutral-100"
            >
              /login
            </Link>
            . The public demo stays available without a session.
          </p>
        </TAlert>

        <div className="grid min-w-0 gap-5 md:grid-cols-[12rem_minmax(0,1fr)]">
          <nav
            aria-label="Docs sections"
            className="flex min-w-0 flex-wrap items-start gap-1 md:sticky md:top-20 md:flex-col md:self-start"
          >
            {DOCS_ANCHORS.map((anchor) => (
              <a
                key={anchor.href}
                href={anchor.href}
                className={buttonClass("ghost", "sm", "w-fit justify-start")}
              >
                {anchor.label}
              </a>
            ))}
          </nav>

          <article className="flex max-w-3xl min-w-0 flex-col gap-8 font-serif text-[15px] leading-7 text-neutral-900 dark:text-neutral-100">
            <QuickstartSteps />
            <ArchitectureOverview />
            <EnvironmentVariables />
          </article>
        </div>
      </div>
    </PublicShell>
  );
}
