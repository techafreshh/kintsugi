# UI library ledger

Project UI stack for the v2 web app (`apps/web`): Next.js 16 App Router +
React 19 + Tailwind CSS v4, styled primitives from the shadcn family.

## Tailwind CSS v4 (chosen 2026-12-17, issue #84)

- Why: the factory React/Next stack requires Tailwind CSS as the styling
  foundation and the shadcn-family components are written against Tailwind v4.
- Installed: `tailwindcss@^4.3.5`, `@tailwindcss/postcss@^4.3.5` in
  `apps/web/package.json`; PostCSS plugin in `apps/web/postcss.config.mjs`;
  `@import "tailwindcss"` in `apps/web/app/globals.css`.
- Theme: DESIGN.md tokens mapped through `@theme inline` in
  `apps/web/app/globals.css`; no remote fonts, `html` is `color-scheme: dark`.

## coss (shadcn family primitives, chosen 2026-12-17, issue #84)

- Why: React 19 + Tailwind v4 needs Base UI–backed accessible primitives with
  a shadcn-compatible API; coss is the approved inner-component library.
- Registry: `"@coss": "https://raw.githubusercontent.com/cosscom/ui/main/apps/ui/public/r/{name}.json"`
  in both repo-root `components.json` and `apps/web/components.json`.
- Installed (`npx shadcn@latest add @coss/<name>` shape; registry JSONs
  fetched from the same URLs and vendored under `apps/web/components/ui/` with
  imports rewritten to `@/lib/utils` and `@/components/ui/spinner`):
  - `button` (+ transitive `spinner`)
  - `card`
  - `badge`
  - `skeleton`
  - `alert`
  - `input` (issue #103: vendored for the `/login` credential form and future filters)
  - `select` (issue #104: vendored for the failures list instance filter)
  - `table` (issue #104: vendored for the failures queue results table)
  - `tabs` + transitive `segmented-control` (issue #105: vendored for the
    failure detail patch/replay tab switchers; imports rewritten to
    `@/lib/utils` and `@/components/ui/segmented-control`)
  - `dialog` + transitive `scroll-area` (issue #106: vendored for the
    approvals queue confirmation dialogs; imports rewritten to `@/lib/utils`,
    `@/components/ui/button`, and `@/components/ui/scroll-area`; theme
    unchanged)
  - issue #107: reused the existing `card`, `button`, `input`, `dialog`,
    `badge`, `alert`, `skeleton`, and `scroll-area` primitives for the
    `/app/instances` and `/instances` screens and onboarding wizard; no new
    installs, registry components, or token changes.
  - issue #108: reused the existing `card`, `table`, `button`, `badge`,
    `alert`, and `skeleton` primitives for the `/app/audit` and `/audit` audit
    log screen and server-backed verify-chain action; no new installs,
    registry components, or token changes.
  - issue #109: reused the existing `card`, `badge`, `table`, `alert`,
    `skeleton`, `button`, and `tabs` primitives plus the shared read-only
    failure detail cards for the public `/demo` screen; no new installs,
    registry components, or token changes.
  - issue #110: reused the existing `card`, `button`, `badge`, and `alert`
    primitives for the public `/` landing page and `/docs` quickstart; added
    a system serif reading token in `globals.css`/`DESIGN.md`; no new
    installs, registry components, or color-token changes.
  - issue #111: reused the existing `card`, `table`, `button`, `badge`,
    `alert`, and `skeleton` primitives for the `/app/reports` and `/reports`
    weekly reports screen and CSV download action; no new installs, registry
    components, or token changes.
  - issue #117: reused the existing `card`, `table`, `badge`, `alert`,
    `button`, and `skeleton` primitives for the public `/bench` WorkflowBench
    v0 leaderboard, golden-set cases, methodology, and states; no new installs,
    registry components, or token changes.
  - issue #121: local override to vendored `button` base typography — changed
    the base label class from upstream coss `text-base sm:text-sm` to
    `text-sm` so default/`sm`/`lg` buttons render at 14px on mobile widths too
    (matching DESIGN.md's 13-14px body scale and existing desktop size);
    explicit `xs`/`xl` variants unchanged; no new installs, registry
    components, or token changes.
  - issue #344: reused the existing `card`, `badge`, `alert`, and `button`
    primitives for the failure detail LLM trace and artifacts cards; no new
    installs, registry components, or token changes.
  - issue #345: reused the existing `select`, `button`, and `alert`
    primitives for the failure detail replay queue control (`runner`/`test-run`
    strategy picker, queue action, and success/error feedback); no new
    installs, registry components, or token changes.
  - issue #351: reused the existing `card`, `badge`, `button`, `alert`, and
    `skeleton` primitives for the authenticated `/settings` workspace
    configuration screen (workspace identity/sign out, instances and tokens,
    notification channels, read-only server limits, repair policy); no new
    installs, registry components, or token changes.
  - issue #372: reused the existing `card`, `badge`, and `button` primitives
    for failure detail replay-log artifact links (Artifacts card and replay
    tabs); no new installs, registry components, or token changes.
  - issue #374: reused the existing `badge` primitive for the `Preview`
    tenant-context badge in read-only demo preview mode; no new installs,
    registry components, or token changes.
  - issue #412: reused the existing `card`, `badge`, `button`, `alert`,
    `skeleton`, `select`, and `table` primitives for the authenticated `/app`
    overview dashboard (counters, failure inbox, top failing workflows,
    recent feed, instance switcher, loading/empty/error/disabled states); no
    new installs, registry components, or token changes.
  - issue #413: reused the existing `card`, `badge`, and `button` primitives
    for the failure recurrence card and compact recurrence/rollback list
    badges; no new installs, registry components, or token changes.
  - issue #417: reused the existing `card`, `badge`, `table`, `tabs`,
    `alert`, `button`, and `skeleton` primitives plus shared read-only failure
    detail `DiagnosisCard`/`ReplayCard` and extracted `PatchDiffBody` for
    enriched approval review rows (diagnosis, evidence, side-by-side diff,
    replay report/assertions) and the failure-detail review link; no new
    installs, registry components, or token changes.
  - issue #421: reused the existing `card` and `badge` primitives for the
    `/settings` approval-only repair policy reference (human approval as the
    only write gate); no new installs, registry components, or token changes.
  - issue #422: reused the existing shared `PublicShell`/`PublicNav` chrome
    and coss primitives for the public `/demo` screen, removing the private
    `DemoPublicShell` header so `/demo` carries the exact Sign in, Demo,
    Benchmark, Docs public nav; no new installs, registry components, or token
    changes.
  - issue #428: reused the existing `card`, `badge`, `button`, and `Link`
    patterns for approvals `?patch=` deep-link selection, matched and
    missing-patch notices, and the selected-row border/accent state via
    existing tokens and `cn()`; no new installs, registry components, or token
    changes.
  - issue #476: reused the existing `card`, `button`, `alert`, and `badge`
    primitives with shared Error Workflow installer and Send test failure
    controls rendered persistently on active `/app/instances` and `/instances`
    rows (and composed inside onboarding), using a freshly rotated webhook
    secret for the Error Workflow JSON; no new installs, registry components,
    or token changes.
  - issue #477: reused the existing `card`, `badge`, `alert`, and `button`
    primitives on `/app/approvals` to gate approve & publish on a passed latest replay
    and disable every approval mutation for non-owner roles, with
    adjacent muted disabled-state reasons rendered in the existing action bar;
    no new installs, registry components, or token changes.
  - issue #501: reused the existing `button`, `alert`, `card`, and `badge`
    primitives for the failure detail `Dismiss` control wired to
    `POST /api/failures/:id/dismiss` with pending/inline feedback states and
    adjacent muted disabled reasons; no new installs, registry components, or
    token changes.
  - issue #503: reused the existing `badge` and `Link` presentation on
    `/instances` and `/app/instances` to render the Last event status and
    failure link accessible name through the shared PRD §7.8 failure-status
    vocabulary (`patch_ready` instead of legacy `patched`); no new installs,
    registry components, or token changes.
  - issue #511: reused the existing `badge` primitive on `/app/approvals`,
    `/app/failures/[id]`, and `/demo` to render patch lifecycle statuses through
    a dedicated normalized token/variant presenter (`patch_ready`,
    `awaiting_approval`, distinct `rejected`/`sent_back` semantics); no new
    installs, registry components, or token changes.
  - issue #506: reused the existing `button` and `alert` primitives on the
    `/app/failures/[id]` dismiss control while moving dismiss availability to
    the shared failure lifecycle contract; no new installs, registry
    components, or token changes.
  - issue #517: reused the existing `badge` primitive for the shared
    failure-detail and approvals patch validation section (`Valid`/`Invalid`
    status badge, passed/failed check badges, `N/N checks passed` mono count,
    and muted/destructive reason/error text); no new installs, registry
    components, or token changes.
  - issue #520: reused the existing `card`, `badge`, `button`, `alert`, and
    `dialog` primitives on `/app/approvals` to drop the duplicate Reject queue
    action so each awaiting-decision row exposes one Send back control;
    no new installs, registry components, or token changes.
- Runtime deps added for these primitives: `@base-ui/react@^1.9.0`,
  `class-variance-authority@^0.7.1`, `clsx@^2.1.1`, `tailwind-merge@^3.7.3`,
  `lucide-react@^1.93.0` in `apps/web/package.json`.
- Theme: wired to DESIGN.md tokens (`--radius: 0.5rem`, dark semantic colors,
  system sans UI + mono execution data); coss semantic `info`/`success`/
  `warning`/`destructive` tokens set explicitly from DESIGN.md.
- Rule reminder: one component, one library source; never mix libraries inside
  one component.

## efferd (blocks registry, configured 2026-12-17, issue #84)

- Why: configured now for future page-section blocks; no efferd blocks are
  installed in the walking skeleton.
- Registry template: `"@efferd": "https://efferd.com/r/{style}/{name}.json"` in
  both `components.json` files (free blocks only; no Pro blocks, no token).

## beUI (motion registry, configured 2026-12-17, issue #84)

- Why: configured for future animated components; no beUI components are
  installed in the walking skeleton.
- Registry template: `"@beui": "https://beui.dev/r/{name}.json"` in both
  `components.json` files.

## @ui-sdk behavior layer

- Not installed: no custom composite widget exists in the walking skeleton;
  the coss primitives cover the shell, login form, failures list/detail,
  approvals queue, and their states. React 19+ is present, so a future custom
  widget may add exact-pinned `@ui-sdk/core` + `@ui-sdk/react` per the ui skill
  and record it here as a behavior layer.
