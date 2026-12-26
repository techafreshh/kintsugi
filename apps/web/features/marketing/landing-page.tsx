"use client";

import type React from "react";
import { PublicShell } from "@/components/public-shell";
import {
  Badge,
  ButtonLink,
  Card,
  CardContent,
  Icon,
  IconTile,
  Separator,
} from "@/components/techa/reui/kit";

interface RepairStage {
  step: string;
  title: string;
}

const REPAIR_STAGES: readonly RepairStage[] = [
  { step: "01", title: "Detect" },
  { step: "02", title: "Diagnose" },
  { step: "03", title: "Patch" },
  { step: "04", title: "Replay-verify" },
  { step: "05", title: "Approve, publish, roll back" },
  { step: "06", title: "Verify and audit" },
];

const EXPLORE_ITEMS = [
  {
    key: "demo",
    icon: "InboxIcon",
    title: "Public demo",
    href: "/demo",
    cta: "Open demo",
  },
  {
    key: "bench",
    icon: "BarChart3Icon",
    title: "WorkflowBench v0",
    href: "/bench",
    cta: "Open WorkflowBench v0",
  },
  {
    key: "docs",
    icon: "BookOpenIcon",
    title: "Docs and quickstart",
    href: "/docs",
    cta: "Read docs",
  },
  {
    key: "login",
    icon: "LayoutDashboardIcon",
    title: "Sign in",
    href: "/login",
    cta: "Sign in to Kintsugi",
  },
] as const;

const HERO_PIPELINE = [
  {
    label: "Failure captured",
    detail: "HTTP 429 · workflow Alpha Sync",
    icon: "CircleAlertIcon",
    tone: "text-warning",
  },
  {
    label: "Diagnosis accepted",
    detail: "rate_limit · confidence 96%",
    icon: "ActivityIcon",
    tone: "text-info",
  },
  {
    label: "Minimal patch planned",
    detail: "set_retry · HTTP Request",
    icon: "SettingsIcon",
    tone: "text-chart-4",
  },
  {
    label: "Replay assertions passed",
    detail: "5 / 5 · 0 violations",
    icon: "PlayIcon",
    tone: "text-chart-2",
  },
  {
    label: "Approved, published, verified",
    detail: "snapshot saved · MTTR 14 min",
    icon: "ShieldCheckIcon",
    tone: "text-success",
  },
] as const;

function HeroVisual(): React.ReactElement {
  return (
    <div className="relative min-w-0">
      <div className="bg-muted/40 flex min-w-0 flex-col gap-1 rounded-2xl p-1.5">
        <div className="bg-card border-border flex min-w-0 flex-col gap-3 rounded-xl border p-4 shadow-sm">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <IconTile variant="soft" size="sm" className="text-primary">
                <Icon name="ActivityIcon" size={16} />
              </IconTile>
              <div className="flex min-w-0 flex-col">
                <span className="cn-font-heading text-sm font-semibold">
                  Repair pipeline
                </span>
              </div>
            </div>
            <Badge variant="success-light">Verified</Badge>
          </div>
          <Separator />
          <ul className="flex min-w-0 flex-col gap-3">
            {HERO_PIPELINE.map((item, index) => (
              <li key={item.label} className="flex min-w-0 items-start gap-3">
                <span className="flex flex-col items-center self-stretch">
                  <IconTile variant="outline" size="xs" className={item.tone}>
                    <Icon name={item.icon} size={14} />
                  </IconTile>
                  {index < HERO_PIPELINE.length - 1 ? (
                    <span className="bg-border mt-1 w-px flex-1" />
                  ) : null}
                </span>
                <div className="flex min-w-0 flex-col gap-0.5 pb-1">
                  <span className="text-sm font-medium">{item.label}</span>
                  <span className="text-muted-foreground font-mono text-xs">
                    {item.detail}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="grid min-w-0 grid-cols-3 gap-1">
          {[
            { label: "Failures 24h", value: "3" },
            { label: "Replay passed", value: "2 / 3" },
            { label: "MTTR", value: "14 min" },
          ].map((stat) => (
            <div
              key={stat.label}
              className="bg-card border-border flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2.5"
            >
              <span className="text-muted-foreground text-[11px]">
                {stat.label}
              </span>
              <span className="cn-font-heading text-lg font-semibold tabular-nums">
                {stat.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Public `/` landing page adapted from ReUI Hero1 / HowItWorks1 / Card1 / Cta1. */
export function LandingPage(): React.ReactElement {
  return (
    <PublicShell>
      <div className="flex min-w-0 flex-col gap-10">
        <section className="bg-card relative min-w-0 overflow-hidden rounded-2xl border px-6 py-10 sm:px-10 sm:py-14">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,color-mix(in_oklab,var(--primary)_9%,transparent),transparent_55%)]"
          />
          <div className="relative z-10 grid min-w-0 items-center gap-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <div className="flex min-w-0 flex-col gap-5">
              <Badge variant="outline" className="w-fit gap-1.5">
                <span className="bg-success size-1.5 rounded-full" />
                Kintsugi Cloud
              </Badge>
              <h1 className="cn-font-heading text-balance text-3xl leading-tight font-semibold tracking-tight sm:text-4xl lg:text-[2.75rem]">
                Repair production n8n failures with evidence, replay, and an
                audit trail
              </h1>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <ButtonLink href="/demo" variant="default" size="default">
                  Open public demo
                </ButtonLink>
                <ButtonLink href="/docs" variant="outline" size="default">
                  Read the quickstart
                </ButtonLink>
              </div>
            </div>
            <HeroVisual />
          </div>
        </section>

        <section
          aria-labelledby="repair-loop-heading"
          className="flex min-w-0 flex-col gap-5"
        >
          <header className="flex min-w-0 flex-col gap-2">
            <Badge variant="outline" className="w-fit font-mono">
              Pipeline
            </Badge>
            <h2
              id="repair-loop-heading"
              className="cn-font-heading text-balance text-2xl font-semibold tracking-tight"
            >
              The repair loop
            </h2>
          </header>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {REPAIR_STAGES.map((stage) => (
              <Card key={stage.step} className="min-w-0 gap-0 py-0">
                <CardContent className="flex min-w-0 flex-col gap-2 p-4">
                  <div className="flex min-w-0 items-center gap-2">
                    <IconTile variant="soft" size="sm" className="font-mono">
                      <span className="font-mono text-xs font-medium">
                        {stage.step}
                      </span>
                    </IconTile>
                    <h3 className="cn-font-heading text-sm font-medium">
                      {stage.title}
                    </h3>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        <section
          aria-labelledby="explore-heading"
          className="flex min-w-0 flex-col gap-5"
        >
          <header className="flex min-w-0 flex-col gap-2">
            <Badge variant="outline" className="w-fit font-mono">
              Explore
            </Badge>
            <h2
              id="explore-heading"
              className="cn-font-heading text-balance text-2xl font-semibold tracking-tight"
            >
              Explore Kintsugi Cloud
            </h2>
          </header>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {EXPLORE_ITEMS.map((item) => (
              <Card key={item.key} className="min-w-0 gap-0 py-0">
                <CardContent className="flex min-w-0 flex-1 flex-col gap-3 p-4">
                  <IconTile variant="frame" size="sm" className="text-primary">
                    <Icon name={item.icon} size={16} />
                  </IconTile>
                  <div className="flex min-w-0 flex-col gap-1">
                    <h3 className="cn-font-heading text-sm font-medium">
                      {item.title}
                    </h3>
                  </div>
                  <div className="mt-auto pt-1">
                    <ButtonLink
                      href={item.href}
                      variant="outline"
                      size="sm"
                      className="text-sm"
                    >
                      {item.cta}
                    </ButtonLink>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

      </div>
    </PublicShell>
  );
}
