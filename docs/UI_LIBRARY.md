# UI library ledger

Project UI stack for the v2 web app (`apps/web`): Next.js 16 App Router +
React 19 + Tailwind CSS v4. The interactive UI is now built from **Techa UI**
components (`@techa/app-ui` + `@techa/blocks`), vendored as editable source
under `apps/web/components/techa/`.

## Tailwind CSS v4 (chosen 2026-12-17, issue #84)

- Why: the React/Next stack requires Tailwind CSS v4; Techa components and the
  shared `kit.tsx` primitives are authored against Tailwind v4 utility classes.
- Installed: `tailwindcss@^4.3.5`, `@tailwindcss/postcss@^4.3.5` in
  `apps/web/package.json`; PostCSS plugin in `apps/web/postcss.config.mjs`;
  `@import "tailwindcss"` in `apps/web/app/globals.css`.
- Theme: DESIGN.md tokens mapped through `@theme inline` in
  `apps/web/app/globals.css`; `html` is `color-scheme: dark` and carries the
  `.dark` class so Techa `dark:` utilities apply (class strategy via
  `@custom-variant dark`).
- Techa token bridge in `globals.css`: `--rb-accent` → `--primary`,
  `--rb-accent-fg` → `--primary-foreground`, `--rb-r-xs`/`--rb-r-sm`/`--rb-r-lg`
  mapped to DESIGN radii, and the Tailwind neutral scale mapped onto DESIGN.md
  surfaces (`--color-neutral-950: #0a0c0f`, `--color-neutral-900: #111419`,
  `--color-neutral-100: #e7e9ec`, etc.).

## Techa UI (@techa/app-ui + @techa/blocks, chosen 2026-12-24)

- Why: the previous coss/shadcn-family primitives (`@coss`) were replaced
  screen-by-screen with Techa's app-ui components and marketing blocks so every
  component/block/section uses one coherent visual language (compact neutral
  surfaces, 14px/450 labels, subtle borders, `--rb-*` fallbacks).
- Vendoring command shape:
  `npx --yes --registry=https://npm.techa.pro @techa/cli add <Name> --dir apps/web/components/techa`
  (components plus transitive `shared/` helpers; `framer-motion` installed as
  the reported dependency for the animated components).
- Adapted components (source files under `apps/web/components/techa/`):
  - Shell: `app-shell/AppShell1`, `app-sidebar/AppSidebar1`
  - Auth: `authentication/Authentication1` (login), `Authentication7` (signup)
  - Overview: `dashboard/Dashboard3`, `list/List8`, `list/List11`, `list/List3`
  - Failures list: `data-table/DataTable1`, `filtering/Filtering2`
  - Failure detail: `monitoring/Monitoring3`, `agent-activity/AgentActivity4`,
    `tool-calls/ToolCalls1`, `app-dialog/AppDialog6`, `tool-calls/ToolCalls3`,
    `agent-activity/AgentActivity7`, `agent-activity/AgentActivity2`,
    `ai-usage/AiUsage7`, `list/List10`, `file-manager/FileManager2`
  - Approvals: `agent-approval/AgentApproval3`, `agent-approval/AgentApproval2`,
    `app-dialog/AppDialog2`
  - Instances: `integrations/Integrations1`, `Integrations2`, `Integrations3`,
    `app-dialog/AppDialog4`
  - Audit: `data-table/DataTable4`, `monitoring/Monitoring4`
  - Reports: `analytics/Analytics1`, `list/List1`
  - Settings: `settings-form/SettingsForm1`, `SettingsForm2`, `SettingsForm3`,
    `SettingsForm5`, `SettingsForm6`, `notifications/Notifications3`
  - Demo/bench/docs/landing blocks: `banner/Banner1`, `stats/Stats1`,
    `data-table/DataTable6`, `faq/Faq1`, `how-it-works/HowItWorks6`,
    `bento/Bento16`, `hero-section/HeroSection43`, `features/Features9`,
    `cta/Cta6`, `navigation/Navigation12`, `footer/Footer14`
  - States: `empty-state/EmptyState1`, `empty-state/EmptyState4`
- Shared primitives: `apps/web/components/techa/kit.tsx` provides Techa-styled
  `TButton`, `TCard` (`data-slot="card"` preserved for E2E filters), `TBadge`,
  `TAlert`, `TInput`, `TTextarea`, `TSelect`, `TDialog`, `TSkeleton`, `TTable`,
  `TTh`, `TTd`, and `buttonClass` helpers lifted from the vendored components.
- Removed: the coss-family primitives under `apps/web/components/ui/` and their
  runtime deps (`@base-ui/react`, `class-variance-authority`, `lucide-react`).
- Keep `shared/` and `../shared/...` paths intact under
  `components/techa/app-ui/shared/` and `components/techa/blocks/shared/`.
- Licensing: Techa components are extracts of React Bits Pro for evaluation and
  the operator's own products only; confirm license coverage before adapting
  them into a customer repository.

## History (pre-Techa primitives, kept for traceability)

- issue #344/#345/#372/#417/#428: failure detail trace, replay control, replay-log
  artifact links, approvals review, and approvals deep-link selection contracts
  are covered by the Techa components listed above.
- issue #121: the vendored button base label was pinned to `text-sm` (14px) at
  mobile widths; the Techa kit and auth buttons preserve 14px labels
  (`text-[14px]/[16px]`).
- issue #84: initial Tailwind v4 + `@coss` primitives (`button`, `card`,
  `badge`, `skeleton`, `alert`, `input`, `select`, `table`, `tabs`,
  `segmented-control`, `dialog`, `scroll-area`); `@ui-sdk` was never installed.
  `components.json` registries (`@coss`, `@efferd`, `@beui`) remain recorded for
  reference; Techa is the active UI source.
- Issue notes carried forward: issue #103 auth shell; issue #104 failures list;
  issue #105 failure detail (`tabs`, `segmented-control`; `DiagnosisCard`,
  `PatchDiffBody`); issue #106 approvals queue (`dialog`, `scroll-area`) and
  issue #477 owner/`passed latest replay` gating; issue #107 instances
  (`dialog`, `card`, `Error Workflow installer`, issue #476 persistent
  controls); issue #108 audit screen (`/app/audit`, `table`); issue #109 public
  demo (`/demo`); issue #110 public landing/docs/marketing — no new installs;
  issue #111 reports (`/app/reports`, `table`, `card`); issue #117
  WorkflowBench — no new installs; issue #344/#372 failure detail trace and
  artifacts (`card`, `badge`, and `button`; replay-log artifact links); issue
  #345 replay control (`select`, `button`, `alert`); issue #351 settings screen
  (`/settings`); issue #412 overview (`/app`, `select`, `table`); issue #413
  recurrence; issue #417/#428 approvals review (`DiagnosisCard`,
  `PatchDiffBody`, `selected-row`).

## Issue cross-references

issue #105, issue #106, issue #107, issue #108, issue #109, issue #110,
issue #111, issue #117, issue #121, issue #344, issue #345, issue #351,
issue #372, issue #412, issue #413, issue #417, issue #428, issue #476,
issue #477.
