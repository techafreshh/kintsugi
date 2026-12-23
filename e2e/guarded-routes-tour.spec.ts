/**
 * Guarded-route visual tour coverage (issue #377/#487): anonymous guarded
 * routes still redirect to `/login`, while the public-demo preview browser
 * walks every `(app)` screen with seeded data, writes desktop + mobile
 * screenshots distinct from the login baseline, emits a complete manifest and
 * gallery, and stays read-only on mutations.
 */
import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { GUARDED_ROUTE_TOUR } from "@kintsugi/shared";
import {
  writeGuardedRouteTourEvidence,
  type GuardedRouteTourEvidence,
} from "./fixtures/route-evidence.js";
import { captureGuardedRouteTour } from "./fixtures/route-tour.js";
import { readE2eState } from "./fixtures/state.js";

test.describe.configure({ mode: "serial" });

test("guarded-route preview tour captures every authenticated screen", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const state = readE2eState();

  await test.step("anonymous /app/approvals still redirects to /login", async () => {
    const response = await request.get(`${state.baseUrl}/app/approvals`, {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    expect(response.headers()["location"]).toBe("/login");
    expect(response.headers()["cache-control"]).toBe("no-store");
  });

  const tour = await captureGuardedRouteTour(page, state);
  const expectedPaths = GUARDED_ROUTE_TOUR.map((entry) => entry.path);
  const expectedLabels = GUARDED_ROUTE_TOUR.map((entry) => entry.label);
  expect(tour.routes.map((route) => route.path)).toEqual(expectedPaths);
  expect(tour.routes.map((route) => route.label)).toEqual(expectedLabels);

  await test.step("writes complete visual-evidence bundle for every guarded route", async () => {
    const evidence = writeGuardedRouteTourEvidence(tour, state.screenshotDir);
    const manifest = JSON.parse(
      readFileSync(evidence.manifestPath, "utf8"),
    ) as GuardedRouteTourEvidence;
    expect(manifest.version).toBe(1);
    expect(manifest.source).toBe("GUARDED_ROUTE_TOUR");
    expect(manifest.routeCount).toBe(GUARDED_ROUTE_TOUR.length);
    expect(manifest.routeCount).toBe(12);
    expect(manifest.routes.map((route) => route.path)).toEqual(expectedPaths);
    expect(manifest.routes.map((route) => route.label)).toEqual(expectedLabels);
    expect(manifest.loginBaseline).toEqual({
      desktop: {
        filename: "login-baseline-desktop-1280x720.png",
        width: 1280,
        height: 720,
      },
      mobile: {
        filename: "login-baseline-mobile-390x844.png",
        width: 390,
        height: 844,
      },
    });

    const gallery = readFileSync(evidence.galleryPath, "utf8");
    for (const route of manifest.routes) {
      expect(gallery, route.path).toContain(route.path);
      expect(gallery, route.path).toContain(route.label);
      expect(gallery, route.path).toContain(route.desktop.filename);
      expect(gallery, route.path).toContain(route.mobile.filename);
    }
  });

  await test.step("preview context is read-only with seeded approvals", async () => {
    const me = await page.request.get(`${state.baseUrl}/api/auth/me`);
    expect(me.status()).toBe(200);
    expect(await me.json()).toMatchObject({ preview: true });

    const approvals = await page.request.get(`${state.baseUrl}/api/approvals`);
    expect(approvals.status()).toBe(200);
    const approvalsBody = (await approvals.json()) as {
      ok: boolean;
      queue: unknown[];
    };
    expect(approvalsBody.ok).toBe(true);
    expect(Array.isArray(approvalsBody.queue)).toBe(true);
    expect(approvalsBody.queue.length).toBeGreaterThan(0);

    const mutation = await page.request.post(
      `${state.baseUrl}/api/instances`,
      { data: {} },
    );
    expect(mutation.status()).toBe(403);
    expect(await mutation.json()).toEqual({ error: "demo_read_only" });
  });
});
