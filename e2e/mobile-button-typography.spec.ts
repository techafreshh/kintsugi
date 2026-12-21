/**
 * Mobile button typography proof (issue #121): the vendored coss `Button`
 * base label is 14px (`text-sm`) at 360px/390px widths instead of upstream's
 * `text-base sm:text-sm` 16px mobile default, while desktop stays 14px.
 */
import { test, expect, type Page } from "@playwright/test";
import { readE2eState } from "./fixtures/state.js";

async function expectLoginButtonAt14px(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/login/`, { waitUntil: "domcontentloaded" });
  const signIn = page.getByRole("button", { name: "Sign in", exact: true });
  await expect(signIn).toBeVisible();
  await expect(signIn).toHaveCSS("font-size", "14px");
}

async function expectLandingButtonVariantsAt14px(
  page: Page,
  baseUrl: string,
): Promise<void> {
  await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
  const demoLink = page.getByRole("link", {
    name: "Open public demo",
    exact: true,
  });
  await expect(demoLink).toBeVisible();
  await expect(demoLink).toHaveCSS("font-size", "14px");

  const navSignIn = page
    .getByRole("navigation", { name: "Public", exact: true })
    .getByRole("link", { name: "Sign in", exact: true });
  await expect(navSignIn).toBeVisible();
  await expect(navSignIn).toHaveCSS("font-size", "14px");
}

for (const viewport of [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`button labels render at 14px at ${viewport.width}px`, async ({
    page,
  }) => {
    const state = readE2eState();
    await page.setViewportSize(viewport);
    await expectLoginButtonAt14px(page, state.baseUrl);
    await expectLandingButtonVariantsAt14px(page, state.baseUrl);
  });
}

test("desktop button labels remain 14px at 1280px", async ({ page }) => {
  const state = readE2eState();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expectLoginButtonAt14px(page, state.baseUrl);
  await expectLandingButtonVariantsAt14px(page, state.baseUrl);
});
