# DESIGN.md — Kintsugi visual brief

Source of truth for the Kintsugi web UI (v2). Read this before any UI change;
it is derived from the product's repair-operator workflow, never from an
external brand. `apps/web/app/globals.css` mirrors these tokens.

## Visual direction

- **Dark, precise, technical.** An operator's control room: quiet near-black
  surfaces, thin borders, compact data, nothing decorative.
- **Inbox-first.** The landing surface is the failure inbox. A failure that
  needs a human is the first thing on screen; everything else is supporting.
- **No brand accent.** There is no brand hue. Color appears only to carry
  semantics: error, success, warning, info. Interactive emphasis uses neutral
  foreground-on-background inversion.
- **Dense but legible.** 13–14px UI text, 4px spacing grid, tight card padding.
  Execution data — IDs, counts, payloads, timestamps, JSON — always monospace.
- **Calm surfaces.** Borders do the separating; avoid heavy shadows, gradients,
  glows, or illustrations.

## Color tokens (dark only)

| Token | Value | Use |
|---|---|---|
| `--background` | `#0a0c0f` | App canvas |
| `--foreground` | `#e7e9ec` | Primary text |
| `--card` | `#111419` | Cards, sidebar rail |
| `--card-foreground` | `#e7e9ec` | Text on cards |
| `--popover` | `#111419` | Overlays |
| `--popover-foreground` | `#e7e9ec` | Text on overlays |
| `--primary` | `#e7e9ec` | Neutral emphasis fill |
| `--primary-foreground` | `#0a0c0f` | Text on primary fill |
| `--secondary` | `#1a1e25` | Secondary fills |
| `--secondary-foreground` | `#e7e9ec` | Text on secondary fills |
| `--muted` | `#14171c` | Skeletons, quiet fills |
| `--muted-foreground` | `#8f98a6` | Secondary text, placeholders |
| `--accent` | `#1c2129` | Hover / active nav surface |
| `--accent-foreground` | `#e7e9ec` | Text on accent |
| `--border` | `#252b34` | Borders, dividers |
| `--input` | `#2d3440` | Input and control borders |
| `--ring` | `#9aa3b2` | Focus rings |
| `--destructive` | `#e5484d` | Error fills and alerts |
| `--destructive-foreground` | `#ff8f93` | Error text on dark |
| `--success` | `#34c77b` | Healthy / verified |
| `--success-foreground` | `#6fe0a4` | Success text |
| `--warning` | `#d99a2b` | Awaiting approval / caution |
| `--warning-foreground` | `#f0bd6a` | Warning text |
| `--info` | `#5b9dff` | Informational / audit |
| `--info-foreground` | `#8fb8ff` | Info text |

Radii: `--radius: 0.5rem`; `sm` = radius−4px, `md` = radius−2px, `lg` =
radius, `xl` = radius+4px. No token outside this table is introduced ad hoc.

## Typography

- **UI sans stack:** `ui-sans-serif, system-ui, -apple-system, "Segoe UI",
  Roboto, "Helvetica Neue", Arial, sans-serif`. No web-font downloads.
- **Serif stack (long-form docs reading):** `ui-serif, Georgia, Cambria,
  "Times New Roman", Times, serif` via `--font-serif` for `/docs` prose and
  headings; UI chrome stays sans and identifiers/code stay mono.
- **Mono stack:** `ui-monospace, SFMono-Regular, Menlo, Consolas,
  "Liberation Mono", monospace` for execution data, IDs, counts, JSON, logs.
- Scale: page title 20–24px (`text-xl`/`text-2xl`, semibold, `text-balance`);
  section/card title 16–18px semibold; body 13–14px; labels/badges 11–12px.
- Numeric KPI values and table columns use `tabular-nums`.
- Use the ellipsis character `…` in loading copy ("Loading…").

## Layout and spacing

- 4px spacing grid: Tailwind's default `--spacing` (4px) is the only rhythm.
  Common steps: 4 / 8 / 12 / 16 / 24 / 32px.
- Max content width `1440px`, centered.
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

Approved library: Tailwind CSS v4 + coss primitives (shadcn family), vendored
under `apps/web/components/ui/` and recorded in `docs/UI_LIBRARY.md`.

- `Card` (+ `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`,
  `CardPanel`/`CardContent`, `CardFooter`) — every content block.
- `Button` — one primary action per surface max; use `variant="outline"` or
  `"secondary"` for secondary actions; disabled state is explicit with a
  nearby reason.
- `Badge` — statuses and counts (`outline`, `secondary`, `success`, `warning`,
  `error`, `info`); never decorative.
- `Skeleton` — loading placeholders only, sized like the content they replace.
- `Alert` (`AlertTitle`, `AlertDescription`, optional `AlertAction`) — inline
  error/warning/info/success messaging. Error state uses `variant="error"`.

Feature code lives in `apps/web/features/<feature>/`; keep `app/*/page.tsx`
routes thin compositions.

## States

Every data surface ships four visible states:

1. **Loading:** `Skeleton` rows in the shape of the content plus a short
   "Loading…" label.
2. **Empty:** a card with `Badge variant="secondary"` and one sentence telling
   the operator what will appear and what to do next.
3. **Error:** `Alert variant="error"` with a title, a plain-language reason,
   and a retry hint; never a raw stack trace.
4. **Disabled:** `Button disabled` with adjacent muted text explaining why.

## Motion

- Prefer none; the only motion is skeleton shimmer and
  `motion-safe:transition-colors` on interactive surfaces.
- Every animation respects `prefers-reduced-motion: reduce` (shimmer and
  transitions disabled). Never use `transition: all`; list properties.
- No dropdown/modal/page-swap transitions are required by the shell. Future
  motion follows the transitions-dev snippets with their built-in guards.

## Responsive behavior

- **Breakpoint:** `md` (768px). At `md` and up, a 224px (`14rem`) left rail
  holds the brand and stacked primary nav; content sits right. Below `md`, the
  brand and a wrapping chip nav stack above content.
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
- `html` carries `color-scheme: dark`; contrast targets WCAG AA on all tokens.
- Links are real links (`next/link`); actions are real buttons.

## Do / Don't

- **Do** keep the inbox first and status legible at a glance.
- **Do** use semantic color only (destructive/success/warning/info).
- **Do** render IDs, counts, payloads, and JSON in monospace.
- **Do** keep mobile usable at 360px with wrapping nav chips and `min-w-0`.
- **Don't** add a brand accent color, logo art, gradients, or illustrations.
- **Don't** load remote fonts or third-party assets.
- **Don't** inline styles or hand-rolled CSS for components the library ships.
- **Don't** mix two UI libraries inside one component.
