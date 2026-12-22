/**
 * Public navigation proof (issues #110/#422): every public page (`/`, `/demo`,
 * `/bench`, `/docs`) composes the shared `PublicShell` with one `Public` nav
 * carrying the exact ordered labels and hrefs, and marks the current page
 * active. `/demo` keeps a single Sign in link and does not overflow at 390px.
 */
import { test, expect, type Page } from "@playwright/test";
import { readE2eState } from "./fixtures/state.js";

const EXPECTED_LABELS = ["Sign in", "Demo", "Benchmark", "Docs"];
const EXPECTED_HREFS = ["/login", "/demo", "/bench", "/docs"];

function publicUrl(baseUrl: string, path: string): string {
  const origin = baseUrl.replace(/\/+$/, "");
  return path === "/" ? `${origin}/` : `${origin}${path}/`;
}

function withoutTrailingSlash(href: string | null): string {
  return (href ?? "").replace(/\/+$/, "");
}

async function expectExactPublicNav(
  page: Page,
  baseUrl: string,
  path: string,
): Promise<void> {
  await page.goto(publicUrl(baseUrl, path), {
    waitUntil: "domcontentloaded",
  });
  const nav = page.getByRole("navigation", { name: "Public", exact: true });
  await expect(nav).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Public", exact: true }),
  ).toHaveCount(1);
  const links = nav.locator("a");
  const labels = await links.evaluateAll((anchors) =>
    anchors.map((anchor) => (anchor.textContent ?? "").trim()),
  );
  expect(labels).toEqual(EXPECTED_LABELS);
  const hrefs = await links.evaluateAll((anchors) =>
    anchors.map((anchor) => anchor.getAttribute("href")),
  );
  expect(hrefs.map(withoutTrailingSlash)).toEqual(EXPECTED_HREFS);
}

for (const route of [
  { path: "/", active: null },
  { path: "/demo", active: "Demo" },
  { path: "/bench", active: "Benchmark" },
  { path: "/docs", active: "Docs" },
] as const) {
  test(`public ${route.path} renders one Public nav with exact labels and active state`, async ({
    page,
  }) => {
    const state = readE2eState();
    await expectExactPublicNav(page, state.baseUrl, route.path);
    const nav = page.getByRole("navigation", { name: "Public", exact: true });
    for (const label of EXPECTED_LABELS) {
      const link = nav.getByRole("link", { name: label, exact: true });
      if (label === route.active) {
        await expect(link).toHaveAttribute("aria-current", "page");
      } else {
        await expect(link).not.toHaveAttribute("aria-current", "page");
      }
    }
  });
}

test("public /demo renders exactly one Sign in link with active Demo nav", async ({
  page,
}) => {
  const state = readE2eState();
  await expectExactPublicNav(page, state.baseUrl, "/demo");
  await expect(
    page.getByRole("link", { name: "Sign in", exact: true }),
  ).toHaveCount(1);
  const nav = page.getByRole("navigation", { name: "Public", exact: true });
  await expect(
    nav.getByRole("link", { name: "Demo", exact: true }),
  ).toHaveAttribute("aria-current", "page");
});

test("public /demo navigation fits 390x844 without horizontal overflow", async ({
  page,
}) => {
  const state = readE2eState();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(publicUrl(state.baseUrl, "/demo"), {
    waitUntil: "domcontentloaded",
  });
  const nav = page.getByRole("navigation", { name: "Public", exact: true });
  await expect(nav).toBeVisible();
  for (const label of EXPECTED_LABELS) {
    await expect(
      nav.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  }
  await expect(page.getByText("Demo data", { exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => {
    const root = (
      globalThis as unknown as {
        document: {
          documentElement: { scrollWidth: number; clientWidth: number };
        };
      }
    ).document.documentElement;
    return {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
    };
  });
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
});
