/**
 * Guarded-route visual tour coverage (issue #377): anonymous guarded routes
 * still redirect to `/login`, while the public-demo preview browser walks
 * every `(app)` screen with seeded data, writes desktop + mobile screenshots
 * distinct from the login baseline, and stays read-only on mutations.
 */
import { test, expect } from "@playwright/test";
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
  expect(tour.routes.length).toBeGreaterThan(0);
  expect(tour.routes.map((route) => route.path)).toContain("/app/approvals");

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
