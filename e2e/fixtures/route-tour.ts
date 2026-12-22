/**
 * Guarded-route preview tour fixture (issue #377): captures a `/login`
 * baseline first, acquires the read-only demo preview identity through the
 * public `/` entry, visits every guarded screen in `GUARDED_ROUTE_TOUR`, and
 * writes desktop (1280×720) and mobile (390×844) screenshots proving each
 * screen is ready, carries the `Preview` badge, has no mobile horizontal
 * overflow, and differs byte-for-byte from the login baseline.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import {
  DEMO_PREVIEW_COOKIE_NAME,
  DEMO_PREVIEW_COOKIE_VALUE,
  GUARDED_ROUTE_TOUR,
  SESSION_HINT_COOKIE_NAME,
} from "@kintsugi/shared";
import {
  assertScreenshotArtifact,
  captureViewportScreenshot,
} from "./screenshots.js";
import type { E2eState } from "./state.js";

const DESKTOP = { width: 1280, height: 720 } as const;
const MOBILE = { width: 390, height: 844 } as const;
const LOGIN_BASELINE_DESKTOP = "login-baseline-desktop-1280x720.png";
const LOGIN_BASELINE_MOBILE = "login-baseline-mobile-390x844.png";

interface RouteReadiness {
  headings?: readonly string[];
  headingPatterns?: readonly RegExp[];
  sections?: readonly string[];
  text?: readonly string[];
  absentSelectors?: readonly string[];
}

/** Page-specific ready markers; shared manifest owns paths/labels only. */
const ROUTE_READINESS: Record<string, RouteReadiness> = {
  "/app": {
    headings: ["Overview", "Failure inbox", "Top failing workflows", "Recent feed"],
    sections: [
      "Overview counters",
      "Failure inbox",
      "Top failing workflows",
      "Recent feed",
    ],
    text: [
      "Failures (24h)",
      "Failures (7d)",
      "Fix-ready",
      "Replay passed",
      "Verified",
      "MTTR",
      "Instance switcher",
    ],
    // Loading skeletons share every marker above, so wait for them to clear.
    absentSelectors: ['[aria-busy="true"]'],
  },
  "/failures": { headings: ["Failures", "Failure queue"] },
  "/app/failures": { headings: ["Failures", "Failure queue"] },
  "/app/failures/unknown": {
    headings: ["Failure detail"],
    text: ["Error message"],
  },
  "/app/approvals": {
    headings: ["Approvals"],
    sections: ["Approvals queue"],
  },
  "/instances": {
    headings: ["Instances"],
    sections: ["Connected instances"],
  },
  "/app/instances": {
    headings: ["Instances"],
    sections: ["Connected instances"],
  },
  "/audit": {
    headings: ["Audit"],
    headingPatterns: [/^(No audit events yet|Audit events)$/],
  },
  "/app/audit": {
    headings: ["Audit"],
    headingPatterns: [/^(No audit events yet|Audit events)$/],
  },
  "/reports": { headings: ["Reports", "Top recurring workflows"] },
  "/app/reports": { headings: ["Reports", "Top recurring workflows"] },
  "/settings": {
    headings: ["Settings", "Workspace"],
    text: ["Human approval is the only write gate."],
  },
};

export interface GuardedRouteCapture {
  path: string;
  label: string;
  desktop: string;
  mobile: string;
}

export interface GuardedRouteTourResult {
  loginBaseline: { desktop: string; mobile: string };
  routes: GuardedRouteCapture[];
}

function routeSlug(path: string): string {
  return (
    path
      .replace(/^\/+/, "")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "root"
  );
}

function screenshotName(path: string, suffix: string): string {
  return `guarded-${routeSlug(path)}-${suffix}.png`;
}

async function captureLoginBaseline(
  page: Page,
  state: E2eState,
): Promise<{ desktop: string; mobile: string }> {
  await page.goto(`${state.baseUrl}/login/`, {
    waitUntil: "domcontentloaded",
  });
  await expect(
    page.getByRole("heading", { name: "Sign in", exact: true }),
  ).toBeVisible();
  const desktop = join(state.screenshotDir, LOGIN_BASELINE_DESKTOP);
  const mobile = join(state.screenshotDir, LOGIN_BASELINE_MOBILE);
  await captureViewportScreenshot(page, { path: desktop, ...DESKTOP });
  await captureViewportScreenshot(page, {
    path: mobile,
    ...MOBILE,
    assertNoHorizontalOverflow: true,
  });
  return { desktop, mobile };
}

async function expectPreviewCookies(page: Page): Promise<void> {
  const cookies = await page.context().cookies();
  const preview = cookies.find(
    (cookie) => cookie.name === DEMO_PREVIEW_COOKIE_NAME,
  );
  if (preview === undefined || preview.value !== DEMO_PREVIEW_COOKIE_VALUE) {
    throw new Error(
      `Public preview entry did not set ${DEMO_PREVIEW_COOKIE_NAME}`,
    );
  }
  const hint = cookies.find(
    (cookie) => cookie.name === SESSION_HINT_COOKIE_NAME && cookie.value === "1",
  );
  if (hint === undefined) {
    throw new Error(
      `Public preview entry did not set ${SESSION_HINT_COOKIE_NAME}=1`,
    );
  }
}

async function expectGuardedRouteReady(
  page: Page,
  path: string,
): Promise<void> {
  const readiness = ROUTE_READINESS[path];
  if (readiness === undefined) {
    throw new Error(`No E2E readiness markers for guarded route ${path}`);
  }
  const previewBadge = page
    .locator('[aria-label="Tenant context"]')
    .getByText("Preview", { exact: true });
  await expect(previewBadge).toBeVisible();
  for (const selector of readiness.absentSelectors ?? []) {
    await expect(page.locator(selector)).toHaveCount(0);
  }
  for (const heading of readiness.headings ?? []) {
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
  }
  for (const pattern of readiness.headingPatterns ?? []) {
    await expect(page.getByRole("heading", { name: pattern })).toBeVisible();
  }
  for (const section of readiness.sections ?? []) {
    await expect(page.locator(`section[aria-label="${section}"]`)).toBeVisible();
  }
  for (const text of readiness.text ?? []) {
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  }
}

/**
 * Runs the full guarded-route preview tour against the live E2E stack; throws
 * on any wrong-route navigation, missing ready marker, overflow, missing PNG,
 * or screenshot byte-identical to the `/login` baseline.
 */
export async function captureGuardedRouteTour(
  page: Page,
  state: E2eState,
): Promise<GuardedRouteTourResult> {
  const loginBaseline = await captureLoginBaseline(page, state);

  await page.goto(`${state.baseUrl}/`, { waitUntil: "domcontentloaded" });
  await expectPreviewCookies(page);

  const routes: GuardedRouteCapture[] = [];
  for (const entry of GUARDED_ROUTE_TOUR) {
    await page.goto(`${state.baseUrl}${entry.path}`, {
      waitUntil: "domcontentloaded",
    });
    const current = new URL(page.url());
    const onRoute =
      current.pathname === entry.path ||
      current.pathname === `${entry.path}/`;
    if (!onRoute) {
      throw new Error(
        `Expected guarded route ${entry.path} but browser landed on ${current.pathname}`,
      );
    }
    await expectGuardedRouteReady(page, entry.path);

    const desktop = join(
      state.screenshotDir,
      screenshotName(entry.path, "desktop-1280x720"),
    );
    const mobile = join(
      state.screenshotDir,
      screenshotName(entry.path, "mobile-390x844"),
    );
    await captureViewportScreenshot(page, { path: desktop, ...DESKTOP });
    await captureViewportScreenshot(page, {
      path: mobile,
      ...MOBILE,
      assertNoHorizontalOverflow: true,
    });
    routes.push({ path: entry.path, label: entry.label, desktop, mobile });
  }

  const baselineDesktop = readFileSync(loginBaseline.desktop);
  const baselineMobile = readFileSync(loginBaseline.mobile);
  for (const screenshot of [
    loginBaseline.desktop,
    loginBaseline.mobile,
    ...routes.flatMap((route) => [route.desktop, route.mobile]),
  ]) {
    assertScreenshotArtifact(screenshot);
  }
  for (const route of routes) {
    expect(
      readFileSync(route.desktop).equals(baselineDesktop),
      `${route.path} desktop screenshot must differ from /login`,
    ).toBe(false);
    expect(
      readFileSync(route.mobile).equals(baselineMobile),
      `${route.path} mobile screenshot must differ from /login`,
    ).toBe(false);
  }

  return { loginBaseline, routes };
}
