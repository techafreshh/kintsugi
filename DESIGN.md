# DESIGN.md — Kintsugi visual brief

Source of truth for the Kintsugi web UI (v2). Read this before any UI change;
it is derived from the product's repair-operator workflow, never from an
external brand. `apps/web/app/globals.css` mirrors these tokens.

## Visual direction

- **Light + dark, precise, technical.** An operator's control room built on
  ReUI's nova theme: quiet neutral surfaces, thin borders, compact data, and a
  light/dark switch (`next-themes`, `.dark` class strategy, default dark).
- **Inbox-first.** The landing surface is the failure inbox. A failure that
  needs a human is the first thing on screen; everything else is supporting.
- **No brand accent.** There is no brand hue. Color appears only to carry
  semantics: error, success, warning, info. Interactive emphasis uses neutral
  foreground-on-background inversion.
- **Dense but legible.** 13–14px UI text, 4px spacing grid, tight card padding.
  Execution data — IDs, counts, payloads, timestamps, JSON — always monospace.
- **Calm surfaces.** Borders do the separating; subtle depth comes from ReUI
  frame/card rings. Avoid heavy shadows and decorative glows.

## Color tokens (ReUI nova light + dark)

The active tokens live in `apps/web/app/globals.css` under `:root` (light) and
`.dark` (dark), mapped into Tailwind v4 with `@theme inline`:

| Token | Light | Dark |
|---|---|---|
| `--background` | `oklch(100% 0 0)` | `oklch(14.5% 0 0)` |
| `--foreground` | `oklch(14.5% 0 0)` | `oklch(98.5% 0 0)` |
| `--card` | `oklch(100% 0 0)` | `oklch(20.5% 0 0)` |
| `--card-foreground` | `oklch(14.5% 0 0)` | `oklch(98.5% 0 0)` |
| `--popover` | `oklch(100% 0 0)` | `oklch(26.9% 0 0)` |
| `--popover-foreground` | `oklch(14.5% 0 0)` | `oklch(98.5% 0 0)` |
| `--primary` | `oklch(20.5% 0 0)` | `oklch(92.2% 0 0)` |
| `--primary-foreground` | `oklch(98.5% 0 0)` | `oklch(20.5% 0 0)` |
| `--secondary` | `oklch(97% 0 0)` | `oklch(26.9% 0 0)` |
| `--secondary-foreground` | `oklch(20.5% 0 0)` | `oklch(98.5% 0 0)` |
| `--muted` | `oklch(97% 0 0)` | `oklch(26.9% 0 0)` |
| `--muted-foreground` | `oklch(55.6% 0 0)` | `oklch(70.8% 0 0)` |
| `--accent` | `oklch(97% 0 0)` | `oklch(37.1% 0 0)` |
| `--accent-foreground` | `oklch(20.5% 0 0)` | `oklch(98.5% 0 0)` |
| `--border` | `oklch(92.2% 0 0)` | `oklch(100% 0 0 / 0.1)` |
| `--input` | `oklch(92.2% 0 0)` | `oklch(100% 0 0 / 0.15)` |
| `--ring` | `oklch(70.8% 0 0)` | `oklch(55.6% 0 0)` |
| `--destructive` | `oklch(57.7% 0.245 27.325)` | `oklch(70.4% 0.191 22.216)` |
| `--destructive-foreground` | `oklch(44.4% 0.177 26.899)` | `oklch(57.7% 0.245 27.325)` |
| `--success` | `oklch(69.6% 0.17 162.48)` | `oklch(69.6% 0.17 162.48)` |
| `--success-foreground` | `oklch(37.8% 0.077 168.94)` | `oklch(59.6% 0.145 163.225)` |
| `--warning` | `oklch(79.5% 0.184 86.047)` | `oklch(79.5% 0.184 86.047)` |
| `--warning-foreground` | `oklch(42.1% 0.095 57.708)` | `oklch(68.1% 0.162 75.834)` |
| `--info` | `oklch(60.6% 0.25 292.717)` | `oklch(60.6% 0.25 292.717)` |
| `--info-foreground` | `oklch(38% 0.189 293.745)` | `oklch(54.1% 0.281 293.009)` |

Additional ReUI nova tokens: `--chart-1..5`, `--sidebar`,
`--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`,
`--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-border`,
`--sidebar-ring`, `--invert`, `--focus`, `--code*`. Radii derive from
`--radius: 0.625rem` (`sm` = radius×0.6, `md` = radius×0.8, `lg` = radius,
`xl` = radius×1.4). The former dark-only palette (`#0a0c0f` background,
`#e7e9ec` foreground, `--radius: 0.5rem`) is kept in history for traceability
only.

## Typography

- **UI sans stack:** `ui-sans-serif, system-ui, -apple-system, "Segoe UI",
  Roboto, "Helvetica Neue", Arial, sans-serif`. No web-font downloads.
- **Serif stack (optional long-form reading):** `ui-serif, Georgia, Cambria,
  "Times New Roman", Times, serif` via `--font-serif`; `/docs` uses the ReUI
  sans reading layout with mono identifiers.
- **Mono stack:** `ui-monospace, SFMono-Regular, Menlo, Consolas,
  "Liberation Mono", monospace` for execution data, IDs, counts, JSON, logs.
- Scale: page title 24px desktop / 20px mobile semibold, `text-balance`;
  section/card title 16px medium; body 13–14px; labels/badges 11–12px.
- Numeric KPI values and table columns use `tabular-nums`.
- Use the ellipsis character `…` in loading copy ("Loading…").

## Layout and spacing

- 4px spacing grid: Tailwind's default `--spacing` (4px) is the only rhythm.
  Common steps: 4 / 8 / 12 / 16 / 24 / 32px.
- Max content width `1400px`, centered. The authenticated shell uses a ReUI
  collapsible sidebar (`260px` floating rail, icon collapse on desktop, sheet
  on mobile) with a sticky header for tenant context and the theme switch.
- **Primary navigation (exact labels, fixed order):** Overview (`/app`),
  Failures (`/failures`), Instances (`/instances`), Audit (`/audit`),
  Reports (`/reports`), Settings (`/settings`). The authenticated Overview
  lives at `/app`; `/` is the public landing page.
- **Public navigation (exact labels, fixed order):** Sign in (`/login`), Demo
  (`/demo`), Benchmark (`/bench`), Docs (`/docs`). Public pages (`/`, `/docs`,
  `/demo`, `/bench`) compose `PublicShell` without the auth shell, tenant
  context, or auth gate; `/bench` presents the WorkflowBench v0 leaderboard
  and methodology with dense mono numeric columns.

## Components

Approved library: Tailwind CSS v4 + ReUI Pro blocks (`@techa/reui-blocks`, nova
light + dark), vendored under `apps/web/components/techa/reui-blocks/` and
adapted under `apps/web/components/techa/reui/`, recorded in
`docs/UI_LIBRARY.md`.

- `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardAction`,
  `CardContent`, `CardFooter`), `Frame`/`FramePanel`, and the local `Panel`
  wrapper — every content block, with semantic headings.
- `Button` / `ButtonLink` — one primary action per surface max; `outline`,
  `ghost`, `secondary`, and `destructive` for secondary/danger actions;
  disabled state is explicit with a nearby reason.
- `Badge` — statuses and counts (`outline`, `secondary`, `success-light`,
  `warning-light`, `destructive-light`, `info-light`); never decorative.
- `Input`, `Textarea`, `Select`, `Field*`, `InputGroup*`, `Checkbox`,
  `Switch`, `Label` — every text field and form control uses these ReUI
  primitives; raw HTML controls are not used.
- `Dialog` / `ConfirmDialog`, `Sheet`, `Tabs`, `DropdownMenu`, `Tooltip`,
  `Popover`, `Calendar`, `Item`, `EmptyState`, `Callout`, `Skeleton`,
  `Spinner`, `DataTable` (ReUI data-grid styling), `Timeline`, and `IconTile`
  — shared interaction and state surfaces.
- `ThemeProvider` + `ThemeToggle` (`next-themes`) — light/dark switch in the
  app shell and public header, default dark.
- `Alert` semantics use the local `Callout` component (`info`, `success`,
  `warning`, `error`), backed by ReUI tokens.

Feature code lives in `apps/web/features/<feature>/`; keep `app/*/page.tsx`
routes thin compositions.

## States

Every data surface ships four visible states:

1. **Loading:** `Skeleton` rows in the shape of the content plus a short
   "Loading…" label.
2. **Empty:** `EmptyState` with one sentence telling the operator what will
   appear and what to do next.
3. **Error:** `Callout variant="error"` / `EmptyState` with a title, a
   plain-language reason, and a retry action; never a raw stack trace.
4. **Disabled:** `Button disabled` with adjacent muted text explaining why.

## Motion

- ReUI transitions/enter-exit animations are compiled through Tailwind v4 +
  `tw-animate-css`; keep them subtle and purposeful.
- Every animation respects `prefers-reduced-motion: reduce` (animations and
  transitions collapse to near-zero durations). Never use `transition: all`;
  list properties.
- No page-swap transitions; skeleton shimmer and short enter/exit fades only.

## Responsive behavior

- **Breakpoint:** `md` (768px). At `md` and up, the ReUI sidebar rail holds
  brand + stacked primary nav; below `md`, a `SidebarTrigger` opens the nav in
  a sheet while the header keeps tenant context and the theme switch.
- Public header wraps the brand, the four public nav chips, and theme toggle
  at mobile widths; all four links stay visible.
- Page padding 16px on mobile, 32px on desktop (`md` and up).
- All grid/flex children carry `min-w-0`; never a fixed-width card. Long
  JSON/code scrolls inside its own container (`overflow-x-auto`), never the
  page.
- The shell must not overflow horizontally at 360px or 390px; verified at
  1280×720 desktop, 390×844 and 360×800 mobile with no horizontal page
  overflow.

## Accessibility & interaction

- Visible `focus-visible:ring-2 focus-visible:ring-ring` on every interactive
  element; never remove focus outlines without a replacement.
- Semantic landmarks: `header`, `nav aria-label="Primary"`, `main` with a
  skip link target; active nav link carries `aria-current="page"`.
- `next-themes` toggles `html.dark`; CSS sets `color-scheme: light` / `dark`
  accordingly; contrast targets WCAG AA on both themes.
- Links are real links (`next/link`); actions are real buttons.

## Do / Don't

- **Do** keep the inbox first and status legible at a glance.
- **Do** use semantic color only (destructive/success/warning/info).
- **Do** render IDs, counts, payloads, and JSON in monospace.
- **Do** keep mobile usable at 360px with wrapping nav chips and `min-w-0`.
- **Don't** add a brand accent color or logo art; keep neutral ReUI surfaces.
- **Don't** load remote fonts or third-party assets.
- **Don't** inline styles or hand-rolled CSS for components ReUI ships.
- **Don't** mix another UI library inside one component.
