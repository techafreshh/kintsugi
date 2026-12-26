# UI library ledger

Project UI stack for the v2 web app (`apps/web`): Next.js 16 App Router +
React 19 + Tailwind CSS v4. The interactive UI is built from **ReUI Pro
blocks** (`@techa/reui-blocks`), vendored as editable source under
`apps/web/components/techa/reui-blocks/` and adapted into Kintsugi components
under `apps/web/components/techa/reui/`.

## Tailwind CSS v4

- Installed: `tailwindcss@^4.3.5`, `@tailwindcss/postcss@^4.3.5` in
  `apps/web/package.json`; PostCSS plugin in `apps/web/postcss.config.mjs`;
  `@import "tailwindcss"` in `apps/web/app/globals.css`; `tw-animate-css`
  supplies the ReUI enter/exit animation utilities.
- Theme: **ReUI nova light + dark**. Semantic tokens from ReUI nova are mapped
  in `apps/web/app/globals.css` under `:root` (light) and `.dark` (dark), with
  `next-themes` (class strategy, default dark, `@custom-variant dark`) driving
  the class on `<html>`. The token bridge covers `--background`, `--foreground`,
  `--card`, `--primary`, `--muted`, `--border`, `--input`, `--ring`,
  `--destructive`, `--success`, `--warning`, `--info`, `--invert`, `--focus`,
  `--chart-1..5`, `--sidebar-*`, `--code*`, and `--radius` scale.
- ReUI's `shared/` primitives (Base UI based) stay under
  `apps/web/components/techa/reui-blocks/shared/`; relative
  `../shared/...` imports are preserved. The 4 MB precompiled
  `reui-nova.css` is not shipped; Tailwind compiles the classes used by the
  vendored primitives against the nova token set in `globals.css`.

## ReUI blocks (@techa/reui-blocks, chosen 2026-12-26)

- Why: the previous coss/shadcn-family primitives and the first Techa UI
  (`@techa/app-ui` + `@techa/blocks`) pass were replaced screen-by-screen with
  ReUI Pro blocks for a premium, smooth nova light + dark interface.
- Vendoring command shape:
  `npx --yes --registry=https://npm.techa.pro @techa/cli add <Category>/<Name> --lib reui --dir apps/web/components/techa`
  (components plus transitive `shared/` helpers).
- Vendored blocks (source files under
  `apps/web/components/techa/reui-blocks/`):
  - Shell: `application/app-shell/AppShell2`
  - Overview: `application/dashboard/Dashboard1`
  - Auth: `application/auth/Auth4` (login), `application/auth/Auth1` (signup)
  - Instances: `application/wizard/Wizard1`, `application/dialog/Dialog2`
  - Failure detail: `application/timeline/Timeline1`,
    `ai-agents/agent-activity/AgentActivity1`, `application/list/List5`
  - Approvals: `application/dialog/Dialog2`
  - Settings: `application/settings/Settings3`, `application/settings/Settings2`
  - Reports/bench: `application/stats/Stats1`, `chart/bar-chart/Chart9`
  - Failures list/audit/reports tables: `data-grid/filtering/DataGridFiltering1`
  - Public: `application/navbar/Navbar1`, `marketing/hero/Hero1`,
    `marketing/how-it-works/HowItWorks1`, `marketing/cta/Cta1`,
    `application/card/Card1`
  - States: `application/empty-state/EmptyState1`,
    `application/empty-state/EmptyState2`
- Adapted components (`apps/web/components/techa/reui/`):
  - `kit.tsx` wraps the vendored ReUI shared primitives (`Button`, `Badge`,
    `Card`, `Frame`, `Input`, `Textarea`, `Select`, `Field`, `InputGroup`,
    `Checkbox`, `Switch`, `Dialog`, `Sheet`, `Tabs`, `DropdownMenu`, `Tooltip`,
    `Popover`, `Calendar`, `Item`, `Empty`, `Skeleton`, `Spinner`, `Avatar`,
    `Breadcrumb`, `Kbd`, `Progress`, `Collapsible`, `Chart`,
    `Timeline`, `Stepper`, `IconTile`, `IconPlaceholder`) and adds `Panel`,
    `EmptyState`, `Callout`, `DataTable`, `SelectField`, `ButtonLink`,
    `PageHeader`, and `buttonClass` helpers.
  - `theme-provider.tsx` / `theme-toggle.tsx` provide the `next-themes` light +
    dark switch; `confirm-dialog.tsx` adapts `Dialog2`;
    `auth-login.tsx` adapts `Auth4`; `auth-signup.tsx` adapts `Auth1`.
  - Every screen imports ReUI primitives from `@/components/techa/reui/kit`;
    raw `<input>`, `<select>`, and `<textarea>` controls are not used.
- Installed peer dependencies (`apps/web/package.json`): `@base-ui/react`,
  `@hugeicons/react`, `class-variance-authority`, `cn`, `@tanstack/react-table`,
  `@tanstack/react-virtual`, `recharts`, `date-fns`, `react-day-picker`,
  `sonner`, `motion`, `next-themes`, `tw-animate-css`.
- Removed: `apps/web/components/ui/` coss primitives, the previous
  `apps/web/components/techa/app-ui/` + `blocks/` vendor tree, and
  `apps/web/components/techa/kit.tsx`. Keep `components/techa/reui-blocks/shared/`
  and its relative `../shared/...` layout intact.
- Licensing: Techa components are extracts of ReUI Pro for evaluation and the
  operator's own products only; confirm license coverage before adapting them
  into a customer repository.
- Issues carried into this ledger: issue #105/#417 failure detail evidence and
  approvals review (`DiagnosisCard`, `PatchDiffBody`), issue #106/#477
  approvals queue (`dialog`, `scroll-area`, owner-role and passed latest replay gating,
  selected-row deep link selection), issue #107 instances (`dialog`, Error Workflow installer,
  issue #476 persistent controls), issue #108 audit (`table`, `/app/audit`),
  issue #109 public demo (`/demo`), issue #110 landing/docs/marketing (`/`, `/docs`, `/bench`),
  issue #111 reports (`table`, `card`, `/app/reports`), issue #117 WorkflowBench (no new
  installs in that pass), issue #121 14px button labels (`text-sm`),
  issue #344/#372 failure detail trace/artifacts (`card`, `badge`, and `button`,
  replay-log artifact links), issue #345 replay control (`select`, `button`,
  `alert`), issue #351 settings screen, issue #412 overview (`/app`, `select`,
  `table`), issue #413 recurrence, issue #428 approvals deep-link selected-row selection,
  issue #351 and the ReUI migration (2026-12-26).


- Feature UI notes carried into ReUI:
  - issue #501: reused `Button`, `Callout`, `Card`, and `Badge` ReUI primitives
    for the failure detail `Dismiss` control wired to
    `POST /api/failures/:id/dismiss` with pending/inline feedback states and
    adjacent muted disabled reasons.
  - issue #503: reused `Badge` and `Link` presentation on `/instances` and
    `/app/instances` for the Last event status and failure link accessible name
    through the shared PRD §7.8 failure-status vocabulary (`patch_ready`).
  - issue #511: reused `Badge` on `/app/approvals`, `/app/failures/[id]`, and
    `/demo` for patch lifecycle statuses via `patch-status.ts` (`patch_ready`,
    `awaiting_approval`, distinct `rejected`/`sent_back` semantics).
  - issue #506: reused `Button` and `Callout` (`alert`) on the
    `/app/failures/[id]` dismiss control while moving dismiss availability to
    the shared failure lifecycle contract.
  - issue #517: reused `Badge` for the shared failure-detail and approvals patch
    validation section (`Valid`/`Invalid` status badge, passed/failed check
    badges, `N/N checks passed` mono count, and muted/destructive reason/error
    text).
  - issue #520: reused `Card`, `Badge`, `Button`, `Callout`, and `Dialog` on
    `/app/approvals` to drop the duplicate Reject queue action so each
    awaiting-decision row exposes one Send back control.

## History (pre-ReUI primitives, kept for traceability)

- issue #121: the vendored button base label was pinned to `text-sm` (14px) at
  mobile widths; the ReUI kit and auth buttons preserve 14px labels.
- issue #84: initial Tailwind v4 + `@coss` primitives (`button`, `card`,
  `badge`, `skeleton`, `alert`, `input`, `select`, `table`, `tabs`,
  `segmented-control`, `dialog`, `scroll-area`); `@ui-sdk` was never installed.
  `components.json` registries (`@coss`, `@efferd`, `@beui`) remain recorded for
  reference; ReUI is the active UI source.
- issue #344/#345/#372/#417/#428: failure detail trace, replay control,
  replay-log artifact links, approvals review, and approvals deep-link
  selection contracts are covered by the shared ReUI components listed above.
- Issues #103 auth shell; #104 failures list; #105 failure detail; #106
  approvals queue; #107 instances; #108 audit; #109 public demo; #110 public
  landing/docs/marketing — no new installs; #111 reports; #117 WorkflowBench —
  no new installs.

## Issue cross-references

issue #105, issue #106, issue #107, issue #108, issue #109, issue #110,
issue #111, issue #117, issue #121, issue #344, issue #345, issue #351,
issue #372, issue #412, issue #413, issue #417, issue #428, issue #476,
issue #477.
